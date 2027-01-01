/**
 * আয়োজন: টাকার হিসাবের বাইরে অনুষ্ঠানের সব কাজ (fundPlans)।
 *
 * - ধরন: program কর্মসূচি, duty দায়িত্ব, task কাজ, gift দান সামগ্রী, seva সেবা, mandap মণ্ডপে দান, borrow ধার আনা।
 * - এখানকার টাকা (মণ্ডপে দান) তহবিলের হিসাবে যোগ হয় না।
 * - প্রতিটি লেখা হয় "সবার জন্য" (shown: true), নয়তো শুধু টিমের। নতুন লেখা নিজে থেকে সবার জন্য খোলে না।
 * - টিমের বাইরে কেউ (লগইন করা বা না করা) শুধু shown লেখা পান, আর তাতেও শুধু PUBLIC_FIELDS: ফোন, টাকা, নোট, কে লিখেছেন, ইতিহাস কিছুই নয়।
 * - কিছু মোছা হয় না, "বাতিল" হয়। সহকারী শুধু নিজের লেখা বদলান, ম্যানেজার সবারটা।
 */
const createHttpError = require("http-errors");
const { client } = require("../../Dbconfig/DatabaseConfig");
const { helpers } = require("./controller");
const { isOpenPage } = require("./visibility");

const { Events, LIVE, s, money, oid, today, who, diff, trace, safeHistory, needView, needMember, needManager } = helpers;
const Plans = client.db("rbcDatabase").collection("fundPlans");

const TYPES = ["program", "duty", "task", "gift", "seva", "mandap", "borrow"];
const STATUS = { task: ["todo", "doing", "done"] };
const DEFAULT_STATUS = ["planned", "done"];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const PUBLIC_FIELDS = ["_id", "type", "title", "person", "people", "group", "date", "from", "to", "place", "qty", "unit", "headcount", "returnedQty", "status"];

/** অনুষ্ঠানের খোলা পাতা আছে কি না (লগইন ছাড়া দেখা যায়)। */
const isOpen = (event) => isOpenPage(event) && event.planPublic !== false && !event.hidden && !event.deleted && !event.purged;
const pick = (row) => Object.fromEntries(PUBLIC_FIELDS.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]));
const order = (a, b) => (a.date || "9999").localeCompare(b.date || "9999") || (a.from || "99").localeCompare(b.from || "99") || a.createdAt - b.createdAt;
const openRows = (eventId) => Plans.find({ eventId, shown: true, cancelled: { $ne: true } }).limit(2000).toArray();

const number = (v, label) => {
  if (v === "" || v === undefined || v === null) return null;
  const n = money(v);
  if (Number.isNaN(n)) throw createHttpError(400, `${label} সঠিক নয়`);
  return n;
};
const names = (v) => [...new Set((Array.isArray(v) ? v : String(v || "").split(",")).map((n) => s(n, 120)).filter(Boolean))].slice(0, 60);

