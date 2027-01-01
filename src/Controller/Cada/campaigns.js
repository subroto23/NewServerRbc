const { ObjectId } = require("mongodb");
const createHttpError = require("http-errors");
const { client, Cada, pronamiCampaigns } = require("../../Dbconfig/DatabaseConfig");
const { handleSuccess } = require("../../Services/SuccessError");
const { cleanText, toEnglishDigits } = require("../../lib/money");
const { ACCESS } = require("../../lib/roles");

/**
 * Puja contribution lists ("campaigns"): one list per puja and year, e.g.
 * "দুর্গা পূজা ২০২৬". Every contribution (Cada) belongs to one list.
 *
 *   status:    "active" (entries can change) | "closed" (kept as history, read only)
 *   published: shown on the public প্রণামী page
 *   current:   the list opened by default (only one at a time)
 */

const NUM = (field) => ({ $convert: { input: `$${field}`, to: "double", onError: 0, onNull: 0 } });

/** Managers see every list; other members only published ones. */
const isManager = (req) =>
  ACCESS.cadaManagers.includes(req.user?.role) || (req.user?.permissions || []).some((k) => String(k).startsWith("pronami:"));

// Lists created before campaigns existed: put them in one list, once.
let ready = null;
const ensureCampaigns = () => {
  if (!ready) {
    ready = (async () => {
      let current = await pronamiCampaigns.findOne({ current: true });
      if (!current) current = await pronamiCampaigns.find().sort({ year: -1, createdAt: -1 }).limit(1).next();
      if (!current) {
        const oldest = await Cada.find({}, { projection: { createdAt: 1 } }).sort({ _id: 1 }).limit(1).next();
        const year = (oldest?.createdAt ? new Date(oldest.createdAt) : oldest?._id?.getTimestamp?.() || new Date()).getFullYear();
        const doc = { name: "দুর্গা পূজা", year, note: "", status: "active", published: true, current: true, createdAt: new Date(), createdBy: "system" };
        const { insertedId } = await pronamiCampaigns.insertOne(doc);
        current = { _id: insertedId, ...doc };
      } else if (!current.current) {
        await pronamiCampaigns.updateOne({ _id: current._id }, { $set: { current: true } });
      }
      await Cada.updateMany({ campaignId: { $exists: false } }, { $set: { campaignId: current._id } });
      return true;
    })().catch((error) => {
      ready = null; // try again next time
      throw error;
    });
  }
  return ready;
};

const currentCampaign = async () => {
  await ensureCampaigns();
  return (await pronamiCampaigns.findOne({ current: true })) || pronamiCampaigns.find().sort({ year: -1, createdAt: -1 }).limit(1).next();
};

/** The list a request is about: ?campaign=id (or body.campaignId), else the current one. */
const resolveCampaign = async (req, id) => {
  await ensureCampaigns();
  const raw = id ?? req.query?.campaign ?? req.body?.campaignId;
  let campaign;
  if (raw) {
    if (!ObjectId.isValid(String(raw))) throw createHttpError(400, "ভুল প্রণামী তালিকা");
    campaign = await pronamiCampaigns.findOne({ _id: new ObjectId(String(raw)) });
    if (!campaign) throw createHttpError(404, "প্রণামীর তালিকাটি পাওয়া যায়নি");
  } else {
    campaign = await currentCampaign();
  }
  if (campaign && !campaign.published && !isManager(req)) throw createHttpError(404, "প্রণামীর তালিকাটি পাওয়া যায়নি");
  return campaign;
};

/** Closed (archived) lists are history: no new entries, edits or payments. */
const assertOpen = async (campaignId) => {
  if (!campaignId) return;
  const c = await pronamiCampaigns.findOne({ _id: campaignId }, { projection: { status: 1, name: 1, year: 1 } });
  if (c?.status === "closed") throw createHttpError(409, `${c.name} ${c.year}-এর তালিকা বন্ধ করা হয়েছে; শুধু দেখা ও ডাউনলোড করা যাবে`);
};

const titleOf = (c) => (c ? `${c.name} ${toEnglishDigits(String(c.year)).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d])}` : "");

const stats = async (ids) => {
  const rows = await Cada.aggregate([
    { $match: { campaignId: { $in: ids } } },
    {
      $group: {
        _id: "$campaignId",
        count: { $sum: 1 },
        fixed: { $sum: NUM("fixedTk") },
        paid: { $sum: NUM("paidTk") },
        cleared: { $sum: { $cond: [{ $and: [{ $gt: [NUM("fixedTk"), 0] }, { $gte: [NUM("paidTk"), NUM("fixedTk")] }] }, 1, 0] } },
      },
    },
  ]).toArray();
  return Object.fromEntries(rows.map((r) => [String(r._id), { count: r.count, fixed: r.fixed, paid: r.paid, remaining: Math.max(0, r.fixed - r.paid), cleared: r.cleared }]));
};

