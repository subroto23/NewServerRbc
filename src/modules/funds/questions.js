/**
 * প্রশ্ন ও জবাব: যিনি তহবিলের হিসাব দেখতে পারেন, তিনি নির্দিষ্ট লেনদেন, ফর্দের জিনিস, চাঁদার নাম বা হিসাবের
 * কোনো অংশ নিয়ে প্রশ্ন বা আপত্তি করেন; ম্যানেজার ও সহকারী জবাব দেন। কথা দেখেন শুধু প্রশ্নকারী ও টিম।
 *
 * প্রশ্নকারীর পরিচয় গোপন:
 * - পরিচয় শুধু `_fundQuestionAskers`-এ থাকে (_id = প্রশ্নের _id)। `fundQuestions`-এ বা কোনো উত্তরে তা কখনো যায় না;
 *   সুপার অ্যাডমিনকেও দেখানো হয় না। নামের শুরুতে "_" থাকায় Google Sheet-এর ব্যাকআপেও যায় না (backup:full-এ যায়)।
 * - এই রুটগুলো কার্যক্রমের লগে (req.noAudit) ও শিটের খাতায় (mirror.js NO_JOURNAL) লেখা হয় না।
 * - টিমের কারো জানানোর বার্তায় পরিচয় থাকে না; প্রশ্নকারীর বার্তা যায় শুধু যাচাই করা ডিভাইসে, নইলে কেউ
 *   অন্যের ইমেইলে নিজের ফোন বসিয়ে প্রশ্নকারীকে চিনে ফেলতে পারতেন।
 * - শুধু অনুমোদিত লেনদেন নিয়ে প্রশ্ন করা যায়; অপেক্ষমাণ লেনদেন টিম ছাড়া কেউ দেখে না, তাই তাতে পরিচয় আন্দাজ করা যেত।
 *
 * অনুষ্ঠান শেষ বা হিসাব বন্ধ হলেও প্রশ্ন ও জবাব চলে: এতে হিসাব বদলায় না।
 */
const createHttpError = require("http-errors");
const { ObjectId } = require("mongodb");
const { client, notification } = require("../../Dbconfig/DatabaseConfig");
const { clientUrl } = require("../../secret");
const { buildMessage, sendMessages } = require("../../lib/push");
const { helpers } = require("./controller");

const { LIVE, s, oid, needView, lineTitle } = helpers;
const db = client.db("rbcDatabase");
const Questions = db.collection("fundQuestions");
const Askers = db.collection("_fundQuestionAskers");
const Entries = db.collection("fundEntries");
const Items = db.collection("fundItems");
const Pledges = db.collection("fundPledges");
const Cada = db.collection("cadas");
const CadaPayments = db.collection("cadaPayments");

const KINDS = ["question", "claim"];
const SECTIONS = {
  all: "পুরো হিসাব", income: "আয়", expense: "ব্যয়", pledges: "চাঁদা ও প্রণামী", items: "ফর্দ ও বাজেট",
  cash: "কার হাতে কত টাকা", due: "দোকানের বাকি", advance: "অগ্রিম", plan: "আয়োজন", other: "অন্য কিছু",
};
const DAILY_LIMIT = 10;
const MAX_MESSAGES = 200;

const mailOf = (user) => String(user.email || "").toLowerCase();
const readText = (v) => {
  const text = s(v, 1500);
  if (text.length < 2) throw createHttpError(400, "কী জানতে চান বা বলতে চান, লিখুন");
  return text;
};

// ---------- কোন প্রসঙ্গে ----------
const entryFacts = (e) => ({ title: lineTitle(e, ""), entryKind: e.kind, amount: Number(e.amount) || 0, date: e.date || "" });
const paymentFacts = (p, name) => ({ title: name || p.name || "", entryKind: "income", amount: Number(p.amount) || 0, date: p.date || "" });