/** পাঠানো ঘরগুলো যাচাই; বদলের সময় b = আগের লেখা + নতুন ঘর। */
const readPlan = (type, b) => {
  const title = s(b.title, 200);
  if (!title) throw createHttpError(400, "নাম বা বিবরণ লিখুন");
  for (const [k, rx, msg] of [["date", ISO, "তারিখ"], ["from", TIME, "শুরুর সময়"], ["to", TIME, "শেষের সময়"]])
    if (b[k] && !rx.test(b[k])) throw createHttpError(400, `${msg} সঠিক নয়`);
  const row = {
    title,
    person: s(b.person, 160),
    phone: s(b.phone, 30),
    people: names(b.people),
    group: s(b.group, 120),
    date: b.date || "",
    from: b.from || "",
    to: b.to || "",
    place: s(b.place, 200),
    qty: number(b.qty, "পরিমাণ"),
    unit: s(b.unit, 30),
    amount: number(b.amount, "টাকার পরিমাণ"),
    headcount: number(b.headcount, "মানুষের সংখ্যা"),
    returnedQty: number(b.returnedQty, "ফেরতের পরিমাণ"),
    purpose: s(b.purpose, 200),
    via: s(b.via, 120),
    note: s(b.note, 1000),
  };
  if (type === "borrow") {
    if (row.qty && row.returnedQty > row.qty) throw createHttpError(400, "যত আনা হয়েছে তার বেশি ফেরত লেখা যায় না");
    row.status = row.returnedQty > 0 && row.returnedQty >= (row.qty || 0) ? "returned" : "out";
  } else {
    const list = STATUS[type] || DEFAULT_STATUS;
    row.status = list.includes(b.status) ? b.status : list[0];
  }
  return row;
};
const shownFrom = (v) => {
  if (v !== "public" && v !== "committee") throw createHttpError(400, "কে দেখবেন, সঠিকভাবে বাছুন");
  return v === "public";
};
const memberRow = ({ eventId, ...row }, me) => ({ ...row, history: safeHistory(row.history, me) });

/** GET /funds/:id/plan — টিম সব দেখে; অন্যরা শুধু সবার জন্য খোলা লেখা। can: কোন ধরনে আমি লিখতে পারি। */
const listPlan = async (req, res, next) => {
  try {
    const { event, me } = await needView(req);
    const rows = me.member ? await Plans.find({ eventId: event._id }).limit(5000).toArray() : await openRows(event._id);
    const write = !me.locked && (me.manager || (me.assistant && event.status !== "closed"));
    res.send({
      success: true,
      payload: {
        items: rows.sort(order).map((r) => (me.member ? memberRow(r, me) : { ...pick(r), shown: true })),
        can: Object.fromEntries(TYPES.map((t) => [t, write])),
        publicCount: isOpen(event) ? rows.filter((r) => r.shown && !r.cancelled).length : 0,
        planPublic: event.planPublic !== false,
        today: today(),
      },
    });
  } catch (e) {
    next(e);
  }
};

/** POST /funds/:id/plan { type, title, …, visibility: "public" | "committee" } */
const createPlan = async (req, res, next) => {
  try {
    const { event, me } = await needMember(req);
    const b = req.body || {};
    if (!TYPES.includes(b.type)) throw createHttpError(400, "কী ধরনের লেখা, বাছুন");
    const now = new Date();
    const doc = {
      eventId: event._id, type: b.type, ...readPlan(b.type, b),
      shown: b.visibility === undefined ? false : shownFrom(b.visibility),
      cancelled: false, createdBy: who(req), createdAt: now, updatedAt: now, history: [trace(req, "create")],
    };
    const r = await Plans.insertOne(doc);
    res.status(201).send({ success: true, payload: memberRow({ ...doc, _id: r.insertedId }, me) });
  } catch (e) {
    next(e);
  }
};