const readFields = (body = {}, partial = false) => {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = cleanText(body.name, 60);
    if (!name || name.length < 2) throw createHttpError(400, "পূজার নাম লিখুন");
    out.name = name;
  }
  if (!partial || body.year !== undefined) {
    const year = parseInt(toEnglishDigits(String(body.year ?? "")), 10);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw createHttpError(400, "সঠিক সাল লিখুন (যেমন ২০২৬)");
    out.year = year;
  }
  if (body.note !== undefined) out.note = cleanText(body.note, 300) || "";
  if (body.status !== undefined) {
    if (!["active", "closed"].includes(body.status)) throw createHttpError(400, "ভুল অবস্থা");
    out.status = body.status;
  }
  if (body.published !== undefined) out.published = body.published === true || body.published === "true";
  return out;
};

const assertUnique = async ({ name, year }, exceptId) => {
  const rx = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
  const dup = await pronamiCampaigns.findOne({ name: rx, year, ...(exceptId ? { _id: { $ne: exceptId } } : {}) });
  if (dup) throw createHttpError(409, `${titleOf(dup)}-এর তালিকা আগেই আছে`);
};

// GET /cada/campaigns
const listCampaigns = async (req, res, next) => {
  try {
    await ensureCampaigns();
    const filter = isManager(req) ? {} : { published: true };
    const list = await pronamiCampaigns.find(filter).sort({ year: -1, createdAt: -1 }).toArray();
    const s = await stats(list.map((c) => c._id));
    const empty = { count: 0, fixed: 0, paid: 0, remaining: 0, cleared: 0 };
    // যে তহবিলের সাথে তালিকাটি যুক্ত (লুকানো/মুছে ফেলা নয় এবং এই মানুষটির দেখার অনুমতি আছে), তার লিংক: প্রণামী পাতা থেকে পুরো আয়-ব্যয় দেখা যায়
    const { canView } = require("../../modules/funds/controller");
    const funds = list.length
      ? (await client.db("rbcDatabase").collection("fundEvents")
          .find({ campaignId: { $in: list.map((c) => c._id) }, deleted: { $ne: true }, hidden: { $ne: true }, purged: { $ne: true } }, { projection: { title: 1, campaignId: 1, visibility: 1, managers: 1, assistants: 1 } })
          .toArray()).filter((e) => canView(e, req.user))
      : [];
    return handleSuccess(res, {
      message: "প্রণামীর তালিকাসমূহ",
      payload: list.map((c) => {
        const f = funds.find((x) => String(x.campaignId) === String(c._id));
        return { ...c, title: titleOf(c), stats: s[String(c._id)] || empty, fund: f ? { _id: f._id, title: f.title } : null };
      }),
    });
  } catch (error) {
    next(error);
  }
};

// POST /cada/campaigns { name, year, note, published, makeCurrent, copyFrom, copyAmounts }
const createCampaign = async (req, res, next) => {
  try {
    await ensureCampaigns();
    const fields = readFields(req.body);
    await assertUnique(fields);
    const makeCurrent = req.body?.makeCurrent !== false && req.body?.makeCurrent !== "false";
    const doc = { note: "", status: "active", published: true, ...fields, current: false, createdAt: new Date(), createdBy: req.user.email };
    const { insertedId } = await pronamiCampaigns.insertOne(doc);
    if (makeCurrent) {
      await pronamiCampaigns.updateMany({ _id: { $ne: insertedId } }, { $set: { current: false } });
      await pronamiCampaigns.updateOne({ _id: insertedId }, { $set: { current: true } });
    }

    // আগের তালিকা থেকে নামগুলো (চাইলে ধার্য টাকাসহ) নতুন তালিকায়; প্রদান শূন্য থেকে শুরু
    let copied = 0;
    if (req.body?.copyFrom && ObjectId.isValid(String(req.body.copyFrom))) {
      const fromId = new ObjectId(String(req.body.copyFrom));
      const withAmounts = req.body.copyAmounts === true || req.body.copyAmounts === "true";
      const people = await Cada.find({ campaignId: fromId }, { projection: { name: 1, fixedTk: 1 } }).sort({ name: 1 }).limit(2000).toArray();
      if (people.length) {
        const now = new Date();
        await Cada.insertMany(
          people.map((p) => ({ name: p.name, fixedTk: withAmounts ? Number(p.fixedTk) || 0 : 0, paidTk: 0, campaignId: insertedId, createdAt: now, createdBy: req.user.email })),
        );
        copied = people.length;
      }
    }
    req.audit = { after: { ...doc, copied }, note: `নতুন প্রণামীর তালিকা: ${titleOf(doc)}${copied ? ` (${copied} জনের নাম আগের তালিকা থেকে)` : ""}` };
    return handleSuccess(res, { statusCode: 201, message: "নতুন প্রণামীর তালিকা তৈরি হয়েছে", payload: { insertedId, copied } });
  } catch (error) {
    next(error);
  }
};

