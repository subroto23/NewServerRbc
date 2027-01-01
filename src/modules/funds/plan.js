/**
 * আয়োজন: তহবিলের টাকার বাইরে পূজার সব কাজের খাতা।
 *  - program  কর্মসূচি (আজ কী কী পূজা/অনুষ্ঠান, কখন)
 *  - duty     দায়িত্ব ও পালা (মণ্ডপী, পাহারা, প্রসাদ বিতরণ, মন্দিরে উপস্থিত …)
 *  - task     কাজের তালিকা (কে করবেন, কবের মধ্যে, হলো কি না)
 *  - gift     দান সামগ্রী (পূজার জন্য কেউ দুধ, চাল ইত্যাদি দিলেন)
 *  - seva     সেবা ও আপ্যায়ন (কোন বেলায় কে পাল/ব্রাহ্মণ/অতিথিদের খাওয়ালেন, কতজন)
 *  - mandap   মণ্ডপ/ক্লাবকে দান (তহবিলের টাকা নয়; কী, কোন উদ্দেশ্যে, কার মাধ্যমে)
 *  - borrow   ধার আনা মালামাল (কার বাড়ি থেকে কয়টা চেয়ার, ফেরত হলো কি না)
 *
 * কেউ কিছু মোছেন না: "বাতিল" চিহ্ন পড়ে, আর প্রতিটি বদল আগে-পরে সহ ইতিহাসে থাকে।
 * অনুমতি: কর্মসূচি, দায়িত্ব ও কাজ লেখেন ম্যানেজার; বাকিগুলো ম্যানেজার ও সহকারী (সহকারী শুধু নিজের লেখা বদলান)।
 * সবার জন্য খোলা পাতা (ম্যানেজার চালু করলে): শুধু কর্মসূচি, দায়িত্বের নাম ও "সবাই দেখবে" চিহ্ন দেওয়া তথ্য; ফোন নম্বর কখনো নয়।
 */
const createHttpError = require("http-errors");
const { helpers: h } = require("./controller");

const Plan = h.db.collection("fundPlan");
const TYPES = {
  program: { label: "কর্মসূচি", manager: true, pub: true },
  duty: { label: "দায়িত্ব ও পালা", manager: true, pub: true },
  task: { label: "কাজ", manager: true, pub: false },
  gift: { label: "দান সামগ্রী", manager: false, pub: false },
  seva: { label: "সেবা ও আপ্যায়ন", manager: false, pub: true },
  mandap: { label: "মণ্ডপে দান", manager: false, pub: false },
  borrow: { label: "ধার আনা মালামাল", manager: false, pub: false },
};
const STATUS = { task: ["todo", "doing", "done"], borrow: ["out", "returned"], default: ["planned", "done"] };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const LABELS = {
  title: "বিষয়", person: "নাম", phone: "ফোন", people: "যাঁরা", group: "দল", date: "তারিখ", from: "শুরু", to: "শেষ", qty: "পরিমাণ", unit: "একক",
  amount: "টাকা", headcount: "কতজন", purpose: "উদ্দেশ্য", via: "কার মাধ্যমে", place: "স্থান", note: "নোট", status: "অবস্থা", public: "সবাই দেখবে", visibility: "কে দেখবে", returnedQty: "ফেরত পরিমাণ", cancelled: "বাতিল",
};

