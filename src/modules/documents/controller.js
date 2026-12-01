const createHttpError = require("http-errors");
const { ObjectId } = require("mongodb");
const { generatedDocuments } = require("../../Dbconfig/DatabaseConfig");

const TYPES = ["notice", "payslip", "report"];
const MAX_TEXT = 200_000; // characters of HTML/text kept per document

// Keep only plain JSON values (strings, numbers, booleans, arrays, objects) and cap their size.
const clean = (value, depth = 0) => {
  if (depth > 6 || value === undefined || value === null) return null;
  if (typeof value === "string") return value.slice(0, MAX_TEXT);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => clean(v, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 100)) {
      if (!k.startsWith("$") && !k.includes(".")) out[k] = clean(v, depth + 1);
    }
    return out;
  }
  return null;
};

/** POST /api/v1/documents — record a generated notice / payslip / report. */
const createDocument = async (req, res, next) => {
  try {
    const { type, number, title, summary, data, html } = req.body || {};
    if (!TYPES.includes(type)) throw createHttpError(400, "অজানা ডকুমেন্টের ধরন");
    if (!title || typeof title !== "string") throw createHttpError(400, "ডকুমেন্টের শিরোনাম প্রয়োজন");

    const doc = {
      type,
      number: typeof number === "string" ? number.slice(0, 80) : "",
      title: title.slice(0, 300),
      summary: typeof summary === "string" ? summary.slice(0, 1000) : "",
      data: clean(data) || {},
      html: typeof html === "string" ? html.slice(0, MAX_TEXT) : "",
      createdBy: { name: req.user?.name || req.decoded?.name || "", email: req.user?.email || req.decoded?.email || "", role: req.user?.role || "" },
      createdAt: new Date(),
    };
    const result = await generatedDocuments.insertOne(doc);
    return res.status(201).send({ success: true, payload: { _id: result.insertedId, ...doc } });
  } catch (error) {
    next(error);
  }
};

/** GET /api/v1/documents?type=&q=&page=&limit= — newest first. */
const listDocuments = async (req, res, next) => {
  try {
    const { type, q } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = {};
    if (TYPES.includes(type)) filter.type = type;
    if (typeof q === "string" && q.trim()) {
      const rx = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").slice(0, 100), "i");
      filter.$or = [{ title: rx }, { number: rx }, { summary: rx }, { "createdBy.name": rx }, { "createdBy.email": rx }];
    }
    const [items, total, counts] = await Promise.all([
      generatedDocuments.find(filter, { projection: { html: 0 } }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      generatedDocuments.countDocuments(filter),
      generatedDocuments.aggregate([{ $group: { _id: "$type", count: { $sum: 1 } } }]).toArray(),
    ]);
    return res.status(200).send({
      success: true,
      payload: { items, total, page, limit, counts: Object.fromEntries(counts.map((c) => [c._id, c.count])) },
    });
  } catch (error) {
    next(error);
  }
};

/** GET /api/v1/documents/:id — full record including the saved text/HTML. */
const getDocument = async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) throw createHttpError(400, "ভুল আইডি");
    const doc = await generatedDocuments.findOne({ _id: new ObjectId(req.params.id) });
    if (!doc) throw createHttpError(404, "ডকুমেন্টটি পাওয়া যায়নি");
    return res.status(200).send({ success: true, payload: doc });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/v1/documents/:id */
const deleteDocument = async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) throw createHttpError(400, "ভুল আইডি");
    const result = await generatedDocuments.deleteOne({ _id: new ObjectId(req.params.id) });
    if (!result.deletedCount) throw createHttpError(404, "ডকুমেন্টটি পাওয়া যায়নি");
    return res.status(200).send({ success: true });
  } catch (error) {
    next(error);
  }
};

module.exports = { createDocument, listDocuments, getDocument, deleteDocument };