// PATCH /cada/campaigns/:id { name, year, note, status, published, current }
const updateCampaign = async (req, res, next) => {
  try {
    await ensureCampaigns();
    const _id = new ObjectId(req.params.id);
    const before = await pronamiCampaigns.findOne({ _id });
    if (!before) throw createHttpError(404, "প্রণামীর তালিকাটি পাওয়া যায়নি");
    const fields = readFields(req.body, true);
    if (fields.name !== undefined || fields.year !== undefined) await assertUnique({ name: fields.name ?? before.name, year: fields.year ?? before.year }, _id);
    const makeCurrent = req.body?.current === true || req.body?.current === "true";
    if (Object.keys(fields).length) await pronamiCampaigns.updateOne({ _id }, { $set: { ...fields, updatedAt: new Date(), updatedBy: req.user.email } });
    if (makeCurrent) {
      await pronamiCampaigns.updateMany({ _id: { $ne: _id } }, { $set: { current: false } });
      await pronamiCampaigns.updateOne({ _id }, { $set: { current: true } });
    }
    const after = await pronamiCampaigns.findOne({ _id });
    req.audit = { before, after, note: `প্রণামীর তালিকা পরিবর্তন: ${titleOf(after)}` };
    return handleSuccess(res, { message: "হালনাগাদ হয়েছে", payload: { ...after, title: titleOf(after) } });
  } catch (error) {
    next(error);
  }
};

// DELETE /cada/campaigns/:id — only an empty list (history is never thrown away)
const deleteCampaign = async (req, res, next) => {
  try {
    await ensureCampaigns();
    const _id = new ObjectId(req.params.id);
    const c = await pronamiCampaigns.findOne({ _id });
    if (!c) throw createHttpError(404, "প্রণামীর তালিকাটি পাওয়া যায়নি");
    const used = await Cada.countDocuments({ campaignId: _id });
    if (used) throw createHttpError(409, `এই তালিকায় ${used} জনের হিসাব আছে; মোছা যাবে না। চাইলে “বন্ধ” করে রাখুন।`);
    await pronamiCampaigns.deleteOne({ _id });
    if (c.current) {
      const next_ = await pronamiCampaigns.find().sort({ year: -1, createdAt: -1 }).limit(1).next();
      if (next_) await pronamiCampaigns.updateOne({ _id: next_._id }, { $set: { current: true } });
    }
    req.audit = { before: c, note: `প্রণামীর তালিকা মোছা: ${titleOf(c)}` };
    return handleSuccess(res, { message: "তালিকাটি মুছে ফেলা হয়েছে", payload: { _id } });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /cada/campaigns/:id/card — শেয়ার করা লিংকের প্রিভিউ (og ট্যাগ) এর জন্য: শুধু নাম আর মোট হিসাব।
 * লগইন লাগে না, তাই কারো নাম বা টাকা আলাদা করে দেখায় না; প্রণামী পাতায় দেখানো (published) তালিকা ছাড়া কিছু দেয় না।
 */
const campaignCard = async (req, res, next) => {
  try {
    const c = await pronamiCampaigns.findOne({ _id: new ObjectId(req.params.id) }, { projection: { name: 1, year: 1, published: 1, status: 1 } });
    if (!c || c.published === false) throw createHttpError(404, "তালিকাটি পাওয়া যায়নি");
    const [t] = await Cada.aggregate([{ $match: { campaignId: c._id } }, { $group: { _id: null, count: { $sum: 1 }, fixed: { $sum: NUM("fixedTk") }, paid: { $sum: NUM("paidTk") } } }]).toArray();
    res.set("Cache-Control", "public, max-age=300");
    return handleSuccess(res, { message: "তালিকা", payload: { _id: c._id, title: titleOf(c), status: c.status, count: t?.count || 0, fixed: t?.fixed || 0, paid: t?.paid || 0 } });
  } catch (error) {
    next(error);
  }
};

module.exports = { ensureCampaigns, campaignCard, currentCampaign, resolveCampaign, assertOpen, isManager, titleOf, stats, NUM, readFields, assertUnique, listCampaigns, createCampaign, updateCampaign, deleteCampaign };