/** প্রশ্ন করার সময়ের তথ্য প্রশ্নের সাথেই থাকে, পরে লেখাটি বদলালেও কী নিয়ে প্রশ্ন ছিল বোঝা যায়। */
const readAbout = async (event, b) => {
  const type = b?.type;
  if (type === "section") {
    if (!Object.hasOwn(SECTIONS, String(b.id))) throw createHttpError(400, "হিসাবের কোন অংশ নিয়ে প্রশ্ন, বাছুন");
    return { type, id: b.id, title: SECTIONS[b.id] };
  }
  const id = oid(b?.id);
  if (id && type === "entry") {
    const e = await Entries.findOne({ _id: id, eventId: event._id, status: "approved", ...LIVE });
    if (e) return { type, id, ...entryFacts(e) };
    const p = event.campaignId && (await CadaPayments.findOne({ _id: id }));
    const person = p && (await Cada.findOne({ _id: p.cadaId, campaignId: event.campaignId }));
    if (person) return { type, id, linked: true, ...paymentFacts(p, person.name) };
  } else if (id && type === "item") {
    const i = await Items.findOne({ _id: id, eventId: event._id, removed: { $ne: true } });
    if (i) return { type, id, title: i.name, amount: Number(i.budget) || 0 };
  } else if (id && type === "pledge") {
    const p = await Pledges.findOne({ _id: id, eventId: event._id, ...LIVE });
    if (p) return { type, id, title: p.name, amount: Number(p.amount) || 0 };
    const c = event.campaignId && (await Cada.findOne({ _id: id, campaignId: event.campaignId }));
    if (c) return { type, id, title: c.name, amount: Number(c.fixedTk) || 0 };
  }
  throw createHttpError(404, "যা নিয়ে প্রশ্ন, সেটি হিসাবে পাওয়া যায়নি");
};

/** প্রশ্নের পর লেনদেনটি বদলালে বা সরানো হলে তা জানানো: id -> { gone } বা { amount, title, date }। */
const changesSince = async (event, rows) => {
  const abouts = rows.map((q) => q.about).filter((a) => a.type === "entry");
  const ids = (linked) => abouts.filter((a) => Boolean(a.linked) === linked).map((a) => a.id);
  const [entries, pays] = await Promise.all([
    Entries.find({ _id: { $in: ids(false) }, eventId: event._id, status: "approved", ...LIVE }).toArray(),
    CadaPayments.find({ _id: { $in: ids(true) } }).toArray(),
  ]);
  const now = new Map([...entries.map((e) => [String(e._id), entryFacts(e)]), ...pays.map((p) => [String(p._id), { amount: Number(p.amount) || 0, date: p.date || "" }])]);
  return new Map(abouts.map((a) => {
    const x = now.get(String(a.id));
    if (!x) return [String(a.id), { gone: true }];
    const diff = Object.fromEntries(["title", "amount", "date"].filter((k) => x[k] !== undefined && x[k] !== a[k]).map((k) => [k, x[k]]));
    return [String(a.id), Object.keys(diff).length ? diff : null];
  }));
};

// ---------- উত্তরে যা যায় ----------
/** ঘরগুলো বেছে বেছে নেওয়া: ভবিষ্যতে নথিতে নতুন কিছু যোগ হলেও নিজে থেকে বেরোবে না। asker = আমার প্রশ্ন হলে তার নথি। */
const view = (q, asker, now) => ({
  _id: q._id,
  kind: q.kind,
  about: { ...q.about, ...(now ? { now } : {}) },
  status: q.status,
  createdAt: q.createdAt,
  updatedAt: q.updatedAt,
  mine: Boolean(asker),
  unread: Boolean(asker && q.answeredAt && q.answeredAt > asker.seenAt),
  messages: q.messages.map((m) => (m.side === "team" ? { side: "team", text: m.text, at: m.at, by: { name: m.by.name, role: m.by.role } } : { side: "asker", text: m.text, at: m.at })),
});
const roleName = (event, mail) =>
  (event.managers || []).some((p) => p.email === mail) ? "ম্যানেজার" : (event.assistants || []).some((p) => p.email === mail) ? "সহকারী ম্যানেজার" : "সুপার অ্যাডমিন";

/** একটি প্রশ্ন, যদি আমি প্রশ্নকারী বা টিমের হই; নইলে নেই বলা হয়। */
const loadQuestion = async (req) => {
  const { event, me } = await needView(req);
  const id = oid(req.params.qid);
  const [q, asker] = id ? await Promise.all([Questions.findOne({ _id: id, eventId: event._id }), Askers.findOne({ _id: id, email: mailOf(req.user) })]) : [];
  if (!q || (!asker && !me.member)) throw createHttpError(404, "প্রশ্নটি পাওয়া যায়নি");
  return { event, me, q, asker };
};
const answer = async (res, event, id, asker, status = 200) => {
  const q = await Questions.findOne({ _id: id });
  const now = await changesSince(event, [q]);
  res.status(status).send({ success: true, payload: view(q, asker, now.get(String(q.about.id))) });
};

