const express = require("express");
const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const requireRole = require("../../../Middleware/requireRole");
const { ACCESS } = require("../../lib/roles");
const { customRoles, auditLogs, authUser } = require("../../Dbconfig/DatabaseConfig");
const { allRoles, clearRoleCache } = require("../../lib/access");
const { cleanPermissions, publicCatalog } = require("../../lib/permissions");
const { cleanText } = require("../../lib/money");

/* Roles & permissions, and the activity log. Super admin only. */

const rolesRoute = express.Router();
const admin = requireRole(ACCESS.admin);

// Permission list + all custom roles (with how many users have each).
rolesRoute.get("/", admin, async (req, res, next) => {
  try {
    const roles = await allRoles();
    const counts = await authUser
      .aggregate([{ $unwind: "$extraRoles" }, { $group: { _id: "$extraRoles", n: { $sum: 1 } } }])
      .toArray();
    const n = Object.fromEntries(counts.map((c) => [String(c._id), c.n]));
    res.send({ catalog: publicCatalog(), roles: roles.map((r) => ({ ...r, permissions: cleanPermissions(r.permissions), _id: String(r._id), users: n[String(r._id)] || 0 })) });
  } catch (error) {
    next(error);
  }
});

const readRole = (body = {}) => {
  const name = cleanText(body.name, 40);
  if (!name) throw createHttpError(400, "রোলের নাম লিখুন");
  return { name, description: cleanText(body.description, 200), permissions: cleanPermissions(body.permissions) };
};

rolesRoute.post("/", admin, async (req, res, next) => {
  try {
    const doc = { ...readRole(req.body), createdBy: req.user.email, createdAt: new Date() };
    if (await customRoles.findOne({ name: doc.name })) throw createHttpError(409, "এই নামে রোল আগেই আছে");
    const r = await customRoles.insertOne(doc);
    clearRoleCache();
    req.audit = { after: doc, note: `নতুন রোল: ${doc.name}` };
    res.status(201).send({ _id: String(r.insertedId) });
  } catch (error) {
    next(error);
  }
});

rolesRoute.put("/:id", admin, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) throw createHttpError(400, "অবৈধ আইডি");
    const _id = new ObjectId(req.params.id);
    const before = await customRoles.findOne({ _id });
    if (!before) throw createHttpError(404, "রোল পাওয়া যায়নি");
    const changes = readRole(req.body);
    const clash = await customRoles.findOne({ name: changes.name, _id: { $ne: _id } });
    if (clash) throw createHttpError(409, "এই নামে রোল আগেই আছে");
    await customRoles.updateOne({ _id }, { $set: { ...changes, updatedBy: req.user.email, updatedAt: new Date() } });
    clearRoleCache();
    req.audit = { before, after: changes, note: `রোল হালনাগাদ: ${changes.name}` };
    res.send({ ok: true });
  } catch (error) {
    next(error);
  }
});

rolesRoute.delete("/:id", admin, async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) throw createHttpError(400, "অবৈধ আইডি");
    const _id = new ObjectId(req.params.id);
    const before = await customRoles.findOne({ _id });
    if (!before) throw createHttpError(404, "রোল পাওয়া যায়নি");
    await customRoles.deleteOne({ _id });
    // Remove it from every user who had it.
    await authUser.updateMany({ extraRoles: String(_id) }, { $pull: { extraRoles: String(_id) } });
    clearRoleCache();
    req.audit = { before, note: `রোল মোছা: ${before.name}` };
    res.send({ ok: true });
  } catch (error) {
    next(error);
  }
});

const auditRoute = express.Router();

// GET /api/v1/audit?page=1&limit=30&area=আয়&actor=email&finance=1&from=2026-01-01&to=2026-12-31&q=text
auditRoute.get("/", admin, async (req, res, next) => {
  try {
    const exporting = req.query.export === "1";
    const page = exporting ? 1 : Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = exporting ? 5000 : Math.min(100, Math.max(5, parseInt(req.query.limit, 10) || 30));
    const filter = {};
    const str = (v) => (typeof v === "string" ? v.trim() : "");
    if (str(req.query.area)) filter.area = str(req.query.area);
    if (str(req.query.actor)) filter["actor.email"] = str(req.query.actor);
    if (req.query.finance === "1") filter.finance = true;
    if (req.query.failed === "1") filter.ok = false;
    const from = str(req.query.from);
    const to = str(req.query.to);
    if (/^\d{4}-\d{2}-\d{2}$/.test(from) || /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      filter.at = {};
      if (/^\d{4}-\d{2}-\d{2}$/.test(from)) filter.at.$gte = new Date(`${from}T00:00:00+06:00`);
      if (/^\d{4}-\d{2}-\d{2}$/.test(to)) filter.at.$lte = new Date(`${to}T23:59:59.999+06:00`);
    }
    const q = str(req.query.q).slice(0, 60);
    if (q) {
      const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ "actor.name": re }, { "actor.email": re }, { note: re }, { path: re }];
    }
    const [items, total, actors, areas] = await Promise.all([
      auditLogs.find(filter).sort({ at: req.query.order === "asc" ? 1 : -1, _id: req.query.order === "asc" ? 1 : -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      auditLogs.countDocuments(filter),
      auditLogs.aggregate([{ $group: { _id: "$actor.email", name: { $last: "$actor.name" }, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 100 }]).toArray(),
      auditLogs.aggregate([{ $group: { _id: "$area" } }, { $sort: { _id: 1 } }]).toArray(),
    ]);
    res.set("Cache-Control", "no-store");
    res.send({
      items,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      actors: actors.map((a) => ({ email: a._id, name: a.name, count: a.n })),
      areas: areas.map((a) => a._id).filter(Boolean),
    });
  } catch (error) {
    next(error);
  }
});

module.exports = { rolesRoute, auditRoute };