const num = (v) => {
  if (v === "" || v === null || v === undefined) return null;
  const n = h.money(v);
  if (Number.isNaN(n) || n < 0) throw createHttpError(400, "সংখ্যা সঠিক নয়");
  return n;
};
const VIS = { public: "সবার জন্য খোলা", committee: "শুধু কমিটি ও টিম" };
/** প্রতিটি লেখা আলাদা করে খোলা/বন্ধ। পুরনো লেখায় visibility না থাকলে আগের নিয়ম: public চিহ্ন + অনুষ্ঠানের খোলা পাতা। */
const isPub = (r, event) => (r.visibility ? r.visibility === "public" : Boolean(r.public && event?.planPublic));
const showVal = (v) => (Array.isArray(v) ? v.join(", ") : v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "হ্যাঁ" : "না") : String(v));
const diff = (a, b) => Object.keys(b).filter((k) => LABELS[k] && showVal(a?.[k]) !== showVal(b[k])).map((k) => ({ field: k, label: LABELS[k], from: showVal(a?.[k]), to: showVal(b[k]) }));
const trace = (req, action, changes = []) => ({ at: new Date(), by: h.who(req), action, changes });

/** ফর্ম থেকে আসা তথ্য যাচাই; partial হলে শুধু পাঠানো ঘরগুলো। */
const read = (type, b, partial = false) => {
  const out = {};
  const has = (k) => !partial || Object.prototype.hasOwnProperty.call(b, k);
  if (has("title")) out.title = h.s(b.title, 160);
  if (has("person")) out.person = h.s(b.person, 120);
  if (has("phone")) out.phone = h.s(b.phone, 30);
  if (has("people")) out.people = (Array.isArray(b.people) ? b.people : String(b.people || "").split(/[,\n]/)).map((x) => h.s(String(x), 80)).filter(Boolean).slice(0, 40);
  if (has("group")) out.group = h.s(b.group, 80);
  if (has("date")) {
    out.date = h.s(b.date, 10);
    if (out.date && !h.ISO.test(out.date)) throw createHttpError(400, "তারিখ সঠিক নয়");
  }
  for (const k of ["from", "to"]) if (has(k)) {
    out[k] = h.s(b[k], 5);
    if (out[k] && !TIME.test(out[k])) throw createHttpError(400, "সময় সঠিক নয় (যেমন 18:30)");
  }
  for (const k of ["qty", "amount", "headcount", "returnedQty"]) if (has(k)) out[k] = num(b[k]);
  for (const k of ["unit", "purpose", "via", "place"]) if (has(k)) out[k] = h.s(b[k], 120);
  if (has("note")) out.note = h.s(b.note, 600);
  if (has("visibility") && b.visibility !== undefined) out.visibility = b.visibility === "public" ? "public" : "committee";
  else if (has("public") && b.public !== undefined) out.visibility = b.public ? "public" : "committee";
  if (out.visibility) out.public = out.visibility === "public";
  if (has("status")) {
    const ok = STATUS[type] || STATUS.default;
    out.status = ok.includes(b.status) ? b.status : ok[0];
  }
  if (!partial) {
    if (!out.title) throw createHttpError(400, type === "borrow" || type === "gift" ? "কী জিনিস, লিখুন" : "বিষয়/নাম লিখুন");
    if (["gift", "seva", "mandap", "borrow"].includes(type) && !out.person) throw createHttpError(400, type === "borrow" ? "কার বাড়ি থেকে আনা, লিখুন" : "কে দিলেন, নাম লিখুন");
    if (type === "duty" && !out.people.length && !out.group) throw createHttpError(400, "কারা দায়িত্বে, নাম বা দল লিখুন");
    if (!out.visibility) { out.visibility = "committee"; out.public = false; }
  }
  if (out.from && out.to && out.to < out.from && type !== "duty") throw createHttpError(400, "শেষের সময় শুরুর আগে হতে পারে না");
  if (type === "borrow" && out.returnedQty !== undefined && out.qty !== undefined && out.qty !== null && out.returnedQty > out.qty) throw createHttpError(400, "যত আনা হয়েছে তার বেশি ফেরত লেখা যায় না");
  return out;
};

const canWrite = (me, type) => (TYPES[type].manager ? me.manager : me.member);
/** বাইরের দর্শকের জন্য ফোন/ইমেইল লুকানো */
const view = (r, me) => {
  const x = { ...r, visibility: r.visibility || (r.public ? "public" : "committee") };
  if (!me.member) {
    delete x.phone;
    x.createdBy = { name: r.createdBy?.name || "" };
    x.history = (r.history || []).map((y) => ({ ...y, by: { name: y.by?.name || "" } }));
  }
  return x;
};