// ---------- ফোনে জানানো ----------
/** অ্যাপ বা ব্রাউজার বন্ধ থাকলেও ফোন নিজে দেখায়; চাপলে ঠিক প্রশ্নটি খোলে (#questions শেষে: অ্যাপের আগের সংস্করণ শুধু সেটি বোঝে)। */
const tell = (emails, event, q, title, body) => {
  const work = (async () => {
    // পুরনো কিছু অ্যাকাউন্টের ইমেইলে বড় হাতের অক্ষর আছে
    const rows = await notification.find({ email: { $in: emails }, verified: true }, { projection: { token: 1 }, collation: { locale: "en", strength: 2 } }).toArray();
    const tokens = [...new Set(rows.map((r) => r.token).filter(Boolean))];
    if (tokens.length) await sendMessages(tokens.map((token) => buildMessage({ token, title, body, tag: `question-${q._id}`, personal: true, deepLink: `${clientUrl}/fund/${event._id}?question=${q._id}#questions` })));
  })().catch((e) => console.error("question push:", e.message));
  try {
    globalThis[Symbol.for("@vercel/request-context")]?.get?.()?.waitUntil?.(work);
  } catch {
    /* লোকাল সার্ভারে দরকার নেই */
  }
};
/**
 * নতুন প্রশ্নের খবর যায় শুধু ম্যানেজারের ফোনে; সহকারীরা তহবিল খুললে দেখেন ও জবাব দিতে পারেন।
 * ম্যানেজার নিজেই প্রশ্নকারী হলে তাঁকেও পাঠানো হয়: তিনি একা না পেলে অন্য ম্যানেজাররা মিলিয়ে বুঝে ফেলতেন।
 */
const tellManagers = (event, title, q) => tell((event.managers || []).map((p) => p.email), event, q, title, `${event.title} · ${q.about.title}`);
/** পাশের কেউ পর্দা দেখলেও যেন না বোঝেন এই ফোনের মালিক কী নিয়ে প্রশ্ন করেছেন, তাই প্রসঙ্গ লেখা থাকে না। */
const tellAsker = (event, asker, q, role) => tell([asker.email], event, q, `${role} প্রশ্নের জবাব দিয়েছেন`, `${event.title} · দেখতে চাপুন`);

// ---------- রুট ----------
/** এই রুটের কিছু কার্যক্রমের লগে যায় না (কে প্রশ্ন করলেন তা লগ দেখে জানা যেত)। */
const unlogged = (req, res, next) => {
  req.noAudit = true;
  res.set("Cache-Control", "no-store");
  next();
};

/** GET /funds/:id/questions — টিম সব দেখে, অন্যরা শুধু নিজের প্রশ্ন। */
const list = async (req, res, next) => {
  try {
    const { event, me } = await needView(req);
    const mine = new Map((await Askers.find({ eventId: event._id, email: mailOf(req.user) }).toArray()).map((a) => [String(a._id), a]));
    const filter = { eventId: event._id, ...(me.member ? {} : { _id: { $in: [...mine.values()].map((a) => a._id) } }) };
    const rows = await Questions.find(filter).sort({ updatedAt: -1 }).limit(500).toArray();
    const now = await changesSince(event, rows);
    res.send({ success: true, payload: { items: rows.map((q) => view(q, mine.get(String(q._id)), now.get(String(q.about.id)))), sections: SECTIONS, team: me.member } });
  } catch (e) {
    next(e);
  }
};

