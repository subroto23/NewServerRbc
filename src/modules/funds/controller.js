/**
 * ইভেন্ট তহবিল (পূজা বা যেকোনো অনুষ্ঠানের আলাদা হিসাব)।
 *
 * - ইভেন্ট: কমিটি (শুধু দেখানোর জন্য), টিম (ম্যানেজার = অনুমোদনকারী, সহকারী = এন্ট্রি দেন), শুরুর জমা।
 * - ফর্দ/খাত (items): কী কী লাগবে, কতটুকু, আনুমানিক বাজেট। একই খাতে বারবার খরচ, বাজেটের বেশি খরচ, সবই চলে।
 * - ধার্য চাঁদা (pledges): কার কাছে কত ধরা হয়েছে; জমা হয় আয়ের এন্ট্রিতে pledgeId দিয়ে, বকেয়া নিজে থেকে হিসাব হয়।
 * - এন্ট্রি (entries):
 *     income  আয় (চাঁদা, অতিথি, প্রণামী, স্পন্সর, অন্য তহবিল থেকে, অন্যান্য)
 *     expense ব্যয় (খাত অনুযায়ী); advanceId থাকলে অগ্রিমের টাকা থেকে খরচ, তহবিল থেকে নতুন টাকা যায় না
 *     advance কাউকে খরচের জন্য অগ্রিম দেওয়া
 *     refund  অগ্রিমের অব্যবহৃত টাকা ফেরত
 *     out     তহবিল থেকে অন্যত্র পাঠানো (যেমন ক্লাবের তহবিলে), খরচ হিসেবে ধরা হয় না
 *   সহকারীর এন্ট্রি "অপেক্ষমাণ" থাকে, ম্যানেজার অনুমোদন দিলে হিসাবে আসে। ম্যানেজারের নিজের এন্ট্রি সরাসরি অনুমোদিত।
 * - সবাই (লগইন ছাড়াও, ইভেন্ট "public" হলে) শুধু অনুমোদিত হিসাব দেখেন; টিম সব দেখে।
 */
const createHttpError = require("http-errors");
const { ObjectId } = require("mongodb");
const { client } = require("../../Dbconfig/DatabaseConfig");

const db = client.db("rbcDatabase");
const Events = db.collection("fundEvents");
const Items = db.collection("fundItems");
const Pledges = db.collection("fundPledges");
const Entries = db.collection("fundEntries");
// পূজার প্রণামীর তালিকা (চাঁদা মডিউল): ইভেন্টের সাথে যুক্ত করলে ধার্য ও জমা সেখান থেকেই আসে, দুই জায়গায় লিখতে হয় না
const Cada = db.collection("cadas");
const CadaPayments = db.collection("cadaPayments");
const Campaigns = db.collection("pronamiCampaigns");
// তৈরি ফর্দ: পূজা অনুযায়ী দল ও জিনিসের তালিকা, সব তহবিলে বাছাই করে যোগ করা যায়; ওয়েবসাইট থেকেই বাড়ানো-বদলানো যায়
const Catalog = db.collection("fundCatalog");
const Accounts = db.collection("auth");
const { normalize: normUser } = require("../../lib/username");