/** PATCH /funds/:id/plan/:rid — যেকোনো ঘর, visibility বা { cancelled }। */
const updatePlan = async (req, res, next) => {
  try {
    const { event, me } = await needMember(req);
    const id = oid(req.params.rid);
    const old = id && (await Plans.findOne({ _id: id, eventId: event._id }));
    if (!old) throw createHttpError(404, "লেখাটি পাওয়া যায়নি");
    if (!me.manager && old.createdBy?.email !== who(req).email) throw createHttpError(403, "অন্যের লেখা শুধু ম্যানেজার বদলাতে পারেন");
    const b = req.body || {};
    if (old.cancelled && b.cancelled !== false) throw createHttpError(409, "বাতিল লেখা বদলাতে আগে আবার চালু করুন");
    const set = readPlan(old.type, { ...old, ...b });
    set.shown = b.visibility === undefined ? Boolean(old.shown) : shownFrom(b.visibility);
    set.cancelled = b.cancelled === undefined ? Boolean(old.cancelled) : b.cancelled === true;
    const changes = diff(old, set);
    if (set.shown !== Boolean(old.shown)) {
      const name = (x) => (x ? "সবার জন্য" : "শুধু কমিটি");
      changes.push({ field: "shown", label: "কে দেখবেন", from: name(old.shown), to: name(set.shown) });
    }
    if (!changes.length) return res.send({ success: true, payload: memberRow(old, me) });
    const action = set.cancelled && !old.cancelled ? "cancel" : !set.cancelled && old.cancelled ? "restore" : "update";
    const entry = trace(req, action, changes.filter((c) => c.field !== "cancelled"));
    Object.assign(set, { updatedAt: new Date(), updatedBy: who(req) });
    req.audit = { before: old, note: "আয়োজনের লেখা বদল" };
    await Plans.updateOne({ _id: id }, { $set: set, $push: { history: entry } });
    res.send({ success: true, payload: memberRow({ ...old, ...set, history: [...(old.history || []), entry] }, me) });
  } catch (e) {
    next(e);
  }
};

/** PATCH /funds/:id/plan-public { on } — পুরো খোলা পাতা চালু/বন্ধ (ম্যানেজার)। কোন লেখা খোলা, তা বদলায় না। */
const setPublic = async (req, res, next) => {
  try {
    const { event } = await needManager(req);
    if (typeof req.body?.on !== "boolean") throw createHttpError(400, "চালু না বন্ধ, বাছুন");
    const set = { planPublic: req.body.on };
    const changes = diff({ planPublic: event.planPublic !== false }, set);
    if (changes.length) await Events.updateOne({ _id: event._id }, { $set: { ...set, updatedAt: new Date(), updatedBy: who(req) }, $push: { history: trace(req, "update", changes) } });
    res.send({ success: true, payload: set });
  } catch (e) {
    next(e);
  }
};

// ---------- খোলা পাতা (লগইন ছাড়া) ----------
const publicEvent = (e) => ({ _id: e._id, title: e.title, place: e.place || "", startDate: e.startDate || "", endDate: e.endDate || "" });

/** GET /funds/public-list — খোলা অনুষ্ঠান, যেগুলোতে অন্তত একটি খোলা লেখা বা কমিটির তালিকা আছে। */
const publicList = async (req, res, next) => {
  try {
    const events = (await Events.find({ visibility: "public", ...LIVE }).sort({ createdAt: -1 }).limit(200).toArray()).filter(isOpen);
    const withRows = new Set((await Plans.aggregate([
      { $match: { eventId: { $in: events.map((e) => e._id) }, shown: true, cancelled: { $ne: true } } },
      { $group: { _id: "$eventId" } },
    ]).toArray()).map((x) => String(x._id))); // distinct নয়: ডাটাবেজ সংযোগ apiStrict, তাতে distinct চলে না
    res.send({ success: true, payload: events.filter((e) => e.committee?.length || withRows.has(String(e._id))).map(publicEvent) });
  } catch (e) {
    next(e);
  }
};

/** GET /funds/:id/public — এক অনুষ্ঠানের খোলা কর্মসূচি ও কমিটি (ফোন ও টাকার হিসাব ছাড়া)। */
const publicPage = async (req, res, next) => {
  try {
    const id = oid(req.params.id);
    const event = id && (await Events.findOne({ _id: id }));
    if (!event || !isOpen(event)) throw createHttpError(404, "পাতাটি খোলা নেই");
    const rows = await openRows(event._id);
    res.send({
      success: true,
      payload: {
        event: publicEvent(event),
        items: rows.sort(order).map(pick),
        committee: (event.committee || []).map((m) => ({ name: m.name, post: m.post || "" })),
        today: today(),
      },
    });
  } catch (e) {
    next(e);
  }
};

module.exports = { listPlan, createPlan, updatePlan, setPublic, publicList, publicPage };