/** POST /funds/:id/questions { kind: "question" | "claim", about: { type: "entry" | "item" | "pledge" | "section", id }, text } */
const create = async (req, res, next) => {
  try {
    const { event } = await needView(req);
    const b = req.body || {};
    if (!KINDS.includes(b.kind)) throw createHttpError(400, "প্রশ্ন না আপত্তি, বাছুন");
    const text = readText(b.text);
    const about = await readAbout(event, b.about);
    const email = mailOf(req.user);
    const now = new Date();
    const recent = await Askers.countDocuments({ eventId: event._id, email, at: { $gt: new Date(now - 24 * 60 * 60 * 1000) } });
    if (recent >= DAILY_LIMIT) throw createHttpError(429, "এক দিনে এর বেশি নতুন প্রশ্ন করা যায় না; আগের প্রশ্নের ভেতরে লিখতে পারেন");
    // পরিচয় আগে: মাঝপথে ত্রুটি হলে পরিচয়হীন প্রশ্ন যেন না থাকে
    const _id = new ObjectId();
    const asker = { _id, eventId: event._id, email, name: req.user.name || "", at: now, seenAt: now };
    await Askers.insertOne(asker);
    const q = { _id, eventId: event._id, kind: b.kind, about, status: "waiting", messages: [{ side: "asker", text, at: now }], answeredAt: null, createdAt: now, updatedAt: now };
    await Questions.insertOne(q);
    tellManagers(event, b.kind === "claim" ? "হিসাব নিয়ে আপত্তি এসেছে" : "হিসাব নিয়ে প্রশ্ন এসেছে", q);
    await answer(res, event, _id, asker, 201);
  } catch (e) {
    next(e);
  }
};

/** POST /funds/:id/questions/:qid/messages { text } — নিজের প্রশ্নে প্রশ্নকারী হিসেবে, অন্যের প্রশ্নে টিমের জবাব। */
const reply = async (req, res, next) => {
  try {
    const { event, q, asker } = await loadQuestion(req);
    const text = readText(req.body?.text);
    if (q.messages.length >= MAX_MESSAGES) throw createHttpError(409, "এই আলাপ অনেক লম্বা হয়েছে; নতুন প্রশ্ন করুন");
    const at = new Date();
    if (asker) {
      await Questions.updateOne({ _id: q._id }, { $push: { messages: { side: "asker", text, at } }, $set: { status: "waiting", updatedAt: at } });
      tellManagers(event, "প্রশ্নকারী আবার লিখেছেন", q);
    } else {
      const email = mailOf(req.user);
      const by = { email, name: req.user.name || "টিম", role: roleName(event, email) };
      const r = await Questions.updateOne({ _id: q._id, status: { $ne: "closed" } }, { $push: { messages: { side: "team", text, at, by } }, $set: { status: "answered", answeredAt: at, updatedAt: at } });
      if (!r.matchedCount) throw createHttpError(409, "প্রশ্নকারী উত্তর পেয়ে এটি শেষ করেছেন");
      const owner = await Askers.findOne({ _id: q._id });
      if (owner) tellAsker(event, owner, q, by.role);
    }
    await answer(res, event, q._id, asker, 201);
  } catch (e) {
    next(e);
  }
};

/** PATCH /funds/:id/questions/:qid { seen: true } বা { closed: true } — শুধু প্রশ্নকারী। ম্যানেজার নিজে আপত্তি শেষ করতে পারেন না। */
const update = async (req, res, next) => {
  try {
    const { event, q, asker } = await loadQuestion(req);
    if (!asker) throw createHttpError(403, "শুধু প্রশ্নকারী এটি শেষ করতে পারেন");
    const now = new Date();
    if (req.body?.closed === true) await Questions.updateOne({ _id: q._id }, { $set: { status: "closed", updatedAt: now } });
    await Askers.updateOne({ _id: q._id }, { $set: { seenAt: now } });
    await answer(res, event, q._id, { ...asker, seenAt: now });
  } catch (e) {
    next(e);
  }
};

/** ট্যাবের সংখ্যা: টিমের জন্য জবাবের অপেক্ষায় কত, প্রশ্নকারীর জন্য না-দেখা জবাব কত। */
const badge = async (event, user, me) => {
  const mine = await Askers.find({ eventId: event._id, email: mailOf(user) }, { projection: { seenAt: 1 } }).toArray();
  const [waiting, answered] = await Promise.all([
    me.member ? Questions.countDocuments({ eventId: event._id, status: "waiting", _id: { $nin: mine.map((a) => a._id) } }) : 0,
    mine.length ? Questions.find({ _id: { $in: mine.map((a) => a._id) }, answeredAt: { $ne: null } }, { projection: { answeredAt: 1 } }).toArray() : [],
  ]);
  const seen = new Map(mine.map((a) => [String(a._id), a.seenAt]));
  return waiting + answered.filter((q) => q.answeredAt > seen.get(String(q._id))).length;
};

module.exports = { unlogged, list, create, reply, update, badge };
