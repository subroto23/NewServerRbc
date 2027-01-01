const express = require("express");
const createHttpError = require("http-errors");
const { ObjectId } = require("mongodb");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");
const { paginate, pageBody } = require("../../lib/paging");
const { client } = require("../../Dbconfig/DatabaseConfig");
const { titleOf } = require("../backup/sheets");
const { records, keepVersion } = require("./store");

/** মুছে ফেলা ও এডিটের আগের তথ্য দেখা ও ফেরানো। শুধু সুপার অ্যাডমিন। */
const trash = express.Router();
trash.param("id", validateObjectId);
const admin = requireRole(ACCESS.admin);

const LABEL = ["title", "name", "senderName", "spenderName", "post", "subtitle", "email", "label"];
const labelOf = (doc = {}) => {
  const key = LABEL.find((k) => typeof doc[k] === "string" && doc[k].trim());
  return key ? doc[key].trim().slice(0, 120) : "";
};
const amountOf = (doc = {}) => doc.earnValue ?? doc.spendValue ?? doc.amount ?? doc.fixedTk ?? null;
const summary = ({ doc, ...r }) => ({ ...r, area: titleOf(`${r.db}.${r.collection}`).replace(/ \([^)]*\)$/, ""), label: labelOf(doc), amount: amountOf(doc) });

// GET /api/v1/trash?page=1&limit=20&kind=delete|edit&collection=news&q=
trash.get("/", admin, async (req, res, next) => {
  try {
    if (req.query.page === undefined) req.query.page = "1";
    const filter = { kind: req.query.kind === "edit" ? "edit" : "delete" };
    if (req.query.collection) filter.collection = req.query.collection;
    const page = await paginate(records(), req, {
      filter,
      sortable: { at: "at" },
      defaultSort: "at",
      search: [...LABEL.map((k) => `doc.${k}`), "by.name", "by.email"],
      date: { field: "at", type: "date" },
      map: summary,
    });
    res.set("Cache-Control", "no-store").send({ success: true, payload: pageBody(page) });
  } catch (error) {
    next(error);
  }
});

trash.get("/:id", admin, async (req, res, next) => {
  try {
    const row = await records().findOne({ _id: new ObjectId(req.params.id) });
    if (!row) throw createHttpError(404, "তথ্যটি পাওয়া যায়নি");
    res.set("Cache-Control", "no-store").send({ success: true, payload: row });
  } catch (error) {
    next(error);
  }
});

// POST /api/v1/trash/:id/restore — একসাথে মোছা সবকিছু একসাথে ফেরে; আগের কোনো তথ্যের ওপর লেখা হয় না
trash.post("/:id/restore", admin, writeLimiter, async (req, res, next) => {
  try {
    const row = await records().findOne({ _id: new ObjectId(req.params.id) });
    if (!row) throw createHttpError(404, "তথ্যটি পাওয়া যায়নি");
    if (row.restoredAt) throw createHttpError(409, "এটি আগেই ফেরানো হয়েছে");
    const mark = { $set: { restoredAt: new Date(), restoredBy: { email: req.user.email, name: req.user.name || "" } } };

    if (row.kind === "edit") {
      const col = client.db(row.db).collection(row.collection);
      const now = await col.findOne({ _id: row.docId });
      if (!now) throw createHttpError(409, "মূল তথ্যটি মুছে ফেলা হয়েছে; আগে সেটি ফেরান");
      await keepVersion(col, now); // এখনকার লেখাও থেকে যায়
      await col.replaceOne({ _id: row.docId }, row.doc);
      await records().updateOne({ _id: row._id }, mark);
      req.audit = { note: `আগের লেখা ফেরানো: ${labelOf(row.doc)}` };
      return res.send({ success: true, message: "আগের লেখা ফিরিয়ে আনা হয়েছে", payload: { restored: 1 } });
    }

    const rows = await records().find({ batch: row.batch, kind: "delete", restoredAt: { $exists: false } }).toArray();
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        for (const r of rows) {
          const col = client.db(r.db).collection(r.collection);
          if (await col.findOne({ _id: r.docId }, { session, projection: { _id: 1 } })) throw createHttpError(409, "এই তথ্যটি এখনো আছে, ফেরানোর দরকার নেই");
          if (r.collection === "auth" && (await col.findOne({ email: r.doc.email }, { session, projection: { _id: 1 } }))) {
            throw createHttpError(409, "এই ই-মেইলে নতুন অ্যাকাউন্ট খোলা হয়েছে; সেটিতেই রোল দিন");
          }
          await col.insertOne(r.doc, { session });
        }
        await records().updateMany({ _id: { $in: rows.map((r) => r._id) } }, mark, { session });
      });
    } finally {
      await session.endSession();
    }
    req.audit = { note: `মোছা তথ্য ফেরানো: ${labelOf(row.doc)}${rows.length > 1 ? ` (${rows.length}টি)` : ""}` };
    res.send({ success: true, message: "তথ্যটি ফিরিয়ে আনা হয়েছে", payload: { restored: rows.length } });
  } catch (error) {
    next(error);
  }
});

module.exports = trash;