/** GET /funds/:id/plan — আয়োজনের সব তথ্য (যাঁরা তহবিল দেখতে পারেন)। */
const list = async (req, res, next) => {
  try {
    const { event, me } = await h.needView(req);
    const rows = await Plan.find({ eventId: event._id }).sort({ date: 1, from: 1, createdAt: 1 }).limit(3000).toArray();
    const can = Object.fromEntries(Object.keys(TYPES).map((t) => [t, canWrite(me, t) && !me.locked && (event.status !== "closed" || me.manager)]));
    res.send({ success: true, payload: { items: rows.map((r) => ({ ...view(r, me), shown: isPub(r, event) })), can, publicCount: rows.filter((r) => !r.cancelled && isPub(r, event)).length, publicPage: Boolean(event.planPublic), types: Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v.label])), today: h.today() } });
  } catch (e) {
    next(e);
  }
};

/** POST /funds/:id/plan — নতুন তথ্য। */
const create = async (req, res, next) => {
  try {
    const { event, me } = await h.needMember(req);
    const type = String(req.body?.type || "");
    if (!TYPES[type]) throw createHttpError(400, "কী লিখছেন, বোঝা যায়নি");
    if (!canWrite(me, type)) throw createHttpError(403, `${TYPES[type].label} শুধু ম্যানেজার লিখতে পারেন`);
    const body = read(type, req.body || {});
    const doc = { eventId: event._id, type, ...body, status: body.status || (STATUS[type] || STATUS.default)[0], createdBy: h.who(req), createdAt: new Date(), history: [trace(req, "create")] };
    const r = await Plan.insertOne(doc);
    res.status(201).send({ success: true, payload: { ...doc, _id: r.insertedId } });
  } catch (e) {
    next(e);
  }
};

/** PATCH /funds/:id/plan/:rid — বদল বা বাতিল ({ cancelled: true })। আগে-পরে ইতিহাসে থাকে। */
const update = async (req, res, next) => {
  try {
    const { event, me } = await h.needMember(req);
    const rid = h.oid(req.params.rid);
    if (!rid) throw createHttpError(400, "অবৈধ আইডি");
    const row = await Plan.findOne({ _id: rid, eventId: event._id });
    if (!row) throw createHttpError(404, "পাওয়া যায়নি");
    if (!canWrite(me, row.type)) throw createHttpError(403, "এটি বদলানোর অনুমতি আপনার নেই");
    if (!me.manager && row.createdBy?.email !== String(req.user.email || "").toLowerCase()) throw createHttpError(403, "সহকারী শুধু নিজের লেখা বদলাতে পারেন");
    const b = req.body || {};
    const next1 = read(row.type, b, true);
    if (Object.prototype.hasOwnProperty.call(b, "cancelled")) next1.cancelled = Boolean(b.cancelled);
    if (next1.title === "" || (next1.person === "" && ["gift", "seva", "mandap", "borrow"].includes(row.type))) throw createHttpError(400, "নাম ফাঁকা রাখা যায় না");
    const merged = { ...row, ...next1 };
    if (row.type === "borrow" && merged.qty != null && merged.returnedQty != null && merged.returnedQty > merged.qty) throw createHttpError(400, "যত আনা হয়েছে তার বেশি ফেরত লেখা যায় না");
    if (row.type === "borrow" && next1.returnedQty !== undefined && merged.qty != null) next1.status = merged.returnedQty >= merged.qty ? "returned" : "out";
    const changes = diff(row, next1);
    if (!changes.length) return res.send({ success: true, payload: view(row, me) });
    await Plan.updateOne({ _id: rid }, { $set: { ...next1, updatedAt: new Date(), updatedBy: h.who(req) }, $push: { history: trace(req, next1.cancelled ? "cancel" : "update", changes) } });
    res.send({ success: true, payload: view(await Plan.findOne({ _id: rid }), me) });
  } catch (e) {
    next(e);
  }
};

