const createHttpError = require("http-errors");
const { ObjectId } = require("mongodb");
const { generatedDocuments } = require("../../Dbconfig/DatabaseConfig");
const { paginate, pageBody } = require("../../lib/paging");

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

// Each kind has its own permission: notices can be given to an ordinary user
// without opening receipts and reports, which hold people's names and money.
const READ = { notice: "documents:read", payslip: "receipts:read", report: "reports:read" };
// A report is only the saved copy of a list the person has just downloaded.
const CREATE = {
  notice: ["documents:create"],
  payslip: ["receipts:create", "monthly:create"],
  report: ["documents:create", "receipts:create"],
};
const allowed = (user, keys) => user?.role === "admin" || keys.some((k) => (user?.permissions || []).includes(k));
const readable = (user) => TYPES.filter((t) => allowed(user, [READ[t]]));
const denied = () => createHttpError(403, "এই কাজের অনুমতি আপনার নেই");

/** POST /api/v1/documents — record a generated notice / payslip / report. */
const createDocument = async (req, res, next) => {
  try {
    const { type, number, title, summary, data, html } = req.body || {};
    if (!TYPES.includes(type)) throw createHttpError(400, "অজানা ডকুমেন্টের ধরন");
    if (!allowed(req.user, CREATE[type])) throw denied();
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
    const { type } = req.query;
    const mine = readable(req.user);
    if (req.query.page === undefined) req.query.page = "1";
    const result = await paginate(generatedDocuments, req, {
      filter: { type: { $in: TYPES.includes(type) ? mine.filter((t) => t === type) : mine } },
      projection: { html: 0 },
      sortable: { created: "createdAt", title: "title", number: "number" },
      defaultSort: "created",
      search: ["title", "number", "summary", "createdBy.name", "createdBy.email"],
      date: { field: "createdAt", type: "date" },
    });
    const counts = await generatedDocuments.aggregate([{ $match: { type: { $in: mine } } }, { $group: { _id: "$type", count: { $sum: 1 } } }]).toArray();
    return res.status(200).send({
      success: true,
      payload: pageBody(result, { counts: Object.fromEntries(counts.map((c) => [c._id, c.count])) }),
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
    if (!readable(req.user).includes(doc.type)) throw denied();
    return res.status(200).send({ success: true, payload: doc });
  } catch (error) {
    next(error);
  }
};

module.exports = { createDocument, listDocuments, getDocument };