const KINDS = ["income", "expense", "advance", "refund", "out", "handover"];
// পরিমাণের একক: ওজন গ্রামে, তরল মিলিলিটারে যোগ হয় (১ কেজি + ৫০০ গ্রাম = ১.৫ কেজি)
const UNITS = { "কেজি": ["mass", 1000], "গ্রাম": ["mass", 1], "মণ": ["mass", 40000], "লিটার": ["vol", 1000], "মিলি": ["vol", 1] };
const SOURCES = { chada: "গ্রামবাসীর চাঁদা", guest: "অতিথির অনুদান", pronami: "প্রণামী", sponsor: "স্পন্সর", transfer: "অন্য তহবিল থেকে", other: "অন্যান্য" };
const METHODS = ["cash", "bkash", "nagad", "bank", "other"];
const STATUSES = ["planning", "active", "closed"];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const bnYear = (y) => String(y ?? "").replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d]);
const escRx = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------- ছোট সহায়ক ----------
const s = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const money = (v) => {
  const n = Math.round(Number(v) * 100) / 100;
  return Number.isFinite(n) && n >= 0 && n <= 1e10 ? n : NaN;
};
const oid = (v) => (typeof v === "string" && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const email = (v) => s(v, 200).toLowerCase();
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
const who = (req) => ({ email: req.user?.email || "", name: req.user?.name || req.user?.email || "" });

/**
 * টিমের মানুষ: ইউজারনেম দিয়ে (যেমন "suman" বা "@suman")। পুরনো তথ্যের জন্য ইমেইলও চলে।
 * অ্যাকাউন্ট খুঁজে নাম ও ইমেইল বসে; না পেলে কোন ইউজারনেমটি নেই তা জানানো হয়।
 */
const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// অ্যাকাউন্ট ছাড়া পুরনো সদস্যকে ইমেইল না দেখিয়ে চেনার জন্য
const refOf = (mail) => require("crypto").createHash("sha256").update(String(mail || "")).digest("hex").slice(0, 16);
const people = async (list, max = 30, existing = []) => {
  const raw = (Array.isArray(list) ? list : []).slice(0, max).map((p) => {
    if (p?.ref) {
      const old = existing.find((x) => refOf(x.email) === p.ref);
      return old ? { email: old.email, name: old.name || "" } : null;
    }
    if (typeof p === "string") return EMAIL_RX.test(p.trim()) ? { email: email(p) } : { username: normUser(p) };
    if (p?.username) return { username: normUser(p.username) };
    return { email: email(p?.email), name: s(p?.name, 120) };
  }).filter((p) => p && (p.username || p.email));
  const names = raw.filter((p) => p.username).map((p) => p.username);
  const mails = raw.filter((p) => !p.username && p.email).map((p) => p.email);
  const found = names.length || mails.length
    ? await Accounts.find({ $or: [{ username: { $in: names } }, { email: { $in: mails } }] }, { projection: { email: 1, name: 1, username: 1 } }).toArray()
    : [];
  const missing = names.filter((u) => !found.some((a) => a.username === u));
  if (missing.length) throw createHttpError(400, `${missing.map((u) => `@${u}`).join(", ")} নামে কোনো অ্যাকাউন্ট নেই`);
  return raw
    .map((p) => {
      const a = found.find((x) => (p.username ? x.username === p.username : x.email === p.email));
      if (a) return { email: a.email, name: s(a.name, 120), username: a.username || "" };
      return EMAIL_RX.test(p.email || "") ? { email: p.email, name: p.name || "", username: "" } : null;
    })
    .filter(Boolean)
    .filter((p, i, a) => a.findIndex((x) => x.email === p.email) === i);
};

const committee = (list) =>
  (Array.isArray(list) ? list : [])
    .slice(0, 60)
    .map((m) => ({ name: s(m?.name, 120), post: s(m?.post, 80), phone: s(m?.phone, 30) }))
    .filter((m) => m.name);

/** এই ব্যবহারকারী ইভেন্টে কী করতে পারেন। সাইটের অ্যাডমিন সব ইভেন্টের ম্যানেজার। */
const roleIn = (event, user) => {
  if (!user) return { member: false, manager: false, assistant: false };
  const e = (user.email || "").toLowerCase();
  const manager = user.role === "admin" || (event.managers || []).some((p) => p.email === e);
  const assistant = !manager && (event.assistants || []).some((p) => p.email === e);
  return { member: manager || assistant, manager, assistant };
};

const canView = (event, user) => event.visibility === "public" || (user && (event.visibility === "members" || roleIn(event, user).member));

const loadEvent = async (req) => {
  const id = oid(req.params.id);
  if (!id) throw createHttpError(400, "অবৈধ আইডি");
  const event = await Events.findOne({ _id: id });
  if (!event) throw createHttpError(404, "ইভেন্টটি পাওয়া যায়নি");
  return event;
};
const needView = async (req) => {
  const event = await loadEvent(req);
  if (!canView(event, req.user)) throw createHttpError(req.user ? 403 : 401, "এই হিসাব দেখার অনুমতি নেই");
  return { event, me: roleIn(event, req.user) };
};
const needMember = async (req) => {
  if (!req.user) throw createHttpError(401, "লগইন করা প্রয়োজন");
  const event = await loadEvent(req);
  const me = roleIn(event, req.user);
  if (!me.member) throw createHttpError(403, "আপনি এই ইভেন্টের টিমে নেই");
  if (event.status === "closed" && !me.manager) throw createHttpError(409, "হিসাব বন্ধ করা হয়েছে");
  return { event, me };
};
const needManager = async (req) => {
  const r = await needMember(req);
  if (!r.me.manager) throw createHttpError(403, "শুধু ম্যানেজার এটি করতে পারেন");
  return r;
};

// ---------- ইতিহাস (কিছুই মোছা যায় না; প্রতিটি বদল আগে-পরে সহ জমা থাকে) ----------
const LABELS = {
  title: "নাম", description: "বিবরণ", place: "স্থান", startDate: "শুরুর তারিখ", endDate: "শেষের তারিখ", status: "অবস্থা", visibility: "কারা দেখবেন",
  openingBalance: "শুরুর জমা", managers: "ম্যানেজার", assistants: "সহকারী", committee: "কমিটি",
  kind: "ধরন", amount: "পরিমাণ", date: "তারিখ", party: "নাম/পক্ষ", note: "নোট", method: "মাধ্যম", receipt: "রশিদ", source: "আয়ের উৎস",
  sourceLabel: "উৎসের নাম", holder: "টাকা কার হাতে", toHolder: "যাঁর হাতে দেওয়া হলো", qtyNum: "পরিমাণ", qtyUnit: "একক", openingHolder: "শুরুর টাকা কার কাছে", campaignId: "প্রণামীর তালিকা", itemId: "খাত", category: "খাত", pledgeId: "ধার্য চাঁদা", advanceId: "অগ্রিম", qty: "পরিমাণ (জিনিস)",
  name: "নাম", group: "দল", unit: "একক", unitPrice: "একক দাম", budget: "বাজেট", done: "সম্পন্ন", phone: "ফোন", rejectReason: "বাতিলের কারণ",
};
const show = (v) => {
  if (v === null || v === undefined || v === "") return "";
  if (v instanceof ObjectId) return String(v);
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" ? (x.username ? `${x.name || ""} @${x.username}`.trim() : x.name || (x.email ? x.email.split("@")[0] : "") || JSON.stringify(x)) : x)).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return v;
};
/** আগে ও পরের মধ্যে যা বদলেছে: [{ field, label, from, to }] */
const diff = (before, after) =>
  Object.keys(after)
    .filter((k) => LABELS[k] && k !== "itemId" && k !== "pledgeId" && k !== "advanceId")
    .map((k) => ({ field: k, label: LABELS[k], from: show(before?.[k]), to: show(after[k]) }))
    .filter((c) => String(c.from) !== String(c.to));
const trace = (req, action, changes = [], note = "") => ({ at: new Date(), by: who(req), action, changes, note });
/** বাইরের দর্শকের জন্য ইতিহাসে ইমেইল লুকানো, শুধু নাম। */
const safeHistory = (h, me) => (Array.isArray(h) ? h : []).map((x) => (me.member ? x : { ...x, by: { name: x.by?.name || "" } }));

// ---------- হিসাব ----------
/** অনুমোদিত এন্ট্রি থেকে পুরো ইভেন্টের হিসাব। */
const computeTotals = (event, entries, items, pledges) => {
  const t = { opening: Number(event.openingBalance) || 0, income: 0, expense: 0, advanceGiven: 0, refund: 0, out: 0, cashOut: 0 };
  const bySource = {};
  const byItem = {};
  const byPledge = {};
  const adv = {};
  const daily = {};
  // কার হাতে কত টাকা: আয় ও ফেরত হাতে আসে; খরচ, অগ্রিম ও অন্যত্র পাঠানো হাত থেকে যায়; হস্তান্তরে এক হাত থেকে আরেক হাতে
  const NOBODY = "নির্দিষ্ট নয়";
  const hands = {};
  const hand = (name) => (hands[name || NOBODY] ||= { name: name || NOBODY, in: 0, out: 0, received: 0, spent: 0, given: 0, taken: 0 });
  if (Number(event.openingBalance)) hand(s(event.openingHolder, 120)).in += Number(event.openingBalance);
  for (const e of entries) {
    const a = Number(e.amount) || 0;
    if (e.kind === "handover") {
      hand(e.holder).out += a;
      hand(e.holder).given += a;
      hand(e.toHolder).in += a;
      hand(e.toHolder).taken += a;
      continue;
    }
    if (e.kind === "income" || e.kind === "refund") {
      hand(e.holder).in += a;
      hand(e.holder).received += a;
    } else if (!(e.kind === "expense" && e.advanceId)) {
      hand(e.holder).out += a;
      hand(e.holder).spent += a;
    }
    const d = (daily[e.date] ||= { date: e.date, income: 0, expense: 0 });
    if (e.kind === "income") {
      t.income += a;
      d.income += a;
      const key = e.source || "other";
      bySource[key] = (bySource[key] || 0) + a;
      if (e.pledgeId) byPledge[e.pledgeId] = (byPledge[e.pledgeId] || 0) + a;
    } else if (e.kind === "expense") {
      t.expense += a;
      d.expense += a;
      const key = e.itemId ? String(e.itemId) : "none";
      const bi = (byItem[key] ||= { spent: 0, count: 0, qty: {} });
      bi.spent += a;
      bi.count += 1;
      if (e.qtyNum) {
        const [fam, mul] = UNITS[e.qtyUnit] || [e.qtyUnit || "একক", 1];
        bi.qty[fam] = (bi.qty[fam] || 0) + e.qtyNum * mul;
      }
      if (e.advanceId) (adv[e.advanceId] ||= { spent: 0, refund: 0 }).spent += a;
      else t.cashOut += a;
    } else if (e.kind === "advance") {
      t.advanceGiven += a;
      t.cashOut += a;
    } else if (e.kind === "refund") {
      t.refund += a;
      if (e.advanceId) (adv[e.advanceId] ||= { spent: 0, refund: 0 }).refund += a;
    } else if (e.kind === "out") {
      t.out += a;
      t.cashOut += a;
    }
  }
  // হাতে থাকা নগদ = শুরুর জমা + আয় + ফেরত − (সরাসরি খরচ + অগ্রিম + অন্যত্র পাঠানো)
  t.cash = t.opening + t.income + t.refund - t.cashOut;

  const advances = entries
    .filter((e) => e.kind === "advance")
    .map((e) => {
      const u = adv[String(e._id)] || { spent: 0, refund: 0 };
      const left = (Number(e.amount) || 0) - u.spent - u.refund;
      return { _id: e._id, party: e.party, date: e.date, amount: e.amount, itemId: e.itemId || null, spent: u.spent, refund: u.refund, left };
    });
  // অগ্রিম নেওয়া মানুষের হাতে এখনো যা আছে (ঋণাত্মক হলে নিজের পকেট থেকে বেশি খরচ করেছেন: তাঁকে তহবিল দেবে)
  t.advanceOpen = advances.reduce((x, a) => x + Math.max(0, a.left), 0);
  t.advanceOwed = advances.reduce((x, a) => x + Math.max(0, -a.left), 0);

  const itemRows = items.map((i) => {
    const u = byItem[String(i._id)] || { spent: 0, count: 0, qty: {} };
    const budget = Number(i.budget) || 0;
    return { ...i, spent: u.spent, payments: u.count, bought: u.qty, left: budget - u.spent, over: budget > 0 && u.spent > budget };
  });
  t.budget = itemRows.reduce((x, i) => x + (Number(i.budget) || 0), 0);
  t.unbudgeted = byItem.none?.spent || 0;

  const pledgeRows = pledges.map((p) => {
    const paid = byPledge[String(p._id)] || 0;
    return { ...p, paid, due: Math.max(0, (Number(p.amount) || 0) - paid), extra: Math.max(0, paid - (Number(p.amount) || 0)) };
  });
  t.pledged = pledgeRows.reduce((x, p) => x + (Number(p.amount) || 0), 0);
  t.pledgePaid = pledgeRows.reduce((x, p) => x + Math.min(p.paid, Number(p.amount) || 0), 0);
  t.pledgeDue = pledgeRows.reduce((x, p) => x + p.due, 0);

  return {
    totals: t,
    bySource: Object.entries(bySource).map(([key, amount]) => ({ key, label: SOURCES[key] || key, amount })).sort((a, b) => b.amount - a.amount),
    items: itemRows,
    pledges: pledgeRows,
    advances,
    holders: Object.values(hands).map((h) => ({ ...h, balance: h.in - h.out })).filter((h) => h.in || h.out).sort((a, b) => b.balance - a.balance),
    daily: Object.values(daily).sort((a, b) => a.date.localeCompare(b.date)),
  };
};

const teamView = (p, me) => ({
  name: p.name || (p.username ? `@${p.username}` : p.email ? p.email.split("@")[0] : ""),
  ...(me.member ? { username: p.username || "", ...(p.username ? {} : { noAccount: true, ref: refOf(p.email) }) } : {}),
});
/** টিমের নাম/ইউজারনেম অ্যাকাউন্ট থেকে নতুন করে (কেউ নিজের ইউজারনেম বা নাম বদলালে এখানেও বদলায়)। */
const freshTeam = async (event) => {
  const all = [...(event.managers || []), ...(event.assistants || [])];
  if (!all.length) return event;
  const accts = await Accounts.find({ email: { $in: all.map((p) => p.email) } }, { projection: { email: 1, name: 1, username: 1 } }).toArray();
  const fix = (p) => {
    const a = accts.find((x) => x.email === p.email);
    return a ? { ...p, name: a.name || p.name, username: a.username || "" } : { ...p, username: "" };
  };
  return { ...event, managers: (event.managers || []).map(fix), assistants: (event.assistants || []).map(fix) };
};

const publicEvent = (event, me) => ({
  _id: event._id,
  title: event.title,
  description: event.description,
  place: event.place,
  startDate: event.startDate,
  endDate: event.endDate,
  status: event.status,
  visibility: event.visibility,
  openingBalance: event.openingBalance,
  openingHolder: event.openingHolder || "",
  campaignId: event.campaignId || null,
  campaign: event.campaign || null,
  committee: event.committee || [],
  // ইমেইল কাউকে দেখানো হয় না; টিমের সদস্যরা ইউজারনেম দেখেন
  managers: (event.managers || []).map((p) => teamView(p, me)),
  assistants: (event.assistants || []).map((p) => teamView(p, me)),
  updatedAt: event.updatedAt,
  history: safeHistory(event.history, me),
});

// ---------- ইভেন্ট ----------
const readEventBody = async (b, partial, event = {}) => {
  const out = {};
  if (!partial || b.title !== undefined) {
    out.title = s(b.title, 160);
    if (!out.title) throw createHttpError(400, "ইভেন্টের নাম দিন");
  }
  if (b.description !== undefined) out.description = s(b.description, 2000);
  if (b.place !== undefined) out.place = s(b.place, 200);
  for (const k of ["startDate", "endDate"]) if (b[k] !== undefined) out[k] = ISO.test(b[k]) ? b[k] : "";
  if (b.status !== undefined) out.status = STATUSES.includes(b.status) ? b.status : "active";
  if (b.visibility !== undefined) out.visibility = ["public", "members", "team"].includes(b.visibility) ? b.visibility : "public";
  if (b.openingBalance !== undefined) {
    out.openingBalance = money(b.openingBalance || 0);
    if (Number.isNaN(out.openingBalance)) throw createHttpError(400, "শুরুর জমা সঠিক নয়");
  }
  if (b.openingHolder !== undefined) out.openingHolder = s(b.openingHolder, 120);
  if (b.campaignId !== undefined) out.campaignId = b.campaignId ? oid(String(b.campaignId)) : null;
  const known = [...(event.managers || []), ...(event.assistants || [])];
  if (b.managers !== undefined) out.managers = await people(b.managers, 30, known);
  if (b.assistants !== undefined) out.assistants = await people(b.assistants, 60, known);
  if (b.committee !== undefined) out.committee = committee(b.committee);
  return out;
};

const createEvent = async (req, res, next) => {
  try {
    const body = await readEventBody(req.body || {}, false);
    await checkCampaign(body);
    const doc = {
      description: "", place: "", startDate: "", endDate: "", status: "active", visibility: "public", openingBalance: 0,
      managers: [], assistants: [], committee: [],
      ...body,
      createdBy: who(req), createdAt: new Date(), updatedAt: new Date(),
    };
    doc.history = [trace(req, "create")];
    if (!doc.managers.length) {
      const a = await Accounts.findOne({ email: req.user.email.toLowerCase() }, { projection: { username: 1 } });
      doc.managers = [{ email: req.user.email.toLowerCase(), name: req.user.name || "", username: a?.username || "" }];
    }
    doc.assistants = doc.assistants.filter((a) => !doc.managers.some((m) => m.email === a.email));
    const r = await Events.insertOne(doc);
    res.status(201).send({ success: true, payload: { _id: r.insertedId, ...doc } });
  } catch (e) {
    next(e);
  }
};

const checkCampaign = async (body) => {
  if (!body.campaignId) return;
  const c = await Campaigns.findOne({ _id: body.campaignId }, { projection: { _id: 1 } });
  if (!c) throw createHttpError(400, "প্রণামীর তালিকাটি পাওয়া যায়নি");
};

const updateEvent = async (req, res, next) => {
  try {
    const { event } = await needManager(req);
    const body = await readEventBody(req.body || {}, true, event);
    if (req.body?.campaignId !== undefined && !body.campaignId && req.body.campaignId) throw createHttpError(400, "ভুল প্রণামী তালিকা");
    await checkCampaign(body);
    if (body.managers && !body.managers.length) throw createHttpError(400, "অন্তত একজন ম্যানেজার রাখুন");
    const managers = body.managers || event.managers || [];
    if (body.assistants || body.managers) body.assistants = (body.assistants || event.assistants || []).filter((a) => !managers.some((m) => m.email === a.email));
    req.audit = { before: event, note: "ইভেন্ট তহবিলের তথ্য বদল" };
    const changes = diff(event, body);
    if (!changes.length) return res.send({ success: true, payload: event });
    // ইতিহাসে প্রণামী তালিকার আইডির বদলে নাম
    for (const ch of changes.filter((x) => x.field === "campaignId")) {
      const name = async (v) => {
        const c = v && ObjectId.isValid(String(v)) ? await Campaigns.findOne({ _id: new ObjectId(String(v)) }, { projection: { name: 1, year: 1 } }) : null;
        return c ? `${c.name} ${bnYear(c.year)}` : v ? String(v) : "";
      };
      ch.from = await name(ch.from);
      ch.to = await name(ch.to);
    }
    await Events.updateOne({ _id: event._id }, { $set: { ...body, updatedAt: new Date(), updatedBy: who(req) }, $push: { history: trace(req, "update", changes) } });
    res.send({ success: true, payload: { ...event, ...body } });
  } catch (e) {
    next(e);
  }
};

/** GET /funds — দেখার অনুমতি আছে এমন সব ইভেন্ট, নতুন আগে, ছোট সারাংশসহ। */
const listEvents = async (req, res, next) => {
  try {
    const all = await Events.find({}, { projection: { committee: 0 } }).sort({ createdAt: -1 }).limit(200).toArray();
    const visible = all.filter((e) => canView(e, req.user));
    const ids = visible.map((e) => e._id);
    const sums = ids.length
      ? await Entries.aggregate([
          { $match: { eventId: { $in: ids }, status: "approved" } },
          { $group: { _id: { e: "$eventId", k: "$kind", adv: { $cond: [{ $ifNull: ["$advanceId", false] }, true, false] } }, sum: { $sum: "$amount" } } },
        ]).toArray()
      : [];
    const pend = ids.length ? await Entries.aggregate([{ $match: { eventId: { $in: ids }, status: "pending" } }, { $group: { _id: "$eventId", n: { $sum: 1 } } }]).toArray() : [];
    const payload = visible.map((e) => {
      const me = roleIn(e, req.user);
      const mine = sums.filter((x) => String(x._id.e) === String(e._id));
      const get = (k, adv) => mine.filter((x) => x._id.k === k && (adv === undefined || x._id.adv === adv)).reduce((a, x) => a + x.sum, 0);
      const income = get("income");
      const expense = get("expense");
      const cash = (Number(e.openingBalance) || 0) + income + get("refund") - get("expense", false) - get("advance") - get("out");
      return {
        ...publicEvent(e, me),
        me,
        totals: { income, expense, cash },
        pending: me.member ? pend.find((p) => String(p._id) === String(e._id))?.n || 0 : undefined,
      };
    });
    res.send({ success: true, payload });
  } catch (e) {
    next(e);
  }
};

/**
 * যুক্ত প্রণামীর তালিকা থেকে ধার্য (pledge) ও জমা (আয়ের এন্ট্রি) — শুধু পড়া হয়, এখানে বদলানো যায় না।
 * জমার এন্ট্রিতে টাকা যিনি তুলেছেন তাঁর হাতে ধরা হয়।
 */
const linkedPronami = async (event) => {
  if (!event.campaignId) return { pledges: [], entries: [], campaign: null };
  const [campaign, people] = await Promise.all([
    Campaigns.findOne({ _id: event.campaignId }, { projection: { name: 1, year: 1, status: 1 } }),
    Cada.find({ campaignId: event.campaignId }, { projection: { name: 1, fixedTk: 1, paidTk: 1 } }).sort({ name: 1 }).toArray(),
  ]);
  const byId = Object.fromEntries(people.map((p) => [String(p._id), p]));
  const pays = people.length ? await CadaPayments.find({ cadaId: { $in: people.map((p) => p._id) } }).toArray() : [];
  const pledges = people.map((p) => ({ _id: p._id, name: p.name, amount: Number(p.fixedTk) || 0, group: "", linked: true }));
  const entries = pays
    .filter((x) => Number(x.amount) > 0)
    .map((x) => ({
      _id: x._id,
      eventId: event._id,
      kind: "income",
      amount: Number(x.amount),
      date: ISO.test(x.date) ? x.date : new Date(x.createdAt || Date.now()).toISOString().slice(0, 10),
      party: byId[String(x.cadaId)]?.name || x.name || "",
      note: x.note || "",
      method: "cash",
      source: "chada",
      sourceLabel: "প্রণামীর তালিকা",
      pledgeId: x.cadaId,
      holder: x.createdBy?.name || x.createdBy?.email || "",
      status: "approved",
      linked: true,
      createdBy: { name: x.createdBy?.name || "" },
      createdAt: x.createdAt ? new Date(x.createdAt) : new Date(0),
      history: [],
    }));
  return { pledges, entries, campaign: campaign && { _id: campaign._id, title: `${campaign.name} ${bnYear(campaign.year)}`, status: campaign.status } };
};

/** GET /funds/campaigns — ইভেন্টের সাথে যুক্ত করার জন্য প্রণামীর তালিকাগুলোর নাম। */
const campaignOptions = async (req, res, next) => {
  try {
    const list = await Campaigns.find({}, { projection: { name: 1, year: 1, status: 1 } }).sort({ year: -1, createdAt: -1 }).limit(100).toArray();
    res.send({ success: true, payload: list.map((c) => ({ _id: c._id, title: `${c.name} ${bnYear(c.year)}`, status: c.status })) });
  } catch (e) {
    next(e);
  }
};

/** GET /funds/:id — ড্যাশবোর্ডের সব তথ্য একবারে (লাইভ দেখার জন্য বারবার ডাকা হয়)। */
const overview = async (req, res, next) => {
  try {
    const { event: raw, me } = await needView(req);
    const event = await freshTeam(raw);
    const [entries, items, pledges] = await Promise.all([
      Entries.find({ eventId: event._id, status: "approved" }).toArray(),
      Items.find({ eventId: event._id, removed: { $ne: true } }).sort({ order: 1, createdAt: 1 }).toArray(),
      Pledges.find({ eventId: event._id }).sort({ name: 1 }).toArray(),
    ]);
    const linked = await linkedPronami(event);
    entries.push(...linked.entries);
    event.campaign = linked.campaign;
    const calc = computeTotals(event, entries, items, pledges.concat(linked.pledges));
    const pending = me.member ? await Entries.countDocuments({ eventId: event._id, status: "pending" }) : 0;
    const recent = entries
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
      .slice(0, 30)
      .map(({ history, createdBy, approvedBy, updatedBy, ...x }) => ({ ...x, createdBy: { name: createdBy?.name || "" }, edited: (history || []).some((h) => h.action === "update") }));
    const strip = ({ createdBy, updatedBy, history, ...x }) => ({ ...x, history: safeHistory(history, me), ...(me.member ? { createdBy, updatedBy } : {}) });
    calc.items = calc.items.map(strip);
    // বাইরের মানুষের জন্য ফোন নম্বর লুকানো
    calc.pledges = calc.pledges.map(({ phone, ...p }) => ({ ...strip(p), ...(me.member ? { phone } : {}) }));
    res.send({ success: true, payload: { event: publicEvent(event, me), me, ...calc, pending, recent, sources: SOURCES, at: new Date() } });
  } catch (e) {
    next(e);
  }
};

// ---------- এন্ট্রি ----------
const readEntry = async (event, b, me = { manager: true }, req = null) => {
  const kind = KINDS.includes(b.kind) ? b.kind : null;
  if (!kind) throw createHttpError(400, "এন্ট্রির ধরন বাছুন");
  const amount = money(b.amount);
  if (!(amount > 0)) throw createHttpError(400, "টাকার পরিমাণ সঠিক নয়");
  const e = {
    kind,
    amount,
    date: ISO.test(b.date) ? b.date : today(),
    party: s(b.party, 160),
    note: s(b.note, 1000),
    method: METHODS.includes(b.method) ? b.method : "cash",
    receipt: /^https:\/\//.test(b.receipt || "") ? s(b.receipt, 500) : "",
    source: null,
    sourceLabel: "",
    itemId: null,
    category: "",
    pledgeId: null,
    advanceId: null,
    qty: s(b.qty, 40),
    qtyNum: null,
    qtyUnit: "",
    holder: s(b.holder, 120),
    toHolder: "",
  };
  if (b.qtyNum !== undefined && b.qtyNum !== "" && b.qtyNum !== null) {
    const q = money(b.qtyNum);
    if (Number.isNaN(q)) throw createHttpError(400, "পরিমাণ সঠিক নয়");
    e.qtyNum = q;
    e.qtyUnit = s(b.qtyUnit, 20);
  }
  if (kind === "handover") {
    e.toHolder = s(b.toHolder, 120);
    if (!e.holder || !e.toHolder) throw createHttpError(400, "কার কাছ থেকে কার কাছে টাকা গেল, দুটো নামই দিন");
    if (e.holder === e.toHolder) throw createHttpError(400, "একই মানুষের কাছে হস্তান্তর হয় না");
  }
  if (kind === "income") {
    e.source = SOURCES[b.source] ? b.source : "other";
    e.sourceLabel = s(b.sourceLabel, 80);
    if (b.pledgeId) {
      e.pledgeId = oid(b.pledgeId);
      const p = e.pledgeId && (await Pledges.findOne({ _id: e.pledgeId, eventId: event._id }));
      if (!p) {
        const linked = event.campaignId && (await Cada.findOne({ _id: e.pledgeId, campaignId: event.campaignId }));
        if (linked) throw createHttpError(400, "এই নামের চাঁদা প্রণামীর তালিকায় জমা করুন; এখানে নিজে থেকে চলে আসবে");
        throw createHttpError(400, "ধার্য চাঁদার তালিকায় নামটি পাওয়া যায়নি");
      }
      e.source = "chada";
      if (!e.party) e.party = p.name;
    }
  }
  if (kind === "expense" || kind === "advance") {
    if (b.itemId) {
      e.itemId = oid(b.itemId);
      const it = e.itemId && (await Items.findOne({ _id: e.itemId, eventId: event._id, removed: { $ne: true } }));
      if (!it) throw createHttpError(400, "খাতটি পাওয়া যায়নি");
      e.category = it.name;
    } else {
      e.category = s(b.category, 120);
      // ফর্দে একই নামের খাত থাকলে নিজে থেকে সেই খাতে যুক্ত হয়
      if (e.category) {
        const it = await Items.findOne({ eventId: event._id, removed: { $ne: true }, name: new RegExp(`^${escRx(e.category)}$`, "i") });
        if (it) Object.assign(e, { itemId: it._id, category: it.name });
      }
    }
  }
  // কে খরচ করলেন / কার হাতে টাকা: লগইন করা মানুষের নাম নিজে থেকে বসে; শুধু ম্যানেজার অন্যের নাম লিখতে পারেন
  if (!me.manager && req) e.holder = who(req).name;
  if (!e.holder && req) e.holder = who(req).name;
  if ((kind === "expense" || kind === "refund") && b.advanceId) {
    e.advanceId = oid(b.advanceId);
    const a = e.advanceId && (await Entries.findOne({ _id: e.advanceId, eventId: event._id, kind: "advance", status: { $ne: "rejected" } }));
    if (!a) throw createHttpError(400, "অগ্রিমটি পাওয়া যায়নি");
    if (kind === "refund" && !e.party) e.party = a.party;
  }
  if (kind === "refund" && !e.advanceId) throw createHttpError(400, "কোন অগ্রিমের ফেরত, তা বাছুন");
  if ((kind === "advance" || kind === "out") && !e.party) throw createHttpError(400, kind === "advance" ? "কাকে অগ্রিম দেওয়া হলো, নাম লিখুন" : "কোথায় পাঠানো হলো, লিখুন");
  return e;
};

const listEntries = async (req, res, next) => {
  try {
    const { event, me } = await needView(req);
    const f = { eventId: event._id };
    const st = s(req.query.status, 20);
    if (!me.member) f.status = "approved";
    else if (["pending", "approved", "rejected"].includes(st)) f.status = st;
    if (KINDS.includes(req.query.kind)) f.kind = req.query.kind;
    if (oid(req.query.id)) f._id = oid(req.query.id);
    if (oid(req.query.itemId)) f.itemId = oid(req.query.itemId);
    if (oid(req.query.pledgeId)) f.pledgeId = oid(req.query.pledgeId);
    if (oid(req.query.advanceId)) f.$or = [{ advanceId: oid(req.query.advanceId) }, { _id: oid(req.query.advanceId) }];
    const hq = s(req.query.holder, 120);
    if (hq) (f.$and ||= []).push({ $or: [{ holder: hq }, { toHolder: hq }] });
    if (req.query.mine === "1" && req.user) f["createdBy.email"] = req.user.email.toLowerCase();
    const q = s(req.query.q, 80);
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      (f.$and ||= []).push({ $or: [{ party: rx }, { note: rx }, { category: rx }, { sourceLabel: rx }, { holder: rx }, { toHolder: rx }] });
    }
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    // যুক্ত প্রণামীর জমাও লেনদেনের তালিকায় দেখানো হয় (শুধু অনুমোদিত আয়ের মতো)
    const mergeLinked = event.campaignId && !f._id && !f.itemId && !f.advanceId && req.query.mine !== "1" && (!f.status || f.status === "approved") && (!f.kind || f.kind === "income");
    let items;
    let total;
    if (mergeLinked) {
      const rx = q ? new RegExp(escRx(q), "i") : null;
      const extra = (await linkedPronami(event)).entries.filter(
        (x) => (!f.pledgeId || String(x.pledgeId) === String(f.pledgeId)) && (!hq || x.holder === hq) && (!rx || rx.test(x.party) || rx.test(x.holder) || rx.test(x.note)),
      );
      const own = await Entries.find(f).sort({ date: -1, createdAt: -1 }).limit(5000).toArray();
      const all = own.concat(extra).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
      total = all.length;
      items = all.slice((page - 1) * limit, page * limit);
    } else {
      [items, total] = await Promise.all([Entries.find(f).sort({ date: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(), Entries.countDocuments(f)]);
    }
    const out = items.map((x) => {
      const h = safeHistory(x.history, me);
      if (me.member) return { ...x, history: h };
      const { createdBy, approvedBy, updatedBy, ...rest } = x;
      return { ...rest, createdBy: { name: createdBy?.name || "" }, approvedBy: approvedBy ? { name: approvedBy.name || "" } : undefined, history: h };
    });
    res.send({ success: true, payload: { items: out, total, page, pages: Math.max(1, Math.ceil(total / limit)) } });
  } catch (e) {
    next(e);
  }
};

const createEntry = async (req, res, next) => {
  try {
    const { event, me } = await needMember(req);
    const e = await readEntry(event, req.body || {}, me, req);
    const now = new Date();
    const doc = {
      eventId: event._id,
      ...e,
      status: me.manager ? "approved" : "pending",
      createdBy: who(req),
      createdAt: now,
      updatedAt: now,
      ...(me.manager ? { approvedBy: who(req), approvedAt: now } : {}),
      history: [trace(req, me.manager ? "create-approved" : "create")],
    };
    const r = await Entries.insertOne(doc);
    res.status(201).send({ success: true, payload: { _id: r.insertedId, ...doc } });
  } catch (e) {
    next(e);
  }
};

const loadEntry = async (req, event) => {
  const id = oid(req.params.eid);
  if (!id) throw createHttpError(400, "অবৈধ আইডি");
  const entry = await Entries.findOne({ _id: id, eventId: event._id });
  if (!entry) throw createHttpError(404, "এন্ট্রিটি পাওয়া যায়নি");
  return entry;
};
const mayChange = (me, entry, req) => me.manager || (entry.status !== "approved" && entry.createdBy?.email === req.user.email.toLowerCase());

const updateEntry = async (req, res, next) => {
  try {
    const { event, me } = await needMember(req);
    const entry = await loadEntry(req, event);
    if (!mayChange(me, entry, req)) throw createHttpError(403, "অনুমোদিত এন্ট্রি শুধু ম্যানেজার বদলাতে পারেন");
    if (entry.status === "rejected" && !me.manager) throw createHttpError(409, "বাতিল এন্ট্রি বদলানো যায় না, নতুন এন্ট্রি দিন");
    const e = await readEntry(event, { ...entry, itemId: entry.itemId && String(entry.itemId), pledgeId: entry.pledgeId && String(entry.pledgeId), advanceId: entry.advanceId && String(entry.advanceId), ...req.body }, me, req);
    // সহকারী নিজের এন্ট্রি বদলালেও "কার হাতে" আগের মতোই থাকে
    if (!me.manager) e.holder = entry.holder || e.holder;
    // সহকারী বদলালে আবার অনুমোদনের জন্য যায়
    const changes = diff(entry, e);
    if (!changes.length) return res.send({ success: true, payload: entry });
    const set = { ...e, updatedAt: new Date(), updatedBy: who(req) };
    // সহকারী বদলালে আবার অনুমোদনের জন্য যায়
    if (!me.manager && entry.status !== "pending") Object.assign(set, { status: "pending", rejectReason: "" });
    req.audit = { before: entry, note: "ইভেন্ট তহবিলের এন্ট্রি বদল" };
    await Entries.updateOne({ _id: entry._id }, { $set: set, $push: { history: trace(req, "update", changes) } });
    res.send({ success: true, payload: { ...entry, ...set } });
  } catch (e) {
    next(e);
  }
};

/** POST /funds/:id/review { ids: [], action: "approve" | "reject", reason } — এক বা অনেকগুলো একসাথে। */
const review = async (req, res, next) => {
  try {
    const { event } = await needManager(req);
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).slice(0, 500).map(oid).filter(Boolean);
    if (!ids.length) throw createHttpError(400, "কোনো এন্ট্রি বাছাই করা হয়নি");
    const approve = req.body?.action !== "reject";
    const set = approve
      ? { status: "approved", approvedBy: who(req), approvedAt: new Date(), rejectReason: "" }
      : { status: "rejected", approvedBy: who(req), approvedAt: new Date(), rejectReason: s(req.body?.reason, 300) };
    if (!approve && !set.rejectReason) throw createHttpError(400, "বাতিলের কারণ লিখুন");
    const targets = await Entries.find({ eventId: event._id, _id: { $in: ids }, status: { $ne: set.status } }, { projection: { status: 1 } }).toArray();
    if (targets.length) {
      await Entries.bulkWrite(
        targets.map((t) => ({
          updateOne: {
            filter: { _id: t._id, status: t.status },
            update: { $set: set, $push: { history: trace(req, approve ? "approve" : "reject", [{ field: "status", label: "অবস্থা", from: t.status, to: set.status }], set.rejectReason) } },
          },
        })),
      );
    }
    const r = { modifiedCount: targets.length };
    res.send({ success: true, payload: { changed: r.modifiedCount } });
  } catch (e) {
    next(e);
  }
};

// ---------- ফর্দ / খাত ----------
const GENERAL = "সাধারণ";
const sameName = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
const readItem = (b) => {
  const name = s(b.name, 120);
  if (!name) throw createHttpError(400, "খাতের নাম দিন");
  const qty = b.qty === "" || b.qty === undefined || b.qty === null ? null : money(b.qty);
  const unitPrice = b.unitPrice === "" || b.unitPrice === undefined || b.unitPrice === null ? null : money(b.unitPrice);
  let budget = b.budget === "" || b.budget === undefined || b.budget === null ? null : money(b.budget);
  if ([qty, unitPrice, budget].some((v) => Number.isNaN(v))) throw createHttpError(400, "সংখ্যা সঠিক নয়");
  if (budget === null && qty !== null && unitPrice !== null) budget = Math.round(qty * unitPrice * 100) / 100;
  return {
    name,
    group: s(b.group, 80) || GENERAL,
    qty,
    unit: s(b.unit, 30),
    unitPrice,
    budget: budget || 0,
    note: s(b.note, 500),
    done: Boolean(b.done),
    order: Number.isFinite(Number(b.order)) ? Number(b.order) : 0,
    catalogId: b.catalogId ? oid(String(b.catalogId)) : null,
  };
};
/**
 * POST /funds/:id/items — এক বা অনেকগুলো খাত। ফর্দে একই নামের খাত আগে থেকে থাকলে আবার যোগ হয় না:
 * একটি দিলে জানানো হয় "আগে থেকেই আছে", অনেকগুলো দিলে সেগুলো বাদ দিয়ে বাকিগুলো যোগ হয়।
 * saveToCatalog: true দিলে নতুন জিনিসটি তৈরি ফর্দের তালিকাতেও থাকে (পরের বার বাছাই করা যাবে)।
 */
const createItem = async (req, res, next) => {
  try {
    const { event } = await needMember(req);
    const single = !Array.isArray(req.body?.items);
    const list = single ? [req.body || {}] : req.body.items.slice(0, 300);
    const have = await Items.find({ eventId: event._id, removed: { $ne: true } }, { projection: { name: 1, group: 1 } }).toArray();
    const docs = [];
    const skipped = [];
    list.forEach((b, i) => {
      const it = readItem({ order: Date.now() + i, ...b });
      const dup = have.find((x) => sameName(x.name, it.name)) || docs.find((x) => sameName(x.name, it.name));
      if (dup) return skipped.push({ name: it.name, group: dup.group || GENERAL });
      docs.push({ eventId: event._id, ...it, createdBy: who(req), createdAt: new Date(), history: [trace(req, "create")] });
    });
    if (single && skipped.length) throw createHttpError(409, `"${skipped[0].name}" ফর্দে আগে থেকেই আছে (${skipped[0].group})`);
    if (docs.length) await Items.insertMany(docs);
    if (req.body?.saveToCatalog && docs.length) {
      await addToCatalog(req, docs.map((d) => ({ list: s(req.body.list, 80) || DEFAULT_LIST, group: d.group, name: d.name, unit: d.unit, qty: d.qty, price: d.qty && d.unitPrice ? d.unitPrice * d.qty : d.budget })), { quiet: true });
    }
    res.status(201).send({ success: true, payload: docs, skipped });
  } catch (e) {
    next(e);
  }
};
const loadItem = async (req, event) => {
  const id = oid(req.params.iid);
  const old = id && (await Items.findOne({ _id: id, eventId: event._id, removed: { $ne: true } }));
  if (!old) throw createHttpError(404, "খাতটি পাওয়া যায়নি");
  return old;
};
const updateItem = async (req, res, next) => {
  try {
    const { event } = await needMember(req);
    const old = await loadItem(req, event);
    const set = readItem({ ...old, ...req.body });
    if (!sameName(set.name, old.name)) {
      const dup = await Items.findOne({ eventId: event._id, removed: { $ne: true }, _id: { $ne: old._id }, name: new RegExp(`^${escRx(set.name)}$`, "i") });
      if (dup) throw createHttpError(409, `"${set.name}" নামে আরেকটি খাত আগে থেকেই আছে`);
    }
    const changes = diff(old, set);
    if (!changes.length) return res.send({ success: true, payload: old });
    await Items.updateOne({ _id: old._id }, { $set: { ...set, updatedAt: new Date(), updatedBy: who(req) }, $push: { history: trace(req, "update", changes) } });
    if (set.name !== old.name) await Entries.updateMany({ itemId: old._id }, { $set: { category: set.name } });
    res.send({ success: true, payload: { ...old, ...set } });
  } catch (e) {
    next(e);
  }
};
/** DELETE /funds/:id/items/:iid — ভুল করে যোগ হওয়া খাত সরানো। খরচ লেখা থাকলে সরানো যায় না; ইতিহাস থেকে যায়। */
const removeItem = async (req, res, next) => {
  try {
    const { event, me } = await needMember(req);
    const old = await loadItem(req, event);
    if (!me.manager && old.createdBy?.email !== req.user.email.toLowerCase()) throw createHttpError(403, "অন্যের যোগ করা খাত শুধু ম্যানেজার সরাতে পারেন");
    const used = await Entries.countDocuments({ itemId: old._id, status: { $ne: "rejected" } });
    if (used) throw createHttpError(409, `এই খাতে ${bnYear(used)}টি লেনদেন লেখা আছে, তাই সরানো যায় না`);
    await Items.updateOne({ _id: old._id }, { $set: { removed: true, removedAt: new Date(), removedBy: who(req) }, $push: { history: trace(req, "remove") } });
    res.send({ success: true, payload: { _id: old._id } });
  } catch (e) {
    next(e);
  }
};
/** PATCH /funds/:id/groups { from, to } — ফর্দের একটি দলের নাম বদল (ম্যানেজার)। */
const renameGroup = async (req, res, next) => {
  try {
    const { event } = await needManager(req);
    const from = s(req.body?.from, 80) || GENERAL;
    const to = s(req.body?.to, 80);
    if (!to) throw createHttpError(400, "নতুন নাম দিন");
    const r = await Items.updateMany(
      { eventId: event._id, removed: { $ne: true }, ...(from === GENERAL ? { group: { $in: [GENERAL, "", null] } } : { group: from }) },
      { $set: { group: to, updatedAt: new Date(), updatedBy: who(req) }, $push: { history: trace(req, "update", [{ field: "group", label: "দল", from, to }]) } },
    );
    res.send({ success: true, payload: { changed: r.modifiedCount } });
  } catch (e) {
    next(e);
  }
};

// ---------- তৈরি ফর্দ (সব তহবিলের জন্য একটি তালিকা) ----------
const seed = require("./catalogSeed");
const DEFAULT_LIST = seed.list;
let seeded = false;
/** তালিকা একেবারে খালি থাকলে ২০২৪-এর দুর্গাপূজার হিসাব দিয়ে শুরু। */
const ensureSeed = async () => {
  if (seeded) return;
  if (!(await Catalog.estimatedDocumentCount())) {
    const now = new Date();
    await Catalog.insertMany(seed.rows.map(([group, name, qty, unit, price], order) => ({ list: seed.list, group, name, qty, unit, price, order, createdBy: { name: "২০২৪-এর হিসাব থেকে", email: "" }, createdAt: now })));
  }
  seeded = true;
};
/** তালিকায় যোগ করতে পারেন: সাইটের অ্যাডমিন বা কোনো তহবিলের টিমের যে কেউ। বদলাতে/সরাতে: অ্যাডমিন বা কোনো তহবিলের ম্যানেজার। */
const catalogRole = async (req) => {
  if (!req.user) throw createHttpError(401, "লগইন করা প্রয়োজন");
  if (req.user.role === "admin") return { add: true, edit: true };
  const e = req.user.email.toLowerCase();
  const [mgr, member] = await Promise.all([Events.findOne({ "managers.email": e }, { projection: { _id: 1 } }), Events.findOne({ $or: [{ "managers.email": e }, { "assistants.email": e }] }, { projection: { _id: 1 } })]);
  return { add: Boolean(member), edit: Boolean(mgr) };
};
const readCatalog = (b) => {
  const name = s(b.name, 120);
  if (!name) throw createHttpError(400, "জিনিসের নাম দিন");
  const qty = b.qty === "" || b.qty === undefined || b.qty === null ? null : money(b.qty);
  const price = b.price === "" || b.price === undefined || b.price === null ? null : money(b.price);
  if (Number.isNaN(qty) || Number.isNaN(price)) throw createHttpError(400, "সংখ্যা সঠিক নয়");
  return { list: s(b.list, 80) || DEFAULT_LIST, group: s(b.group, 80) || GENERAL, name, unit: s(b.unit, 30), qty, price };
};
const addToCatalog = async (req, list, { quiet = false } = {}) => {
  const rows = list.map(readCatalog);
  const lists = [...new Set(rows.map((r) => r.list))];
  const have = await Catalog.find({ list: { $in: lists } }, { projection: { list: 1, name: 1, group: 1, order: 1 } }).toArray();
  const maxOrder = have.reduce((m, x) => Math.max(m, Number(x.order) || 0), 0);
  const docs = [];
  const skipped = [];
  rows.forEach((r, i) => {
    const dup = have.find((x) => x.list === r.list && sameName(x.name, r.name)) || docs.find((x) => x.list === r.list && sameName(x.name, r.name));
    if (dup) return skipped.push({ name: r.name, group: dup.group });
    docs.push({ ...r, order: maxOrder + 1 + i, createdBy: who(req), createdAt: new Date() });
  });
  if (!quiet && rows.length === 1 && skipped.length) throw createHttpError(409, `"${skipped[0].name}" তালিকায় আগে থেকেই আছে (${skipped[0].group})`);
  if (docs.length) await Catalog.insertMany(docs);
  return { docs, skipped };
};

/** GET /funds/catalog — তৈরি ফর্দ: সব তালিকা, দল ও জিনিস; আর আমি কী করতে পারি। */
const catalog = async (req, res, next) => {
  try {
    await ensureSeed();
    const [items, can] = await Promise.all([Catalog.find({}, { projection: { createdBy: 0, history: 0 } }).sort({ list: 1, order: 1 }).limit(5000).toArray(), catalogRole(req)]);
    const lists = [...new Set(items.map((i) => i.list))].sort((a, b) => (a === DEFAULT_LIST ? -1 : b === DEFAULT_LIST ? 1 : a.localeCompare(b)));
    res.send({ success: true, payload: { lists, items, can, note: seed.note } });
  } catch (e) {
    next(e);
  }
};
/** POST /funds/catalog — তালিকায় নতুন জিনিস (এক বা অনেক)। */
const catalogAdd = async (req, res, next) => {
  try {
    if (!(await catalogRole(req)).add) throw createHttpError(403, "কোনো তহবিলের টিমে থাকলে তবেই তালিকায় যোগ করা যায়");
    await ensureSeed();
    const list = Array.isArray(req.body?.items) ? req.body.items.slice(0, 300) : [req.body || {}];
    const r = await addToCatalog(req, list);
    res.status(201).send({ success: true, payload: r.docs, skipped: r.skipped });
  } catch (e) {
    next(e);
  }
};
const loadCatalog = async (req) => {
  const can = await catalogRole(req);
  if (!can.edit) throw createHttpError(403, "তালিকা বদলাতে পারেন অ্যাডমিন বা কোনো তহবিলের ম্যানেজার");
  const id = oid(req.params.cid);
  const old = id && (await Catalog.findOne({ _id: id }));
  if (!old) throw createHttpError(404, "জিনিসটি তালিকায় পাওয়া যায়নি");
  return old;
};
/** PATCH /funds/catalog/:cid */
const catalogEdit = async (req, res, next) => {
  try {
    const old = await loadCatalog(req);
    const set = readCatalog({ ...old, ...req.body });
    if (!sameName(set.name, old.name) || set.list !== old.list) {
      const dup = await Catalog.findOne({ list: set.list, _id: { $ne: old._id }, name: new RegExp(`^${escRx(set.name)}$`, "i") });
      if (dup) throw createHttpError(409, `"${set.name}" তালিকায় আগে থেকেই আছে (${dup.group})`);
    }
    await Catalog.updateOne({ _id: old._id }, { $set: { ...set, updatedAt: new Date(), updatedBy: who(req) } });
    res.send({ success: true, payload: { ...old, ...set } });
  } catch (e) {
    next(e);
  }
};
/** DELETE /funds/catalog/:cid — শুধু তালিকা থেকে সরে; কোনো তহবিলের ফর্দে যোগ হয়ে থাকলে সেখানে থেকে যায়। */
const catalogRemove = async (req, res, next) => {
  try {
    const old = await loadCatalog(req);
    req.audit = { before: old, note: "তৈরি ফর্দ থেকে জিনিস সরানো" };
    await Catalog.deleteOne({ _id: old._id });
    res.send({ success: true, payload: { _id: old._id } });
  } catch (e) {
    next(e);
  }
};
/** PATCH /funds/catalog-group { list, from, to } — তালিকার একটি দলের নাম বদল। */
const catalogGroup = async (req, res, next) => {
  try {
    if (!(await catalogRole(req)).edit) throw createHttpError(403, "তালিকা বদলাতে পারেন অ্যাডমিন বা কোনো তহবিলের ম্যানেজার");
    const list = s(req.body?.list, 80) || DEFAULT_LIST;
    const from = s(req.body?.from, 80);
    const to = s(req.body?.to, 80);
    if (!from || !to) throw createHttpError(400, "দলের পুরনো ও নতুন নাম দিন");
    const r = await Catalog.updateMany({ list, group: from }, { $set: { group: to, updatedAt: new Date(), updatedBy: who(req) } });
    res.send({ success: true, payload: { changed: r.modifiedCount } });
  } catch (e) {
    next(e);
  }
};

// ---------- টিমে যোগ করার জন্য মানুষ খোঁজা ----------
/**
 * GET /funds/people?q=sum — ইউজারনেম বা নাম দিয়ে অ্যাকাউন্ট খোঁজা (ইমেইল দেখানো হয় না)।
 * শুধু সাইটের অ্যাডমিন বা কোনো তহবিলের ম্যানেজার খুঁজতে পারেন।
 */
const findPeople = async (req, res, next) => {
  try {
    if (!(await catalogRole(req)).edit) throw createHttpError(403, "শুধু অ্যাডমিন বা তহবিলের ম্যানেজার খুঁজতে পারেন");
    const q = normUser(s(req.query.q, 60));
    if (!q) return res.send({ success: true, payload: [] });
    const rx = new RegExp(escRx(q), "i");
    const list = await Accounts.find({ disabled: { $ne: true }, $or: [{ username: new RegExp(`^${escRx(q)}`, "i") }, { name: rx }] }, { projection: { username: 1, name: 1 } })
      .limit(20)
      .toArray();
    const exact = list.find((a) => a.username === q);
    const out = [...(exact ? [exact] : []), ...list.filter((a) => a !== exact)].filter((a) => a.username).slice(0, 8);
    res.send({ success: true, payload: out.map((a) => ({ username: a.username, name: a.name || "" })) });
  } catch (e) {
    next(e);
  }
};
// ---------- ধার্য চাঁদা ----------
const readPledge = (b) => {
  const name = s(b.name, 120);
  if (!name) throw createHttpError(400, "নাম দিন");
  const amount = money(b.amount || 0);
  if (Number.isNaN(amount)) throw createHttpError(400, "টাকার পরিমাণ সঠিক নয়");
  return { name, amount, group: s(b.group, 80), phone: s(b.phone, 30), note: s(b.note, 300) };
};
const createPledge = async (req, res, next) => {
  try {
    const { event } = await needMember(req);
    const list = Array.isArray(req.body?.pledges) ? req.body.pledges.slice(0, 1000) : [req.body || {}];
    const docs = list.map((b) => ({ eventId: event._id, ...readPledge(b), createdBy: who(req), createdAt: new Date(), history: [trace(req, "create")] }));
    await Pledges.insertMany(docs);
    res.status(201).send({ success: true, payload: docs });
  } catch (e) {
    next(e);
  }
};
const updatePledge = async (req, res, next) => {
  try {
    const { event } = await needMember(req);
    const id = oid(req.params.pid);
    const old = id && (await Pledges.findOne({ _id: id, eventId: event._id }));
    if (!old) throw createHttpError(404, "নামটি পাওয়া যায়নি");
    const set = readPledge({ ...old, ...req.body });
    const changes = diff(old, set);
    if (!changes.length) return res.send({ success: true, payload: old });
    await Pledges.updateOne({ _id: id }, { $set: { ...set, updatedAt: new Date(), updatedBy: who(req) }, $push: { history: trace(req, "update", changes) } });
    res.send({ success: true, payload: { ...old, ...set } });
  } catch (e) {
    next(e);
  }
};
module.exports = {
  listEvents, overview, campaignOptions, createEvent, updateEvent,
  listEntries, createEntry, updateEntry, review,
  createItem, updateItem, removeItem, renameGroup,
  catalog, catalogAdd, catalogEdit, catalogRemove, catalogGroup, findPeople,
  createPledge, updatePledge,
  computeTotals,
};