/** PATCH /funds/:id/plan-public { on } — সবার জন্য খোলা পাতা চালু/বন্ধ (ম্যানেজার)। */
const setPublic = async (req, res, next) => {
  try {
    const { event, me } = await h.needMember(req);
    if (!me.manager) throw createHttpError(403, "শুধু ম্যানেজার এটি করতে পারেন");
    const on = Boolean(req.body?.on);
    await h.Events.updateOne({ _id: event._id }, { $set: { planPublic: on, planPublicBy: { ...h.who(req), at: new Date() } } });
    res.send({ success: true, payload: { publicPage: on } });
  } catch (e) {
    next(e);
  }
};

/**
 * GET /funds/:id/public — লগইন ছাড়া সবার জন্য: অনুষ্ঠানের নাম-তারিখ, কর্মসূচি, দায়িত্ব ও সেবার নাম।
 * টাকার হিসাব, ফোন, ইমেইল, দান-ধার কিছুই নয় (শুধু "সবাই দেখবে" চিহ্ন দেওয়াগুলো)।
 */
const publicPage = async (req, res, next) => {
  try {
    const event = await h.loadEvent(req);
    if (event.deleted || event.hidden || !h.isOpenPage(event)) throw createHttpError(404, "এই অনুষ্ঠানের পাতা খোলা নেই");
    const all = await Plan.find({ eventId: event._id, cancelled: { $ne: true }, $or: [{ visibility: "public" }, { visibility: { $exists: false }, public: true }] })
      .project({ type: 1, title: 1, person: 1, people: 1, group: 1, date: 1, from: 1, to: 1, place: 1, status: 1, headcount: 1, qty: 1, unit: 1, purpose: 1, visibility: 1, public: 1 })
      .sort({ date: 1, from: 1 }).limit(1000).toArray();
    const rows = all.filter((r) => isPub(r, event)).map(({ visibility, public: _p, ...r }) => r);
    // কমিটি সবাই দেখতে পারেন (ফোন নম্বর ছাড়া)
    const committee = (event.committee || []).filter((m) => m.name).map((m) => ({ name: m.name, post: m.post || "" }));
    if (!rows.length && !committee.length) throw createHttpError(404, "এই অনুষ্ঠানের পাতা খোলা নেই");
    res.set("Cache-Control", "public, max-age=60");
    res.send({ success: true, payload: { event: { _id: event._id, title: event.title, template: event.template || "", place: event.place || "", startDate: event.startDate || "", endDate: event.endDate || "" }, committee, items: rows, today: h.today() } });
  } catch (e) {
    next(e);
  }
};

/** GET /funds/public-list — যেসব অনুষ্ঠানের খোলা পাতা চালু (লগইন লাগে না): শুধু নাম, তারিখ, স্থান। */
const publicList = async (req, res, next) => {
  try {
    const ids = (await Plan.aggregate([{ $match: { visibility: "public", cancelled: { $ne: true } } }, { $group: { _id: "$eventId" } }]).toArray()).map((x) => x._id);
    const rows = await h.Events.find({ $or: [{ planPublic: true }, { _id: { $in: ids } }, { "committee.0": { $exists: true } }], deleted: { $ne: true }, hidden: { $ne: true }, purged: { $ne: true }, visibility: { $in: ["public", null] } })
      .project({ title: 1, place: 1, startDate: 1, endDate: 1, template: 1 }).sort({ startDate: -1 }).limit(50).toArray();
    res.set("Cache-Control", "public, max-age=60");
    res.send({ success: true, payload: rows });
  } catch (e) {
    next(e);
  }
};

module.exports = { publicList, list, create, update, setPublic, publicPage, Plan, TYPES };
