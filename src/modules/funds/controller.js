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
 *     credit  দোকান থেকে বাকিতে কেনা: খরচ হিসেবে ধরা হয়, কিন্তু কারো হাত থেকে এখন টাকা যায় না; দোকানের বাকিতে যোগ হয়
 *     settle  দোকানের বাকি শোধ: যাঁর হাত থেকে দিলেন তাঁর হাতের টাকা কমে; নতুন খরচ নয় (খরচ বাকিতে কেনার দিনই ধরা হয়েছে)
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
const { RULES: UNIT_RULES, guessUnit } = require("./units");

const KINDS = ["income", "expense", "advance", "refund", "out", "handover", "credit", "settle", "return"];
/** দোকানের নাম মেলানোর চাবি: বাড়তি ফাঁকা ও ছোট-বড় হাতের অক্ষর বাদ */
const shopKey = (v) => String(v || "").replace(/\s+/g, " ").trim().toLowerCase();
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
/** ঢাকার আজকের তারিখ (YYYY-MM-DD) */
const todayDhaka = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
/** শেষের তারিখ পেরিয়ে গেছে: সেই দিন পর্যন্ত লেখা যায়, পরদিন থেকে আর নয় */
const isOver = (event) => Boolean(event?.endDate) && String(event.endDate).slice(0, 10) < todayDhaka();

const roleIn = (event, user) => {
  if (!user) return { member: false, manager: false, assistant: false, admin: false, locked: false };
  const e = (user.email || "").toLowerCase();
  const admin = user.role === "admin";
  const manager = admin || (event.managers || []).some((p) => p.email === e);
  const assistant = !manager && (event.assistants || []).some((p) => p.email === e);
  // অনুষ্ঠান শেষ হলে টিম আর কিছু লিখতে বা বদলাতে পারেন না (শুধু সুপার অ্যাডমিন)
  const former = !manager && !assistant && (event.formerTeam || []).some((p) => p.email === e);
  return { member: manager || assistant, manager, assistant, admin, former, locked: isOver(event) && !admin };
};

const isAdmin = (req) => req.user?.role === "admin";
/** মুছে ফেলা জিনিস কোনো হিসাবে আসে না; সুপার অ্যাডমিন চাইলে ফিরিয়ে আনতে পারেন। */
const LIVE = { deleted: { $ne: true } };
const needAdmin = (req) => {
  if (!req.user) throw createHttpError(401, "লগইন করা প্রয়োজন");
  if (!isAdmin(req)) throw createHttpError(403, "শুধু সুপার অ্যাডমিন এটি করতে পারেন");
};
/**
 * তহবিল শুধু লগইন করা ব্যবহারকারীরা দেখেন, তবে "সাধারণ সদস্য" (role: user) নন।
 * ইভেন্টের ম্যানেজার/সহকারী হলে role যা-ই হোক দেখতে পারেন। "team" ইভেন্ট শুধু টিম দেখে।
 */
const FUND_ROLES = ["admin", "moderator", "rbc", "villagers"];
/** "কারা দেখতে পারবেন": টিম (ম্যানেজার/সহকারী/আগের টিম) সব সময় দেখেন; বাকিরা role অনুযায়ী। */
const VIEW_ROLES = {
  public: FUND_ROLES, // লগইন করা সদস্যরা হিসাব দেখেন, আর কর্মসূচির খোলা পাতা লগইন ছাড়াও
  members: FUND_ROLES, // লগইন করা সদস্যরা; খোলা পাতা বন্ধ
  club: ["admin", "moderator", "rbc"], // শুধু ক্লাবের সদস্য
  leaders: ["admin", "moderator"], // শুধু অ্যাডমিন ও মডারেটর
  team: [],
};
const VISIBILITY = Object.keys(VIEW_ROLES);
/** কর্মসূচি/কমিটির খোলা পাতা শুধু "সবাই" হলে (পুরনো ইভেন্টে visibility না থাকলে সবাই) */
const isOpenPage = (event) => !event.visibility || event.visibility === "public";
const canView = (event, user) => {
  if (!user) return false;
  const r = roleIn(event, user);
  if (r.member || r.former) return true;
  return (VIEW_ROLES[event.visibility || "public"] || []).includes(user.role);
};

const loadEvent = async (req) => {
  const id = oid(req.params.id);
  if (!id) throw createHttpError(400, "অবৈধ আইডি");
  const event = await Events.findOne({ _id: id });
  // লুকানো বা মুছে ফেলা ইভেন্ট শুধু সুপার অ্যাডমিন দেখেন (ফিরিয়ে আনার জন্য)
  if (!event || event.purged || ((event.hidden || event.deleted) && !isAdmin(req))) throw createHttpError(404, "ইভেন্টটি পাওয়া যায়নি");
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
  if (event.deleted && !me.admin) throw createHttpError(404, "ইভেন্টটি পাওয়া যায়নি");
  if (me.locked) throw createHttpError(409, "অনুষ্ঠানের শেষ তারিখ পেরিয়ে গেছে, এখন আর কিছু লেখা বা বদলানো যায় না। দরকার হলে সুপার অ্যাডমিনকে বলুন।");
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
  sourceLabel: "উৎসের নাম", via: "কার মাধ্যমে আনা", holder: "টাকা কার হাতে", toHolder: "যাঁর হাতে দেওয়া হলো", qtyNum: "পরিমাণ", qtyUnit: "একক", openingHolder: "শুরুর টাকা কার কাছে", campaignId: "প্রণামীর তালিকা", itemId: "খাত", category: "খাত", pledgeId: "ধার্য চাঁদা", advanceId: "অগ্রিম", qty: "পরিমাণ (জিনিস)",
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
  const t = { opening: Number(event.openingBalance) || 0, income: 0, expense: 0, advanceGiven: 0, refund: 0, out: 0, cashOut: 0, credit: 0, settled: 0, returned: 0 };
  const bySource = {};
  // কোন উৎসে কে কত দিলেন (প্রণামী, অনুদান, স্পন্সর…): একই নাম একই উৎসে একবার, টাকা যোগ হয়
  const incomeBy = {};
  const byCategory = {};
  const shops = {};
  const shop = (name) => {
    const k = shopKey(name) || "—";
    return (shops[k] ||= { name: String(name || "").replace(/\s+/g, " ").trim() || "নাম নেই", credit: 0, paid: 0, count: 0, last: "", by: [] });
  };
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
    } else if (e.kind === "return") {
      // জিনিস ফেরত দিয়ে টাকা ফেরত: যিনি পেলেন তাঁর হাতে আসে (অগ্রিমের কেনা হলে অগ্রিমে ফেরে)
      if (!e.advanceId) { hand(e.holder).in += a; hand(e.holder).spent -= a; }
    } else if (e.kind === "credit") {
      // বাকিতে কেনা: এখন কারো হাত থেকে টাকা যায়নি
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
      const src = (incomeBy[key] ||= { key, label: SOURCES[key] || key, amount: 0, count: 0, people: {} });
      const who = String(e.party || e.sourceLabel || "").replace(/\s+/g, " ").trim() || "নাম লেখা নেই";
      const person = (src.people[who.toLowerCase()] ||= { name: who, amount: 0, count: 0, note: "", last: "" });
      src.amount += a;
      src.count += 1;
      person.amount += a;
      person.count += 1;
      if (e.party && e.sourceLabel && !person.note) person.note = String(e.sourceLabel).slice(0, 80);
      if (String(e.date || "") > person.last) person.last = String(e.date || "");
      if (e.pledgeId) byPledge[e.pledgeId] = (byPledge[e.pledgeId] || 0) + a;
    } else if (e.kind === "expense" || e.kind === "credit") {
      t.expense += a;
      d.expense += a;
      const cat = e.category || "অন্যান্য";
      byCategory[cat] = (byCategory[cat] || 0) + a;
      if (e.kind === "credit") {
        t.credit += a;
        const sh = shop(e.party);
        sh.credit += a;
        sh.count += 1;
        if (e.date > sh.last) sh.last = e.date;
        const via = e.via || e.holder;
        if (via && !sh.by.includes(via)) sh.by.push(via);
      }
      const key = e.itemId ? String(e.itemId) : "none";
      const bi = (byItem[key] ||= { spent: 0, count: 0, qty: {}, buy: {}, ret: {}, returns: 0, back: 0 });
      bi.spent += a;
      bi.count += 1;
      if (e.qtyNum) {
        const [fam, mul] = UNITS[e.qtyUnit] || [e.qtyUnit || "একক", 1];
        bi.qty[fam] = (bi.qty[fam] || 0) + e.qtyNum * mul;
        bi.buy[fam] = (bi.buy[fam] || 0) + e.qtyNum * mul;
      }
      if (e.kind === "credit") {
        // নগদ যায় শোধের দিন
      } else if (e.advanceId) (adv[e.advanceId] ||= { spent: 0, refund: 0 }).spent += a;
      else t.cashOut += a;
    } else if (e.kind === "return") {
      // ফেরত দেওয়া জিনিস: খরচ ও কেনা পরিমাণ থেকে বাদ, টাকা হাতে (বা অগ্রিমে) ফেরে
      t.expense -= a;
      d.expense -= a;
      t.returned += a;
      const cat = e.category || "অন্যান্য";
      byCategory[cat] = (byCategory[cat] || 0) - a;
      const key = e.itemId ? String(e.itemId) : "none";
      const bi = (byItem[key] ||= { spent: 0, count: 0, qty: {}, buy: {}, ret: {}, returns: 0, back: 0 });
      bi.spent -= a;
      bi.returns += 1;
      bi.back += a;
      if (e.qtyNum) {
        const [fam, mul] = UNITS[e.qtyUnit] || [e.qtyUnit || "একক", 1];
        bi.qty[fam] = (bi.qty[fam] || 0) - e.qtyNum * mul;
        bi.ret[fam] = (bi.ret[fam] || 0) + e.qtyNum * mul;
      }
      if (e.advanceId) (adv[e.advanceId] ||= { spent: 0, refund: 0 }).spent -= a;
      else t.cashOut -= a;
    } else if (e.kind === "advance") {
      t.advanceGiven += a;
      t.cashOut += a;
    } else if (e.kind === "refund") {
      t.refund += a;
      if (e.advanceId) (adv[e.advanceId] ||= { spent: 0, refund: 0 }).refund += a;
    } else if (e.kind === "out") {
      t.out += a;
      t.cashOut += a;
    } else if (e.kind === "settle") {
      t.settled += a;
      t.cashOut += a;
      const sh = shop(e.party);
      sh.paid += a;
      if (e.date > sh.last) sh.last = e.date;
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
    const u = byItem[String(i._id)] || { spent: 0, count: 0, qty: {}, buy: {}, ret: {}, returns: 0, back: 0 };
    const budget = Number(i.budget) || 0;
    // bought = কেনা − ফেরত (নিট); boughtGross = মোট কেনা; returned = ফেরত পরিমাণ
    return { ...i, spent: u.spent, payments: u.count, bought: u.qty, boughtGross: u.buy, returned: u.ret, returns: u.returns, returnedTk: u.back, left: budget - u.spent, over: budget > 0 && u.spent > budget };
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

  // দোকানের বাকি: কোন দোকানে কত বাকি আছে
  const shopRows = Object.values(shops)
    .map((x) => ({ ...x, due: Math.max(0, x.credit - x.paid), extra: Math.max(0, x.paid - x.credit) }))
    .sort((a, b) => b.due - a.due || a.name.localeCompare(b.name));
  t.shopDue = shopRows.reduce((x, r) => x + r.due, 0);
  const holderRows = Object.values(hands).map((h) => ({ ...h, balance: h.in - h.out })).filter((h) => h.in || h.out).sort((a, b) => b.balance - a.balance);
  // কে কত পাবে: দোকানের বাকি, নিজের পকেট থেকে খরচ করা মানুষ, অগ্রিমের চেয়ে বেশি খরচ করা মানুষ
  const payables = [
    ...shopRows.filter((r) => r.due > 0).map((r) => ({ type: "shop", name: r.name, amount: r.due, count: r.count, last: r.last })),
    ...holderRows.filter((h) => h.balance < 0 && h.name !== NOBODY).map((h) => ({ type: "person", name: h.name, amount: -h.balance })),
    ...advances.filter((a) => a.left < 0).map((a) => ({ type: "advance", name: a.party, amount: -a.left })),
  ];
  t.payable = payables.reduce((x, p) => x + p.amount, 0);
  // সব দেনা মিটিয়ে তহবিলে যা থাকবে
  t.net = t.cash - t.shopDue - t.advanceOwed;

  return {
    totals: t,
    bySource: Object.entries(bySource).map(([key, amount]) => ({ key, label: SOURCES[key] || key, amount })).sort((a, b) => b.amount - a.amount),
    incomeBy: Object.values(incomeBy).map((x) => ({ ...x, people: Object.values(x.people).sort((a, b) => b.amount - a.amount) })).sort((a, b) => b.amount - a.amount),
    items: itemRows,
    pledges: pledgeRows,
    advances,
    holders: holderRows,
    shops: shopRows,
    payables,
    byCategory: Object.entries(byCategory).map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount),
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
  template: event.template || "",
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
  formerTeam: (event.formerTeam || []).map((p) => ({ ...teamView(p, me), role: p.role, removedAt: p.removedAt })),
  updatedAt: event.updatedAt,
  ...(event.hidden ? { hidden: true } : {}),
  ...(event.deleted ? { deleted: true } : {}),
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
  // ইভেন্টের টেমপ্লেট (দুর্গাপূজা, ক্রীড়া প্রতিযোগিতা, বিবাহ…): ফর্দের সাজেশন আর পাতার শব্দ এটি দেখে
  if (b.template !== undefined) out.template = /^[a-z0-9-]{1,40}$/.test(String(b.template || "")) ? String(b.template) : "";
  for (const k of ["startDate", "endDate"]) if (b[k] !== undefined) out[k] = ISO.test(b[k]) ? b[k] : "";
  if (b.status !== undefined) out.status = STATUSES.includes(b.status) ? b.status : "active";
  if (b.visibility !== undefined) out.visibility = VISIBILITY.includes(b.visibility) ? b.visibility : "public";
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
    await checkCampaign(body, req);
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

/**
 * প্রণামীর তালিকা যুক্ত/বদল করার নিয়ম (ইভেন্ট তৈরি ও সম্পাদনা দুই জায়গাতেই):
 *  - শুধু ইভেন্টের নিজের বছরের, খোলা, অন্য কোনো তহবিলে যুক্ত নয় এমন তালিকা। আগের বছরের তালিকা কখনো নয়,
 *    নইলে এখানে লেখা ধার্য/জমা সেই বছরের হিসাব বদলে দিত।
 *  - তালিকা আলাদা করা (null) শুধু সুপার অ্যাডমিন।
 */
const checkCampaign = async (body, req, event = null) => {
  if (body.campaignId === undefined) return;
  const now = event?.campaignId ? String(event.campaignId) : "";
  if (String(body.campaignId || "") === now) {
    delete body.campaignId;
    return;
  }
  if (!body.campaignId) {
    if (!isAdmin(req)) throw createHttpError(403, "প্রণামীর তালিকা আলাদা করতে পারেন শুধু সুপার অ্যাডমিন");
    return;
  }
  const c = await Campaigns.findOne({ _id: body.campaignId }, { projection: { name: 1, year: 1, status: 1 } });
  if (!c) throw createHttpError(400, "প্রণামীর তালিকাটি পাওয়া যায়নি");
  const year = splitTitle({ title: body.title ?? event?.title, startDate: body.startDate ?? event?.startDate }).year;
  if (Number(c.year) !== year) throw createHttpError(409, `“${Pronami.titleOf(c)}” অন্য বছরের তালিকা; যুক্ত করা যাবে না। চাঁদা ট্যাবে নতুন তালিকা খুলে সেখান থেকে নাম ও ধার্য আনুন (জমা শূন্য থেকে শুরু হবে)`);
  if (c.status === "closed") throw createHttpError(409, "বন্ধ তালিকা যুক্ত করা যাবে না");
  const taken = await Events.findOne({ campaignId: c._id, ...(event ? { _id: { $ne: event._id } } : {}), purged: { $ne: true }, deleted: { $ne: true } }, { projection: { title: 1 } });
  if (taken) throw createHttpError(409, `এই তালিকা “${taken.title}” তহবিলে যুক্ত আছে`);
};

const updateEvent = async (req, res, next) => {
  try {
    const { event } = await needManager(req);
    const body = await readEventBody(req.body || {}, true, event);
    if (req.body?.campaignId !== undefined && !body.campaignId && req.body.campaignId) throw createHttpError(400, "ভুল প্রণামী তালিকা");
    await checkCampaign(body, req, event);
    if (body.managers && !body.managers.length) throw createHttpError(400, "অন্তত একজন ম্যানেজার রাখুন");
    const managers = body.managers || event.managers || [];
    if (body.assistants || body.managers) body.assistants = (body.assistants || event.assistants || []).filter((a) => !managers.some((m) => m.email === a.email));
    const former = body.assistants || body.managers ? await teamGuard(req, event, managers, body.assistants || event.assistants || []) : null;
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
    await Events.updateOne({ _id: event._id }, { $set: { ...body, ...(former ? { formerTeam: former } : {}), updatedAt: new Date(), updatedBy: who(req) }, $push: { history: trace(req, "update", changes) } });
    res.send({ success: true, payload: { ...event, ...body } });
  } catch (e) {
    next(e);
  }
};

/** GET /funds — দেখার অনুমতি আছে এমন সব ইভেন্ট, নতুন আগে, ছোট সারাংশসহ। */
const listEvents = async (req, res, next) => {
  try {
    const all = await Events.find({}, { projection: { committee: 0 } }).sort({ createdAt: -1 }).limit(200).toArray();
    const visible = all.filter((e) => !e.deleted && (!e.hidden || isAdmin(req)) && canView(e, req.user));
    const ids = visible.map((e) => e._id);
    const [sums, pend] = ids.length
      ? await Promise.all([
          Entries.aggregate([
            { $match: { eventId: { $in: ids }, status: "approved", ...LIVE } },
            { $group: { _id: { e: "$eventId", k: "$kind", adv: { $cond: [{ $ifNull: ["$advanceId", false] }, true, false] } }, sum: { $sum: "$amount" } } },
          ]).toArray(),
          Entries.aggregate([{ $match: { eventId: { $in: ids }, status: "pending", ...LIVE } }, { $group: { _id: "$eventId", n: { $sum: 1 } } }]).toArray(),
        ])
      : [[], []];
    res.send({ success: true, payload: listPayload(visible, req.user, sums, pend) });
  } catch (e) {
    next(e);
  }
};

/** তালিকার প্রতিটি ইভেন্ট: মোট আয়, খরচ, হাতে নগদ (ডাটাবেজ বা ব্যাকআপ শিট, দুই উৎসেই একই হিসাব)। */
const listPayload = (visible, user, sums, pend) => visible.map((e) => {
      const me = roleIn(e, user);
      const mine = sums.filter((x) => String(x._id.e) === String(e._id));
      const get = (k, adv) => mine.filter((x) => x._id.k === k && (adv === undefined || x._id.adv === adv)).reduce((a, x) => a + x.sum, 0);
      const income = get("income");
      const expense = get("expense") + get("credit") - get("return");
      const cash = (Number(e.openingBalance) || 0) + income + get("refund") + get("return", false) - get("expense", false) - get("advance") - get("out") - get("settle");
      return {
        ...publicEvent(e, me),
        me,
        totals: { income, expense, cash },
        pending: me.member ? pend.find((p) => String(p._id) === String(e._id))?.n || 0 : undefined,
      };
    });

/**
 * যুক্ত প্রণামীর তালিকা থেকে ধার্য (pledge) ও জমা (আয়ের এন্ট্রি) — শুধু পড়া হয়, এখানে বদলানো যায় না।
 * জমার এন্ট্রিতে টাকা যিনি তুলেছেন তাঁর হাতে ধরা হয়।
 */
const linkedPronami = async (event) => {
  if (!event.campaignId) return { pledges: [], entries: [], campaign: null };
  // নাম ও তাদের জমা একবারেই ($lookup): ডাটাবেজে দুবার যাওয়ার দরকার নেই
  const [campaign, rows] = await Promise.all([
    Campaigns.findOne({ _id: event.campaignId }, { projection: { name: 1, year: 1, status: 1, published: 1, current: 1 } }),
    Cada.aggregate([
      { $match: { campaignId: event.campaignId } },
      { $project: { name: 1, fixedTk: 1, paidTk: 1, group: 1, phone: 1, note: 1 } },
      { $sort: { name: 1 } },
      { $lookup: { from: CadaPayments.collectionName, localField: "_id", foreignField: "cadaId", as: "pays" } },
    ]).toArray(),
  ]);
  const pays = rows.flatMap((r) => r.pays || []);
  const people = rows.map(({ pays: _p, ...r }) => r);
  return mapLinked(event, campaign, people, pays);
};

/** প্রণামীর তালিকার নাম ও জমা থেকে তহবিলের ধার্য ও আয়ের এন্ট্রি (শুধু হিসাব, কোনো ডাটাবেজ পড়া নেই)। */
const mapLinked = (event, campaign, people, pays) => {
  const byId = Object.fromEntries(people.map((p) => [String(p._id), p]));
  const pledges = people.map((p) => ({ _id: p._id, name: p.name, amount: Number(p.fixedTk) || 0, group: p.group || "", phone: p.phone || "", note: p.note || "", linked: true }));
  const entries = pays
    .filter((x) => Number(x.amount) !== 0)
    .map((x) => ({
      _id: x._id,
      eventId: event._id,
      kind: "income",
      amount: Number(x.amount),
      date: ISO.test(x.date) ? x.date : new Date(x.createdAt || Date.now()).toISOString().slice(0, 10),
      party: byId[String(x.cadaId)]?.name || x.name || "",
      note: x.note || (Number(x.amount) < 0 ? "সংশোধন (বিয়োগ)" : ""),
      method: "cash",
      source: "chada",
      sourceLabel: Number(x.amount) < 0 ? "প্রণামী সংশোধন" : "প্রণামীর তালিকা",
      pledgeId: x.cadaId,
      holder: x.holder || x.createdBy?.name || x.createdBy?.email || "",
      status: "approved",
      linked: true,
      ...(Number(x.given) > 0 ? { given: Number(x.given), change: Number(x.change) || 0 } : {}),
      createdBy: { name: x.createdBy?.name || "" },
      createdAt: x.createdAt ? new Date(x.createdAt) : new Date(0),
      history: [],
    }));
  return { pledges, entries, campaign: campaign && { _id: campaign._id, title: `${campaign.name} ${bnYear(campaign.year)}`, status: campaign.status, published: campaign.published !== false, current: Boolean(campaign.current) } };
};

/** এই প্রণামীর তালিকা যে তহবিলে যুক্ত (মুছে ফেলা নয়)। */
const fundForCampaign = (campaignId) => Events.findOne({ campaignId, deleted: { $ne: true }, purged: { $ne: true } });

/** তহবিলে এখন কার হাতে কত টাকা (অনুমোদিত সব লেনদেন ও প্রণামীর জমা মিলিয়ে)। */
/**
 * টিম থেকে কাউকে বাদ দেওয়ার আগে পাহারা: যাঁর হাতে তহবিলের টাকা আছে বা যাঁর লেখা অনুমোদনের অপেক্ষায়,
 * তাঁকে বাদ দেওয়া যায় না — আগে টাকা হস্তান্তর ও অনুমোদন শেষ করতে হয়। বাদ গেলে তিনি "আগের টিম"-এ থাকেন:
 * তাঁর সব লেখা, হাতের হিসাব ও বিবরণী আগের মতোই থাকে, তিনি নিজে শুধু দেখতে পারেন।
 */
const teamGuard = async (req, event, managers, assistants) => {
  const after = new Set([...managers, ...assistants].map((p) => p.email));
  const before = [...(event.managers || []).map((p) => ({ ...p, role: "manager" })), ...(event.assistants || []).map((p) => ({ ...p, role: "assistant" }))];
  const gone = before.filter((p) => p.email && !after.has(p.email));
  if (!gone.length) return null;
  const [entries, items, pledges, linked] = await Promise.all([
    Entries.find({ eventId: event._id, status: "approved", ...LIVE }).toArray(),
    Items.find({ eventId: event._id, removed: { $ne: true } }).toArray(),
    Pledges.find({ eventId: event._id, ...LIVE }).toArray(),
    linkedPronami(event),
  ]);
  const calc = computeTotals(event, entries.concat(linked.entries), items, pledges.concat(linked.pledges));
  const problems = [];
  for (const p of gone) {
    const names = [p.name, p.username && `@${p.username}`, p.email, p.email.split("@")[0]].filter(Boolean);
    const cash = calc.holders.filter((h) => names.includes(h.name)).reduce((a, h) => a + h.balance, 0);
    const pending = await Entries.countDocuments({ eventId: event._id, status: "pending", "createdBy.email": p.email, ...LIVE });
    const label = p.name || (p.username ? `@${p.username}` : p.email.split("@")[0]);
    if (cash) problems.push(`${label}-এর হাতে এখনো ${cash} টাকার হিসাব আছে — আগে "হস্তান্তর" দিয়ে অন্য কারও হাতে দিন`);
    if (pending) problems.push(`${label}-এর ${pending}টি লেখা অনুমোদনের অপেক্ষায় — আগে অনুমোদন বা বাতিল করুন`);
  }
  if (problems.length) throw createHttpError(409, `টিম থেকে বাদ দেওয়া যাবে না: ${problems.join("; ")}`);
  const at = new Date();
  const by = who(req);
  const keep = (event.formerTeam || []).filter((f) => !after.has(f.email) && !gone.some((g) => g.email === f.email));
  return [...keep, ...gone.map((p) => ({ email: p.email, name: p.name || "", username: p.username || "", role: p.role, removedAt: at, removedBy: by }))];
};

const holderCash = async (event, name) => {
  const [entries, items, pledges, linked] = await Promise.all([
    Entries.find({ eventId: event._id, status: "approved", ...LIVE }).toArray(),
    Items.find({ eventId: event._id, removed: { $ne: true } }).toArray(),
    Pledges.find({ eventId: event._id, ...LIVE }).toArray(),
    linkedPronami(event),
  ]);
  entries.push(...linked.entries);
  const calc = computeTotals(event, entries, items, pledges.concat(linked.pledges));
  const h = calc.holders.find((x) => x.name === (s(name, 120) || "নির্দিষ্ট নয়"));
  return h ? h.balance : 0;
};

/** GET /funds/campaigns — ইভেন্টের সাথে যুক্ত করার জন্য প্রণামীর তালিকাগুলোর নাম। */
const campaignOptions = async (req, res, next) => {
  try {
    const list = await Campaigns.find({}, { projection: { name: 1, year: 1, status: 1 } }).sort({ year: -1, createdAt: -1 }).limit(100).toArray();
    // কোন তালিকা কোনো তহবিলে যুক্ত আছে: যুক্ত করা যায় শুধু খালি জায়গায়
    const used = await Events.find({ campaignId: { $in: list.map((c) => c._id) }, purged: { $ne: true }, deleted: { $ne: true } }, { projection: { campaignId: 1, title: 1 } }).toArray();
    const takenBy = new Map(used.map((e) => [String(e.campaignId), { _id: e._id, title: e.title }]));
    res.send({ success: true, payload: list.map((c) => ({ _id: c._id, title: `${c.name} ${bnYear(c.year)}`, year: c.year, status: c.status, fund: takenBy.get(String(c._id)) || null })) });
  } catch (e) {
    next(e);
  }
};

/**
 * GET /funds/campaigns/:cid/names — আগের একটি প্রণামীর তালিকার শুধু নাম ও ধার্য (জমা নয়), নতুন তালিকায় বসানোর জন্য।
 * পড়ে শুধু; আগের তালিকায় কিছু লেখা হয় না। সুপার অ্যাডমিন বা কোনো তহবিলের টিম।
 */
const campaignNames = async (req, res, next) => {
  try {
    const { ACCESS } = require("../../lib/roles");
    const allowed = ACCESS.cadaManagers.includes(req.user?.role) || (await catalogRole(req)).add;
    if (!allowed) throw createHttpError(403, "এই কাজের অনুমতি আপনার নেই");
    const cid = oid(req.params.cid);
    if (!cid || !(await Campaigns.findOne({ _id: cid }, { projection: { _id: 1 } }))) throw createHttpError(404, "প্রণামীর তালিকাটি পাওয়া যায়নি");
    const list = await Cada.find({ campaignId: cid }, { projection: { name: 1, fixedTk: 1 } }).sort({ name: 1 }).limit(2000).toArray();
    res.send({ success: true, payload: list.map((c) => ({ name: c.name, amount: Number(String(c.fixedTk ?? 0).replace(/[০-৯]/g, (d) => "০১২৩৪৫৬৭৮৯".indexOf(d)).replace(/[^\d.]/g, "")) || 0 })) });
  } catch (e) {
    next(e);
  }
};

/** GET /funds/:id — ড্যাশবোর্ডের সব তথ্য একবারে (লাইভ দেখার জন্য বারবার ডাকা হয়)। */
const overview = async (req, res, next) => {
  try {
    const { event: raw, me } = await needView(req);
    // সব পড়া একসাথে (একটির পর একটি নয়), তাই উত্তর আসে দ্রুত
    const [event, entries, items, pledges, linked, pending] = await Promise.all([
      freshTeam(raw),
      Entries.find({ eventId: raw._id, status: "approved", ...LIVE }).toArray(),
      Items.find({ eventId: raw._id, removed: { $ne: true } }).sort({ order: 1, createdAt: 1 }).toArray(),
      Pledges.find({ eventId: raw._id, ...LIVE }).sort({ name: 1 }).toArray(),
      linkedPronami(raw),
      me.member ? Entries.countDocuments({ eventId: raw._id, status: "pending", ...LIVE }) : 0,
    ]);
    res.send({ success: true, payload: buildOverview(event, me, entries, items, pledges, linked, pending) });
  } catch (e) {
    next(e);
  }
};

/** ইভেন্টের পুরো ড্যাশবোর্ড (ডাটাবেজ বা ব্যাকআপ শিট থেকে পড়া তথ্য দিয়ে, একই হিসাব)। */
const buildOverview = (event, me, entries, items, pledges, linked, pending) => {
    entries.push(...linked.entries);
    event.campaign = linked.campaign;
    const calc = computeTotals(event, entries, items, pledges.concat(linked.pledges));
    const recent = entries
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
      .slice(0, 30)
      .map(({ history, createdBy, approvedBy, updatedBy, ...x }) => ({ ...x, createdBy: { name: createdBy?.name || "" }, edited: (history || []).some((h) => h.action === "update") }));
    const strip = ({ createdBy, updatedBy, history, ...x }) => ({ ...x, history: safeHistory(history, me), ...(me.member ? { createdBy, updatedBy } : {}) });
    calc.items = calc.items.map(strip);
    // বাইরের মানুষের জন্য ফোন নম্বর লুকানো
    calc.pledges = calc.pledges.map(({ phone, ...p }) => ({ ...strip(p), ...(me.member ? { phone } : {}) }));
    // ক্যাশ মেলানোর রেকর্ড শুধু টিম দেখে
    const checks = me.member ? (Array.isArray(event.cashChecks) ? event.cashChecks : []).slice(-60).reverse() : undefined;
    return { event: publicEvent(event, me), me, ...calc, cashChecks: checks, pending, recent, sources: SOURCES, at: new Date() };
};

// ---------- একজনের হাতের টাকার বিবরণী ও ক্যাশ মেলানো ----------
/** বিবরণীর এক লাইনের নাম (ছবি/PDF-এ যেমন দেখাবে)। */
const lineTitle = (e, name) => {
  switch (e.kind) {
    // আয়: কে দিলেন · কোন ধরনের (প্রণামী/অনুদান/চাঁদা…), যাতে বিবরণীতে বোঝা যায়
    case "income": return [e.party || e.sourceLabel, SOURCES[e.source] || "আয়"].filter(Boolean).join(" · ");
    case "refund": return `${e.party || ""} অগ্রিম ফেরত`.trim();
    case "expense": return [e.category || "খরচ", e.party].filter(Boolean).join(" · ");
    case "advance": return `${e.party}-কে অগ্রিম`;
    case "out": return `${e.party}-এ পাঠানো`;
    case "credit": return `বাকিতে আনা: ${[e.category, e.party].filter(Boolean).join(" · ")}`;
    case "settle": return `${e.party}-এর বাকি শোধ`;
    case "return": return `ফেরত: ${[e.category, e.party].filter(Boolean).join(" · ")}`;
    case "handover": return e.holder === name ? `${e.toHolder}-কে দিলেন` : `${e.holder}-এর কাছ থেকে পেলেন`;
    default: return e.kind;
  }
};
/**
 * একজনের (ম্যানেজার, সহকারী বা অন্য কেউ) হাতে কোন টাকা এলো, কোথায় গেল, প্রতিটি লাইনের পর হাতে কত।
 * entries = অনুমোদিত সব লেনদেন (প্রণামীর জমাসহ)। হিসাব computeTotals-এর "কার হাতে কত"-র সাথে হুবহু মেলে।
 */
const buildStatement = (event, entries, rawName) => {
  const name = s(rawName, 120);
  const rows = [];
  let bal = 0;
  const add = (r) => {
    bal = Math.round((bal + r.in - r.out) * 100) / 100;
    rows.push({ ...r, balance: bal });
  };
  if (Number(event.openingBalance) && (s(event.openingHolder, 120) || "নির্দিষ্ট নয়") === name) add({ date: event.startDate || "", kind: "opening", title: "শুরুর জমা", in: Number(event.openingBalance), out: 0 });
  // তারিখ, তারপর আইডি (আইডিতে লেখার সময় ও ক্রম থাকে; শিটে সময় শুধু সেকেন্ড পর্যন্ত, তাই ক্রম দুই উৎসেই এক রাখতে আইডি)
  const sorted = entries.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a._id).localeCompare(String(b._id)));
  const sum = { received: 0, spent: 0, given: 0, taken: 0, credit: 0 };
  for (const e of sorted) {
    const a = Number(e.amount) || 0;
    const holder = e.holder || "নির্দিষ্ট নয়";
    const base = { _id: e._id, date: e.date, at: e.createdAt || null, kind: e.kind, title: lineTitle(e, name), note: e.note || "", linked: Boolean(e.linked) };
    if (e.kind === "handover") {
      if (holder === name) { sum.given += a; add({ ...base, in: 0, out: a }); }
      else if (e.toHolder === name) { sum.taken += a; add({ ...base, in: a, out: 0 }); }
      continue;
    }
    if (holder !== name) continue;
    if (e.kind === "income" || e.kind === "refund") { sum.received += a; add({ ...base, in: a, out: 0 }); }
    else if (e.kind === "return") { if (e.advanceId) add({ ...base, in: 0, out: 0, info: "অগ্রিমে ফেরত", amount: a }); else { sum.spent -= a; add({ ...base, in: a, out: 0 }); } }
    else if (e.kind === "credit") { sum.credit += a; add({ ...base, in: 0, out: 0, info: `বাকি ${a}`, amount: a }); }
    else if (e.kind === "expense" && e.advanceId) add({ ...base, in: 0, out: 0, info: "অগ্রিমের টাকা থেকে", amount: a });
    else { sum.spent += a; add({ ...base, in: 0, out: a }); }
  }
  const checks = (Array.isArray(event.cashChecks) ? event.cashChecks : []).filter((c) => c.holder === name).slice(-20).reverse();
  return {
    event: { _id: event._id, title: event.title, place: event.place || "", startDate: event.startDate || "", endDate: event.endDate || "" },
    holder: name,
    rows,
    summary: { ...sum, balance: bal, count: rows.length },
    checks,
    at: new Date(),
  };
};
/** বিবরণী কে দেখবেন: ম্যানেজার সবারটা, সহকারী শুধু নিজেরটা। */
const statementAccess = (me, user, name) => {
  if (!user) throw createHttpError(401, "লগইন করা প্রয়োজন");
  if (!me.member && !me.former) throw createHttpError(403, "শুধু এই তহবিলের টিম হিসাবের বিবরণী দেখতে পারেন");
  if (!s(name, 120)) throw createHttpError(400, "কার বিবরণী, নাম দিন");
  if (!me.manager && s(name, 120) !== (user.name || user.email || "")) throw createHttpError(403, "সহকারী শুধু নিজের হাতের টাকার বিবরণী দেখতে পারেন");
};

/** অনুমোদিত সব লেনদেন, যুক্ত প্রণামীর জমাসহ। */
const approvedWithLinked = async (event) => {
  const [entries, linked] = await Promise.all([Entries.find({ eventId: event._id, status: "approved", ...LIVE }).toArray(), linkedPronami(event)]);
  return entries.concat(linked.entries);
};

/** GET /funds/:id/statement?holder=নাম */
const statement = async (req, res, next) => {
  try {
    const { event, me } = await needView(req);
    statementAccess(me, req.user, req.query.holder);
    res.send({ success: true, payload: buildStatement(event, await approvedWithLinked(event), req.query.holder) });
  } catch (e) {
    next(e);
  }
};

/**
 * POST /funds/:id/cash-checks { holder, counted, note } — ম্যানেজার যেকোনো সময় একজনের হাতের নগদ গুনে মেলান।
 * হিসাবের সাথে না মিললে পার্থক্য লেখা থাকে; টাকার হিসাব নিজে থেকে বদলায় না (দরকার হলে আলাদা লেনদেন লিখবেন)।
 */
const cashCheck = async (req, res, next) => {
  try {
    const { event } = await needManager(req);
    const holder = s(req.body?.holder, 120);
    if (!holder) throw createHttpError(400, "কার হাতের টাকা মেলানো হলো, নাম দিন");
    const counted = money(req.body?.counted);
    if (Number.isNaN(counted)) throw createHttpError(400, "গুনে কত টাকা পাওয়া গেল, সঠিক অঙ্ক লিখুন");
    const st = buildStatement(event, await approvedWithLinked(event), holder);
    const expected = st.summary.balance;
    const check = {
      _id: new ObjectId(),
      holder,
      expected,
      counted,
      diff: Math.round((counted - expected) * 100) / 100,
      note: s(req.body?.note, 500),
      by: who(req),
      at: new Date(),
    };
    const note = check.diff === 0 ? `${holder}: হিসাব মিলেছে (${counted})` : `${holder}: হিসাবে ${expected}, গুনে ${counted} (পার্থক্য ${check.diff})`;
    await Events.updateOne({ _id: event._id }, { $push: { cashChecks: { $each: [check], $slice: -120 }, history: trace(req, "cash-check", [], note) } });
    res.status(201).send({ success: true, payload: check });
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
    via: "",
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
      const p = e.pledgeId && (await Pledges.findOne({ _id: e.pledgeId, eventId: event._id, ...LIVE }));
      if (!p) {
        const linked = event.campaignId && (await Cada.findOne({ _id: e.pledgeId, campaignId: event.campaignId }));
        if (linked) throw createHttpError(400, "প্রণামীর জমা “চাঁদা” পাতায় নামের পাশের “জমা” দিয়ে লিখুন; সব জায়গায় নিজে থেকে হালনাগাদ হবে");
        throw createHttpError(400, "ধার্য চাঁদার তালিকায় নামটি পাওয়া যায়নি");
      }
      e.source = "chada";
      if (!e.party) e.party = p.name;
    }
  }
  if (kind === "credit" || kind === "settle") {
    e.party = e.party.replace(/\s+/g, " ");
    if (!e.party) throw createHttpError(400, kind === "credit" ? "কোন দোকান থেকে বাকিতে আনা হলো, দোকানের নাম লিখুন" : "কোন দোকানের বাকি শোধ হলো, দোকান বাছুন");
  }
  if (kind === "credit") e.via = s(b.via, 120);
  if (kind === "expense" || kind === "advance" || kind === "credit" || kind === "return") {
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
  if ((kind === "expense" || kind === "refund" || kind === "return") && b.advanceId) {
    e.advanceId = oid(b.advanceId);
    const a = e.advanceId && (await Entries.findOne({ _id: e.advanceId, eventId: event._id, kind: "advance", status: { $ne: "rejected" }, ...LIVE }));
    if (!a) throw createHttpError(400, "অগ্রিমটি পাওয়া যায়নি");
    if (kind === "refund" && !e.party) e.party = a.party;
  }
  if (kind === "refund" && !e.advanceId) throw createHttpError(400, "কোন অগ্রিমের ফেরত, তা বাছুন");
  if (kind === "return" && !e.itemId && !e.category) throw createHttpError(400, "কোন জিনিস ফেরত দিলেন, খাত বাছুন");
  if (kind === "settle") {
    // যত বাকি, তার বেশি শোধ নয় (অপেক্ষমাণ শোধও ধরা হয়, যাতে একই বাকি দুবার শোধ না হয়)
    const key = shopKey(e.party);
    const self = oid(String(b._id || ""));
    const rows = await Entries.find({ eventId: event._id, kind: { $in: ["credit", "settle"] }, status: { $ne: "rejected" }, ...LIVE }, { projection: { kind: 1, party: 1, amount: 1, status: 1 } }).toArray();
    let due = 0;
    let found = false;
    for (const r of rows) {
      if (shopKey(r.party) !== key || (self && String(r._id) === String(self))) continue;
      if (r.kind === "credit" && r.status === "approved") {
        due += Number(r.amount) || 0;
        found = true;
      } else if (r.kind === "settle") due -= Number(r.amount) || 0;
    }
    due = Math.round(due * 100) / 100;
    if (!found) throw createHttpError(400, `“${e.party}” দোকানে অনুমোদিত কোনো বাকি নেই`);
    if (e.amount > due + 0.001) throw createHttpError(400, due > 0 ? `“${e.party}” দোকানে বাকি ${due} টাকা; এর বেশি শোধ লেখা যায় না` : `“${e.party}” দোকানের সব বাকি শোধ হয়ে গেছে (বা শোধ অনুমোদনের অপেক্ষায়)`);
    const first = rows.find((r) => r.kind === "credit" && shopKey(r.party) === key);
    if (first) e.party = first.party.replace(/\s+/g, " ").trim();
  }
  if ((kind === "advance" || kind === "out") && !e.party) throw createHttpError(400, kind === "advance" ? "কাকে অগ্রিম দেওয়া হলো, নাম লিখুন" : "কোথায় পাঠানো হলো, লিখুন");
  return e;
};

const listEntries = async (req, res, next) => {
  try {
    const { event, me } = await needView(req);
    const f = { eventId: event._id, ...LIVE };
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
      const [linked, own] = await Promise.all([linkedPronami(event), Entries.find(f).sort({ date: -1, createdAt: -1 }).limit(5000).toArray()]);
      const extra = linked.entries.filter(
        (x) => (!f.pledgeId || String(x.pledgeId) === String(f.pledgeId)) && (!hq || x.holder === hq) && (!rx || rx.test(x.party) || rx.test(x.holder) || rx.test(x.note)),
      );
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
  const entry = await Entries.findOne({ _id: id, eventId: event._id, ...LIVE });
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
    const targets = await Entries.find({ eventId: event._id, _id: { $in: ids }, status: { $ne: set.status }, ...LIVE }, { projection: { status: 1 } }).toArray();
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
/** তৈরি ফর্দে একই জিনিস চেনার চাবি: বন্ধনীর অংশ, বানানভেদ (চাউল/চাল, ডাউল/ডাল) ও যতিচিহ্ন বাদ।
 *  "আতপ চাল (ভোগ)" আর "আতপ চাল" একই জিনিস। ফ্রন্টেন্ডেও একই নিয়ম (src/lib/readyLists.js → nameKey)। */
const nameKey = (n) => {
  const raw = String(n || "").toLowerCase().trim();
  const k = raw.replace(/\([^)]*\)/g, " ").replace(/চাউল/g, "চাল").replace(/ডাউল/g, "ডাল").replace(/[\s\-–,.।/]+/g, " ").trim();
  return k || raw;
};
// একই জিনিসের অন্য নাম (catalogOne.js → alias): নতুন যোগের সময়ও "আগে থেকেই আছে" ধরা পড়ে
const CATALOG_ALIAS = Object.fromEntries(Object.entries(require("./catalogOne").alias || {}).map(([a, b]) => [nameKey(a), nameKey(b)]));
// চাবি → ঠিক নাম (যেমন "বাতাসা"), এক করার সময় অন্য নামে থাকা জিনিসের নাম বদলাতে
const CATALOG_NAME = Object.fromEntries(Object.values(require("./catalogOne").alias || {}).map((b) => [nameKey(b), b]));
const catKey = (n) => {
  let k = nameKey(n);
  for (let i = 0; i < 4 && CATALOG_ALIAS[k]; i += 1) k = CATALOG_ALIAS[k];
  return k;
};
const readItem = (b) => {
  const name = s(b.name, 120);
  if (!name) throw createHttpError(400, "খাতের নাম দিন");
  const qty = b.qty === "" || b.qty === undefined || b.qty === null ? null : money(b.qty);
  const unitPrice = b.unitPrice === "" || b.unitPrice === undefined || b.unitPrice === null ? null : money(b.unitPrice);
  let budget = b.budget === "" || b.budget === undefined || b.budget === null ? null : money(b.budget);
  if ([qty, unitPrice, budget].some((v) => Number.isNaN(v))) throw createHttpError(400, "সংখ্যা সঠিক নয়");
  // বাজেট নিজে থেকে বসে না (ডিফল্ট ০); ম্যানেজার চাইলে নিজে লিখবেন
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
      // একক না দিলে নাম দেখে স্বাভাবিক একক (ডাব নারকেল → টি, ময়দা → কেজি)
      if (b.unit === undefined && !it.unit) it.unit = guessUnit(it.name);
      const dup = have.find((x) => sameName(x.name, it.name)) || docs.find((x) => sameName(x.name, it.name));
      if (dup) return skipped.push({ name: it.name, group: dup.group || GENERAL });
      docs.push({ eventId: event._id, ...it, createdBy: who(req), createdAt: new Date(), history: [trace(req, "create")] });
    });
    if (single && skipped.length) throw createHttpError(409, `"${skipped[0].name}" ফর্দে আগে থেকেই আছে (${skipped[0].group})`);
    if (docs.length) await Items.insertMany(docs);
    // নতুন নাম নিজে থেকে সাজেশনে যোগ হয় (পরের বার টাইপ করতে হবে না); আলাদা করে তালিকা সামলাতে হয় না
    if (docs.length && req.body?.saveToCatalog !== false) {
      await ensureSeed();
      await addToCatalog(req, docs.map((d) => ({ group: d.group, name: d.name, unit: d.unit, qty: d.qty, price: d.qty && d.unitPrice ? d.unitPrice * d.qty : d.budget })), { quiet: true });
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
    const used = await Entries.countDocuments({ itemId: old._id, status: { $ne: "rejected" }, ...LIVE });
    if (used && !isAdmin(req)) throw createHttpError(409, `এই খাতে ${bnYear(used)}টি লেনদেন লেখা আছে, তাই সরানো যায় না`);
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
    await Catalog.insertMany(seed.rows.map(([group, name, qty, unit, price], order) => ({ list: seed.list, group, name, qty, unit: unit || guessUnit(name), price, order, createdBy: { name: "শুরুর সাজেশন", email: "" }, createdAt: now })));
  }
  await topUpCatalog();
  seeded = true;
};
/** তৈরি ফর্দে নতুন জিনিস ও বানান ঠিক করা, একবারই (শুধু যোগ ও নির্দিষ্ট নামের বানান; আর কিছু বদলায় না)। */
const Meta = db.collection("fundMeta");
const MIGRATIONS = [require("./catalogMore"), require("./catalogMore2")];
const topUpCatalog = async () => {
  for (const more of MIGRATIONS) await runCatalogMigration(more);
  await mergeCatalog(require("./catalogOne"));
};
/**
 * সব তালিকা এক ফর্দে, প্রতিটি জিনিস একবার (catalogOne.js দেখুন)। একবারই চলে।
 * একই চাবির কয়েকটি থাকলে: বন্ধনী ছাড়া নামেরটি থাকে (না থাকলে পুরনো দুর্গাপূজা তালিকার আগেরটি, বন্ধনী বাদ দিয়ে), বাকিগুলো সরে।
 */
const mergeCatalog = async (more) => {
  if (await Meta.findOne({ _id: more.version })) return;
  const by = { name: "তৈরি ফর্দ এক করা", email: "" };
  const now = new Date();
  for (const [from, to] of Object.entries(more.groupRename || {})) {
    await Catalog.updateMany({ group: from }, { $set: { group: to } });
  }
  const all = await Catalog.find({}, { projection: { list: 1, name: 1, group: 1, order: 1 } }).toArray();
  all.sort((a, b) => (a.list === more.fromList || a.list === DEFAULT_LIST ? 0 : 1) - (b.list === more.fromList || b.list === DEFAULT_LIST ? 0 : 1) || (Number(a.order) || 0) - (Number(b.order) || 0));
  const keyOf = catKey;
  const groups = new Map();
  all.forEach((x) => {
    const k = keyOf(x.name);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  });
  const gone = [];
  const renames = [];
  for (const [k, list] of groups) {
    if (list.length < 2) {
      // একাই আছে, কিন্তু অন্য নামে (যেমন শুধু "হরির লুটের বাতাসা"): ঠিক নামে
      const x = list[0];
      if (CATALOG_NAME[k] && x.name !== CATALOG_NAME[k]) renames.push({ _id: x._id, from: x.name, to: CATALOG_NAME[k] });
      continue;
    }
    const plain = (x) => !/[()]/.test(x.name);
    const keep = list.find((x) => nameKey(x.name) === k && plain(x)) || list.find((x) => nameKey(x.name) === k) || list.find(plain) || list[0];
    list.forEach((x) => x !== keep && gone.push(x._id));
    const clean = nameKey(keep.name) !== k && CATALOG_NAME[k] ? CATALOG_NAME[k] : keep.name.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
    if (clean && clean !== keep.name) renames.push({ _id: keep._id, from: keep.name, to: clean });
  }
  if (gone.length) await Catalog.deleteMany({ _id: { $in: gone } });
  for (const r of renames) {
    await Catalog.updateOne({ _id: r._id }, { $set: { name: r.to }, $push: { history: { at: now, by, action: "update", changes: [{ field: "name", label: "নাম", from: r.from, to: r.to }] } } });
  }
  await Catalog.updateMany({ list: { $ne: DEFAULT_LIST } }, { $set: { list: DEFAULT_LIST } });
  let order = all.reduce((m, x) => Math.max(m, Number(x.order) || 0), 0);
  const docs = [];
  (more.groups || []).forEach(([group, names]) => {
    names.split("|").forEach((name) => {
      const k = keyOf(name);
      if (!name || groups.has(k)) return;
      groups.set(k, []);
      docs.push({ list: DEFAULT_LIST, group, name: CATALOG_NAME[k] || name, qty: null, unit: guessUnit(name), price: null, order: ++order, createdBy: by, createdAt: now });
    });
  });
  // নির্দিষ্ট জিনিস নির্দিষ্ট দলে (যেমন সব সবজি "সবজি বাজার"-এ); না থাকলে সেই দলে নতুন
  const moveTo = new Map();
  Object.entries(more.move || {}).forEach(([group, names]) => names.split("|").forEach((name) => name && moveTo.set(keyOf(name), { group, name })));
  for (const [k, m] of moveTo) {
    if (groups.has(k)) continue;
    groups.set(k, []);
    docs.push({ list: DEFAULT_LIST, group: m.group, name: m.name, qty: null, unit: guessUnit(m.name), price: null, order: ++order, createdBy: by, createdAt: now });
  }
  if (docs.length) await Catalog.insertMany(docs);
  const ops = [];
  if (moveTo.size) {
    const now2 = await Catalog.find({}, { projection: { name: 1, group: 1 } }).toArray();
    now2.forEach((x) => {
      const m = moveTo.get(keyOf(x.name));
      if (m && m.group !== x.group) ops.push({ updateOne: { filter: { _id: x._id }, update: { $set: { group: m.group } } } });
    });
    if (ops.length) await Catalog.bulkWrite(ops);
  }
  await Meta.updateOne({ _id: more.version }, { $set: { at: now, added: docs.length, removed: gone.length, renamed: renames.length, moved: ops.length } }, { upsert: true });
};
const runCatalogMigration = async (more) => {
  if (await Meta.findOne({ _id: more.version })) return;
  const by = { name: "তৈরি ফর্দ হালনাগাদ", email: "" };
  const now = new Date();
  const key = (x) => String(x).trim().toLowerCase();
  for (const [from, to] of Object.entries(more.rename || {})) {
    if (await Catalog.findOne({ list: DEFAULT_LIST, name: to })) continue;
    await Catalog.updateMany({ list: DEFAULT_LIST, name: from }, { $set: { name: to }, $push: { history: { at: now, by, action: "update", changes: [{ field: "name", label: "নাম", from, to }] } } });
  }
  for (const [from, to] of Object.entries(more.groupRename || {})) {
    await Catalog.updateMany({ list: DEFAULT_LIST, group: from }, { $set: { group: to }, $push: { history: { at: now, by, action: "update", changes: [{ field: "group", label: "দল", from, to }] } } });
  }
  const have = await Catalog.find({ list: DEFAULT_LIST }, { projection: { name: 1, group: 1, order: 1 } }).toArray();
  const names = new Set(have.map((x) => key(x.name)));
  let order = have.reduce((m, x) => Math.max(m, Number(x.order) || 0), 0);
  const docs = [];
  const push = (group, name) => {
    if (names.has(key(name))) return;
    names.add(key(name));
    docs.push({ list: DEFAULT_LIST, group, name, qty: null, unit: guessUnit(name), price: null, order: ++order, createdBy: by, createdAt: now });
  };
  // এক নামে কয়েকটি জিনিস → আলাদা আলাদা (একই দলে), যুক্ত নামটি সাজেশন থেকে সরে
  const gone = [];
  for (const [from, parts] of Object.entries(more.split || {})) {
    const row = have.find((x) => x.name === from);
    if (!row) continue;
    parts.forEach((n) => push(row.group || GENERAL, n));
    gone.push(row._id);
  }
  (more.rows || []).forEach(([group, name]) => push(group, name));
  if (docs.length) await Catalog.insertMany(docs);
  if (gone.length) await Catalog.deleteMany({ _id: { $in: gone } });
  await Meta.updateOne({ _id: more.version }, { $set: { at: now, added: docs.length, split: gone.length } }, { upsert: true });
};
/** তালিকায় যোগ করতে পারেন: সাইটের অ্যাডমিন বা কোনো তহবিলের টিমের যে কেউ। বদলাতে/সরাতে: অ্যাডমিন বা কোনো তহবিলের ম্যানেজার। */
const catalogRole = async (req) => {
  if (!req.user) throw createHttpError(401, "লগইন করা প্রয়োজন");
  if (req.user.role === "admin") return { add: true, edit: true, manage: true };
  const e = req.user.email.toLowerCase();
  // শুধু চলমান (মুছে ফেলা নয়, শেষ হয়নি) কোনো তহবিলের টিমে থাকলে নতুন নাম যোগ করা যায়।
  // তৈরি ফর্দ সব তহবিলের জন্য একটাই, তাই বদলানো/সরানো শুধু সুপার অ্যাডমিনের কাজ।
  const mine = await Events.find({ $or: [{ "managers.email": e }, { "assistants.email": e }], deleted: { $ne: true }, purged: { $ne: true } }, { projection: { endDate: 1, status: 1, managers: 1 } }).toArray();
  const live = mine.filter((x) => !isOver(x) && x.status !== "closed");
  return { add: live.length > 0, edit: false, manage: live.some((x) => (x.managers || []).some((p) => p.email === e)) };
};
const readCatalog = (b) => {
  const name = s(b.name, 120);
  if (!name) throw createHttpError(400, "জিনিসের নাম দিন");
  const qty = b.qty === "" || b.qty === undefined || b.qty === null ? null : money(b.qty);
  const price = b.price === "" || b.price === undefined || b.price === null ? null : money(b.price);
  if (Number.isNaN(qty) || Number.isNaN(price)) throw createHttpError(400, "সংখ্যা সঠিক নয়");
  // তৈরি ফর্দ একটাই (আগের আলাদা তালিকা আর নেই)
  return { list: DEFAULT_LIST, group: s(b.group, 80) || GENERAL, name, unit: s(b.unit, 30), qty, price };
};
const addToCatalog = async (req, list, { quiet = false } = {}) => {
  const rows = list.map(readCatalog);
  const have = await Catalog.find({}, { projection: { list: 1, name: 1, group: 1, order: 1 } }).toArray();
  const maxOrder = have.reduce((m, x) => Math.max(m, Number(x.order) || 0), 0);
  const docs = [];
  const skipped = [];
  rows.forEach((r, i) => {
    // একই জিনিস দুইবার নয়, অন্য দলে হলেও না ("আতপ চাল (পায়েস)" ≈ "আতপ চাল")
    const dup = have.find((x) => catKey(x.name) === catKey(r.name)) || docs.find((x) => catKey(x.name) === catKey(r.name));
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
    const [items, can] = await Promise.all([Catalog.find({}, { projection: { group: 1, name: 1, unit: 1, qty: 1, price: 1, order: 1 } }).sort({ order: 1 }).limit(6000).toArray(), catalogRole(req)]);
    const lists = [DEFAULT_LIST];
    // একক ফাঁকা থাকলে নাম দেখে স্বাভাবিক একক; নিয়মগুলো ফ্রন্টেন্ডেও যায় (নতুন লেখা নামের জন্য)
    const rows = items.map((i) => (i.unit ? i : { ...i, unit: guessUnit(i.name) }));
    res.send({ success: true, payload: { lists, items: rows, can, note: seed.note, unitRules: UNIT_RULES } });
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
  if (!can.edit) throw createHttpError(403, "তৈরি ফর্দ বদলাতে পারেন শুধু সুপার অ্যাডমিন");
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
      const others = await Catalog.find({ _id: { $ne: old._id } }, { projection: { name: 1, group: 1 } }).toArray();
      const dup = others.find((x) => catKey(x.name) === catKey(set.name));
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
    if (!(await catalogRole(req)).edit) throw createHttpError(403, "তৈরি ফর্দ বদলাতে পারেন শুধু সুপার অ্যাডমিন");
    const list = DEFAULT_LIST;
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
    if (!(await catalogRole(req)).manage) throw createHttpError(403, "শুধু অ্যাডমিন বা চলমান তহবিলের ম্যানেজার খুঁজতে পারেন");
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
    // প্রণামীর তালিকা যুক্ত থাকলে নামগুলো সেখানেই যায়: প্রণামী পাতা, তহবিল, সবখানে একই তালিকা
    if (event.campaignId) {
      const r = await addToPronami(req, event.campaignId, list.map(readPledge));
      return res.status(201).send({ success: true, payload: r.docs, skipped: r.skipped });
    }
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
    if (event.campaignId && id && (await Cada.findOne({ _id: id, campaignId: event.campaignId }, { projection: { _id: 1 } }))) return res.send({ success: true, payload: await editPronami(req, event, id) });
    const old = id && (await Pledges.findOne({ _id: id, eventId: event._id, ...LIVE }));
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
// ---------- প্রণামী: তহবিল ও প্রণামীর পাতা একই তালিকা ----------
/**
 * তহবিলের সাথে প্রণামীর তালিকা যুক্ত থাকলে ধার্য, জমা, সংশোধন সব প্রণামীর তালিকায় (cadas / cadaPayments) লেখা হয়।
 * ফলে ম্যানেজার এক জায়গায় লিখলেই তহবিলের আয়, চাঁদার তালিকা আর প্রণামীর পাতা নিজে থেকে মিলে যায়।
 */
const Pronami = require("../../Controller/Cada/campaigns");
const ledger = require("../../Controller/Cada/cadaLedger");
const nameRx = (n) => new RegExp(`^${escRx(n)}$`, "i");

const addToPronami = async (req, campaignId, rows) => {
  await Pronami.assertOpen(campaignId);
  const have = await Cada.find({ campaignId }, { projection: { name: 1 } }).toArray();
  const docs = [];
  const skipped = [];
  const now = new Date();
  for (const r of rows) {
    if (have.some((x) => sameName(x.name, r.name)) || docs.some((x) => sameName(x.name, r.name))) {
      skipped.push({ name: r.name });
      continue;
    }
    docs.push({ campaignId, name: r.name, fixedTk: r.amount || 0, paidTk: 0, group: r.group || "", phone: r.phone || "", note: r.note || "", createdAt: now, createdBy: req.user.email });
  }
  if (docs.length) await Cada.insertMany(docs);
  return { docs, skipped };
};

const editPronami = async (req, event, id) => {
  await Pronami.assertOpen(event.campaignId);
  const old = await Cada.findOne({ _id: id, campaignId: event.campaignId });
  const b = req.body || {};
  const set = readPledge({ name: old.name, amount: old.fixedTk, group: old.group, phone: old.phone, note: old.note, ...b });
  if (!sameName(set.name, old.name) && (await Cada.findOne({ campaignId: event.campaignId, _id: { $ne: id }, name: nameRx(set.name) }))) throw createHttpError(409, `${set.name} নামটি তালিকায় আগেই আছে`);
  await Cada.updateOne({ _id: id }, { $set: { name: set.name, fixedTk: set.amount, group: set.group, phone: set.phone, note: set.note, updatedAt: new Date(), updatedBy: req.user.email } });
  return { _id: id, ...set };
};

/**
 * POST /funds/:id/pledges/:pid/pay { amount, minus, note, date } — প্রণামী জমা (একজন বারবার দিতে পারেন)।
 * minus: true হলে ভুল জমা সংশোধন (বিয়োগ), শুধু ম্যানেজার; জমা কখনো শূন্যের নিচে যায় না।
 */
const payPledge = async (req, res, next) => {
  try {
    const { event, me } = await needMember(req);
    if (!event.campaignId) throw createHttpError(400, "এই তহবিলে প্রণামীর তালিকা যুক্ত নেই; “জমা” দিয়ে আয়ের এন্ট্রি লিখুন");
    const id = oid(req.params.pid);
    const cada = id && (await Cada.findOne({ _id: id, campaignId: event.campaignId }));
    if (!cada) throw createHttpError(404, "নামটি পাওয়া যায়নি");
    await Pronami.assertOpen(event.campaignId);
    const amount = money(req.body?.amount);
    if (!(amount > 0)) throw createHttpError(400, "টাকার পরিমাণ সঠিক নয়");
    const minus = req.body?.minus === true;
    if (minus && !me.manager) throw createHttpError(403, "জমা থেকে বিয়োগ (সংশোধন) শুধু ম্যানেজার করতে পারেন");
    const note = s(req.body?.note, 300) || (minus ? "সংশোধন (বিয়োগ)" : "");
    // টাকা কার হাতে: সহকারী নিজের হাতে নেন; ম্যানেজার যে কারো নাম দিতে পারেন
    const holder = (me.manager && s(req.body?.holder, 120)) || who(req).name;
    const tender = minus ? {} : ledger.readTender(req.body, amount);
    const snap = { ...(await ledger.holderSnapshot(event.campaignId, holder, minus ? -amount : amount, event)), ...tender };
    const p = await ledger.recordPayment({
      cadaId: id,
      amount: minus ? -amount : amount,
      note,
      date: ISO.test(req.body?.date) ? req.body.date : today(),
      addToIncome: false,
      category: "village",
      user: { email: req.user.email, name: req.user.name || req.user.email },
      extra: snap,
    });
    if (!minus) ledger.notify(p.name, p.amount);
    res.status(201).send({ success: true, payload: p });
  } catch (e) {
    next(e);
  }
};

/** GET /funds/:id/pledges/:pid/receipt?pay=ID — জমার রশিদ (টিম)। */
const pledgeReceipt = async (req, res, next) => {
  try {
    const { event } = await needMember(req);
    const id = oid(req.params.pid);
    if (!event.campaignId || !id || !(await Cada.findOne({ _id: id, campaignId: event.campaignId }, { projection: { _id: 1 } }))) throw createHttpError(404, "নামটি পাওয়া যায়নি");
    const r = await ledger.buildReceipt(id, oid(String(req.query.pay || "")));
    res.send({ success: true, payload: { ...r, event: event.title, place: event.place || r.place } });
  } catch (e) {
    next(e);
  }
};

/** PATCH /funds/:id/pledges/:pid/payments/:payId { holder } — জমা কার হাতে, তা বদল (ম্যানেজার)। */
const pledgePayHolder = async (req, res, next) => {
  try {
    const { event } = await needManager(req);
    const id = oid(req.params.pid);
    const payId = oid(req.params.payId);
    if (!event.campaignId || !id || !payId || !(await Cada.findOne({ _id: id, campaignId: event.campaignId }, { projection: { _id: 1 } }))) throw createHttpError(404, "জমাটি পাওয়া যায়নি");
    const p = await ledger.changeHolder({ cadaId: id, payId, holder: req.body?.holder, user: { email: req.user.email, name: req.user.name || req.user.email } });
    res.send({ success: true, payload: { _id: p._id, holder: p.holder } });
  } catch (e) {
    next(e);
  }
};

/** তহবিলের নাম থেকে প্রণামীর তালিকার নাম ও সাল ("দুর্গাপূজা ২০২৭" → "দুর্গাপূজা", 2027)। */
const splitTitle = (event) => {
  const en = String(event.title || "").replace(/[০-৯]/g, (d) => "০১২৩৪৫৬৭৮৯".indexOf(d));
  const m = en.match(/(20\d\d)\s*$/);
  const year = m ? Number(m[1]) : Number(String(event.startDate || "").slice(0, 4)) || Number(today().slice(0, 4));
  const name = (m ? String(event.title).slice(0, String(event.title).length - m[0].length) : String(event.title)).trim();
  return { name: name || "পূজা", year };
};

/**
 * POST /funds/:id/pronami — এই তহবিলের প্রণামীর তালিকা খোলা বা যুক্ত করা (ম্যানেজার)।
 *   { campaignId }                       একই বছরের, কোনো তহবিলে যুক্ত নয় এমন তালিকা যুক্ত করা (অন্য বছরের তালিকা কখনো নয়)
 *   { names: [...], copyFrom, copyAmounts } নতুন তালিকা: গ্রামবাসীর নাম বা আগের তালিকার নাম দিয়ে শুরু
 * তহবিলে আগে থেকে লেখা ধার্য নামগুলো (জমা না থাকলে) নতুন তালিকায় চলে যায়, যাতে দুই জায়গায় আলাদা তালিকা না থাকে।
 * প্রণামী পাতায় সবার জন্য দেখানো ঠিক করেন শুধু সুপার অ্যাডমিন (PATCH)।
 */
const linkPronami = async (req, res, next) => {
  try {
    const { event } = await needManager(req);
    if (event.campaignId) throw createHttpError(409, "এই তহবিলে আগেই প্রণামীর তালিকা যুক্ত আছে");
    const own = await Pledges.find({ eventId: event._id, ...LIVE }).toArray();
    const paidOwn = own.length ? await Entries.countDocuments({ eventId: event._id, pledgeId: { $in: own.map((p) => p._id) }, status: { $ne: "rejected" }, ...LIVE }) : 0;
    if (paidOwn) throw createHttpError(409, "এই তহবিলের চাঁদার তালিকায় জমা লেখা আছে, তাই প্রণামীর তালিকা যুক্ত করা যাবে না; আগের মতোই এখানে চলবে");
    const b = req.body || {};
    let campaign;
    if (b.campaignId) {
      campaign = oid(String(b.campaignId)) && (await Campaigns.findOne({ _id: oid(String(b.campaignId)) }));
      if (!campaign) throw createHttpError(404, "প্রণামীর তালিকাটি পাওয়া যায়নি");
      // আগের বছরের তালিকা কখনো যুক্ত হয় না: এখানে লিখলে সেই বছরের হিসাব বদলে যেত। আগের নাম লাগলে copyFrom দিন।
      const year = splitTitle(event).year;
      if (Number(campaign.year) !== year) throw createHttpError(409, `“${Pronami.titleOf(campaign)}” অন্য বছরের তালিকা; যুক্ত করা যাবে না। নতুন তালিকা খুলে সেখান থেকে নাম ও ধার্য আনুন (জমা শূন্য থেকে শুরু হবে)`);
      if (campaign.status === "closed") throw createHttpError(409, "বন্ধ তালিকা যুক্ত করা যাবে না");
      const taken = await Events.findOne({ campaignId: campaign._id, _id: { $ne: event._id }, purged: { $ne: true }, deleted: { $ne: true } }, { projection: { title: 1 } });
      if (taken) throw createHttpError(409, `এই তালিকা “${taken.title}” তহবিলে যুক্ত আছে`);
    } else {
      await Pronami.ensureCampaigns();
      const fields = Pronami.readFields({ ...splitTitle(event), ...(b.name ? { name: b.name } : {}), ...(b.year ? { year: b.year } : {}) });
      const dup = await Campaigns.findOne({ name: nameRx(fields.name), year: fields.year });
      if (dup) {
        const taken = await Events.findOne({ campaignId: dup._id, purged: { $ne: true }, deleted: { $ne: true } }, { projection: { title: 1 } });
        if (taken) throw createHttpError(409, `“${Pronami.titleOf(dup)}” তালিকাটি “${taken.title}” তহবিলে যুক্ত আছে; অন্য নাম বা সাল দিন`);
        campaign = dup; // একই নাম ও সালের খালি/আলাদা তালিকা থাকলে সেটিই যুক্ত হয়
      } else {
        const admin = isAdmin(req);
        const doc = { note: "", status: "active", ...fields, published: admin && b.published !== false, current: false, createdAt: new Date(), createdBy: req.user.email, fundId: event._id };
        const r = await Campaigns.insertOne(doc);
        campaign = { _id: r.insertedId, ...doc };
        if (admin && b.current) {
          await Campaigns.updateMany({ _id: { $ne: campaign._id } }, { $set: { current: false } });
          await Campaigns.updateOne({ _id: campaign._id }, { $set: { current: true } });
        }
      }
      // শুরুর নাম: তহবিলের নিজের ধার্য তালিকা, তারপর আগের তালিকা বা গ্রামবাসীর নাম
      const rows = own.map((p) => ({ name: p.name, amount: Number(p.amount) || 0, group: p.group, phone: p.phone, note: p.note }));
      if (b.copyFrom && oid(String(b.copyFrom))) {
        const prev = await Cada.find({ campaignId: oid(String(b.copyFrom)) }, { projection: { name: 1, fixedTk: 1, group: 1, phone: 1 } }).sort({ name: 1 }).limit(2000).toArray();
        rows.push(...prev.map((p) => ({ name: p.name, amount: b.copyAmounts ? Number(p.fixedTk) || 0 : 0, group: p.group || "", phone: p.phone || "" })));
      }
      for (const n of (Array.isArray(b.names) ? b.names : []).slice(0, 2000)) {
        const name = s(typeof n === "string" ? n : n?.name, 120);
        if (name) rows.push({ name, amount: money(typeof n === "object" ? n?.amount || 0 : 0) || 0 });
      }
      await addToPronami(req, campaign._id, rows);
    }
    if (own.length) await Pledges.updateMany({ _id: { $in: own.map((p) => p._id) } }, { $set: { ...gone(req), movedTo: campaign._id }, $push: { history: trace(req, "update", [], "প্রণামীর তালিকায় সরানো হয়েছে") } });
    await Events.updateOne({ _id: event._id }, { $set: { campaignId: campaign._id, updatedAt: new Date(), updatedBy: who(req) }, $push: { history: trace(req, "update", [{ field: "campaignId", label: LABELS.campaignId, from: "", to: Pronami.titleOf(campaign) }]) } });
    res.status(201).send({ success: true, payload: { _id: campaign._id, title: Pronami.titleOf(campaign) } });
  } catch (e) {
    next(e);
  }
};

/** PATCH /funds/:id/pronami { published, current } — প্রণামী পাতায় এই তহবিলের তালিকা দেখানো (শুধু সুপার অ্যাডমিন)। */
const pronamiShow = async (req, res, next) => {
  try {
    needAdmin(req);
    const event = await loadEvent(req);
    if (!event.campaignId) throw createHttpError(400, "আগে প্রণামীর তালিকা খুলুন");
    const set = {};
    if (req.body?.published !== undefined) set.published = Boolean(req.body.published);
    if (Object.keys(set).length) await Campaigns.updateOne({ _id: event.campaignId }, { $set: { ...set, updatedAt: new Date(), updatedBy: req.user.email } });
    if (req.body?.current === true) {
      await Campaigns.updateMany({ _id: { $ne: event.campaignId } }, { $set: { current: false } });
      await Campaigns.updateOne({ _id: event.campaignId }, { $set: { current: true, published: true } });
    }
    const c = await Campaigns.findOne({ _id: event.campaignId }, { projection: { published: 1, current: 1 } });
    res.send({ success: true, payload: { published: c.published !== false, current: Boolean(c.current) } });
  } catch (e) {
    next(e);
  }
};

/** DELETE /funds/:id/pronami — তালিকা আলাদা করা (তালিকা ও জমা প্রণামীর পাতায় থেকে যায়)। শুধু সুপার অ্যাডমিন। */
const unlinkPronami = async (req, res, next) => {
  try {
    needAdmin(req);
    const event = await loadEvent(req);
    if (!event.campaignId) return res.send({ success: true, payload: null });
    const c = await Campaigns.findOne({ _id: event.campaignId }, { projection: { name: 1, year: 1 } });
    await Events.updateOne({ _id: event._id }, { $set: { campaignId: null, updatedAt: new Date(), updatedBy: who(req) }, $push: { history: trace(req, "update", [{ field: "campaignId", label: LABELS.campaignId, from: Pronami.titleOf(c), to: "" }]) } });
    res.send({ success: true, payload: null });
  } catch (e) {
    next(e);
  }
};

// ---------- সুপার অ্যাডমিন: লুকানো, মুছে ফেলা ও ফিরিয়ে আনা ----------
// কিছুই ডেটাবেজ থেকে একেবারে মোছা হয় না: "মুছে ফেলা" চিহ্ন পড়ে, হিসাব থেকে বাদ যায়, ইতিহাসে থাকে, চাইলে ফিরিয়ে আনা যায়।
const gone = (req) => ({ deleted: true, deletedAt: new Date(), deletedBy: who(req) });
const back = { deleted: "", deletedAt: "", deletedBy: "" };

/** PATCH /funds/:id/hidden { hidden } — ইভেন্ট লুকানো/দেখানো। লুকানো ইভেন্ট সুপার অ্যাডমিন ছাড়া কেউ দেখেন না। */
const setHidden = async (req, res, next) => {
  try {
    needAdmin(req);
    const event = await loadEvent(req);
    const hidden = Boolean(req.body?.hidden);
    if (Boolean(event.hidden) === hidden) return res.send({ success: true, payload: { _id: event._id, hidden } });
    await Events.updateOne(
      { _id: event._id },
      { $set: { hidden, updatedAt: new Date(), updatedBy: who(req) }, $push: { history: trace(req, hidden ? "hide" : "unhide", [{ field: "hidden", label: "দেখা যায়", from: hidden ? "হ্যাঁ" : "না", to: hidden ? "না (লুকানো)" : "হ্যাঁ" }]) } },
    );
    res.send({ success: true, payload: { _id: event._id, hidden } });
  } catch (e) {
    next(e);
  }
};

/** DELETE /funds/:id — পুরো ইভেন্ট মুছে ফেলা (মুছে ফেলা তালিকায় যায়)। */
const removeEvent = async (req, res, next) => {
  try {
    needAdmin(req);
    const event = await loadEvent(req);
    if (!event.deleted) await Events.updateOne({ _id: event._id }, { $set: gone(req), $push: { history: trace(req, "delete", [], s(req.body?.reason, 300)) } });
    res.send({ success: true, payload: { _id: event._id } });
  } catch (e) {
    next(e);
  }
};

/** DELETE /funds/:id/entries/:eid — একটি লেনদেন মুছে ফেলা। */
const removeEntry = async (req, res, next) => {
  try {
    needAdmin(req);
    const event = await loadEvent(req);
    const entry = await loadEntry(req, event);
    if (entry.kind === "advance") {
      const kids = await Entries.countDocuments({ eventId: event._id, advanceId: entry._id, status: { $ne: "rejected" }, ...LIVE });
      if (kids) throw createHttpError(409, `এই অগ্রিম থেকে ${bnYear(kids)}টি খরচ/ফেরত লেখা আছে; আগে সেগুলো মুছুন`);
    }
    await Entries.updateOne({ _id: entry._id }, { $set: gone(req), $push: { history: trace(req, "delete", [], s(req.body?.reason, 300)) } });
    res.send({ success: true, payload: { _id: entry._id } });
  } catch (e) {
    next(e);
  }
};

/** DELETE /funds/:id/pledges/:pid — ধার্য চাঁদার তালিকা থেকে একটি নাম মুছে ফেলা (জমা দেওয়া টাকা আয়ে থেকে যায়)। */
const removePledge = async (req, res, next) => {
  try {
    needAdmin(req);
    const event = await loadEvent(req);
    const id = oid(req.params.pid);
    // প্রণামীর তালিকার নাম: জমা না থাকলে তবেই তালিকা থেকে সরানো যায় (টাকার হিসাব হারায় না)
    const linked = event.campaignId && id && (await Cada.findOne({ _id: id, campaignId: event.campaignId }));
    if (linked) {
      if (Number(linked.paidTk) > 0) throw createHttpError(409, `${linked.name}-এর জমা লেখা আছে; আগে জমা বিয়োগ করে শূন্য করুন, তারপর মুছুন`);
      await Cada.deleteOne({ _id: id });
      return res.send({ success: true, payload: { _id: id } });
    }
    const old = id && (await Pledges.findOne({ _id: id, eventId: event._id, ...LIVE }));
    if (!old) throw createHttpError(404, "নামটি পাওয়া যায়নি");
    await Pledges.updateOne({ _id: id }, { $set: gone(req), $push: { history: trace(req, "delete") } });
    res.send({ success: true, payload: { _id: id } });
  } catch (e) {
    next(e);
  }
};

/** GET /funds/trash — মুছে ফেলা ইভেন্টগুলো; GET /funds/:id/trash — এই ইভেন্টের মুছে ফেলা লেনদেন, খাত ও নাম। */
const trashEvents = async (req, res, next) => {
  try {
    needAdmin(req);
    const list = await Events.find({ deleted: true, purged: { $ne: true } }, { projection: { title: 1, deletedAt: 1, deletedBy: 1, startDate: 1 } }).sort({ deletedAt: -1 }).limit(200).toArray();
    res.send({ success: true, payload: list.map((e) => ({ kind: "event", _id: e._id, title: e.title, startDate: e.startDate, at: e.deletedAt, by: e.deletedBy?.name || "" })) });
  } catch (e) {
    next(e);
  }
};
const trash = async (req, res, next) => {
  try {
    needAdmin(req);
    const event = await loadEvent(req);
    const [entries, items, pledges] = await Promise.all([
      Entries.find({ eventId: event._id, deleted: true, purged: { $ne: true } }).sort({ deletedAt: -1 }).limit(500).toArray(),
      Items.find({ eventId: event._id, removed: true, purged: { $ne: true } }).sort({ removedAt: -1 }).limit(500).toArray(),
      Pledges.find({ eventId: event._id, deleted: true, purged: { $ne: true } }).sort({ deletedAt: -1 }).limit(500).toArray(),
    ]);
    res.send({
      success: true,
      payload: [
        ...entries.map((x) => ({ kind: "entry", _id: x._id, title: x.party || x.category || x.sourceLabel || "", type: x.kind, amount: x.amount, date: x.date, at: x.deletedAt, by: x.deletedBy?.name || "" })),
        ...items.map((x) => ({ kind: "item", _id: x._id, title: x.name, group: x.group || GENERAL, at: x.removedAt, by: x.removedBy?.name || "" })),
        ...pledges.map((x) => ({ kind: "pledge", _id: x._id, title: x.name, amount: x.amount, at: x.deletedAt, by: x.deletedBy?.name || "" })),
      ].sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0)),
    });
  } catch (e) {
    next(e);
  }
};

/** POST /funds/:id/restore { kind: "event" | "entry" | "item" | "pledge", rid } — মুছে ফেলা জিনিস ফিরিয়ে আনা। */
const restore = async (req, res, next) => {
  try {
    needAdmin(req);
    const event = await loadEvent(req);
    const kind = req.body?.kind || "event";
    const note = trace(req, "restore");
    if (kind === "event") {
      if (!event.deleted) return res.send({ success: true, payload: { _id: event._id } });
      await Events.updateOne({ _id: event._id }, { $unset: back, $push: { history: note } });
      return res.send({ success: true, payload: { _id: event._id } });
    }
    const rid = oid(String(req.body?.rid || ""));
    if (!rid) throw createHttpError(400, "অবৈধ আইডি");
    if (kind === "item") {
      const it = await Items.findOne({ _id: rid, eventId: event._id, removed: true, purged: { $ne: true } });
      if (!it) throw createHttpError(404, "খাতটি পাওয়া যায়নি");
      const dup = await Items.findOne({ eventId: event._id, removed: { $ne: true }, name: new RegExp(`^${escRx(it.name)}$`, "i") });
      if (dup) throw createHttpError(409, `"${it.name}" নামে আরেকটি খাত ফর্দে আছে, তাই ফিরিয়ে আনা যায় না`);
      await Items.updateOne({ _id: rid }, { $set: { removed: false }, $unset: { removedAt: "", removedBy: "" }, $push: { history: note } });
      return res.send({ success: true, payload: { _id: rid } });
    }
    const Col = kind === "entry" ? Entries : kind === "pledge" ? Pledges : null;
    if (!Col) throw createHttpError(400, "কী ফিরিয়ে আনবেন, বোঝা যায়নি");
    const doc = await Col.findOne({ _id: rid, eventId: event._id, deleted: true, purged: { $ne: true } });
    if (!doc) throw createHttpError(404, "মুছে ফেলা তালিকায় পাওয়া যায়নি");
    if (kind === "entry" && doc.advanceId && !(await Entries.findOne({ _id: doc.advanceId, ...LIVE }))) throw createHttpError(409, "যে অগ্রিম থেকে এই খরচ, সেটি মুছে ফেলা আছে; আগে সেটি ফিরিয়ে আনুন");
    await Col.updateOne({ _id: rid }, { $unset: back, $push: { history: note } });
    res.send({ success: true, payload: { _id: rid } });
  } catch (e) {
    next(e);
  }
};

/**
 * POST /funds/:id/purge { kind?: "event" | "entry" | "item" | "pledge", rid } — চিরতরে মুছে ফেলা।
 * ব্যবহারকারীর কাছে এটি স্থায়ীভাবে মুছে যাওয়া: কোথাও দেখা যায় না, ফেরানোও যায় না।
 * নিরাপত্তার জন্য ডেটাবেজে "purged" চিহ্নসহ থেকে যায় (Google Sheet ব্যাকআপেও), তাই ভুল হলে ডেভেলপার উদ্ধার করতে পারেন।
 */
const purge = async (req, res, next) => {
  try {
    needAdmin(req);
    const event = await loadEvent(req);
    const kind = req.body?.kind || "event";
    // চিরতরে মোছা: ডেটাবেজ থেকেই সরে যায়, আর ফেরানো যায় না (শুধু সুপার অ্যাডমিন)।
    if (kind === "event") {
      const q = { eventId: event._id };
      const [en, it, pl, pn] = await Promise.all([Entries.deleteMany(q), Items.deleteMany(q), Pledges.deleteMany(q), db.collection("fundPlan").deleteMany(q)]);
      await Events.deleteOne({ _id: event._id });
      return res.send({ success: true, payload: { _id: event._id, removed: { entries: en.deletedCount, items: it.deletedCount, pledges: pl.deletedCount, plan: pn.deletedCount } } });
    }
    const rid = oid(String(req.body?.rid || ""));
    if (!rid) throw createHttpError(400, "অবৈধ আইডি");
    const [Col, f] = kind === "item" ? [Items, { removed: true }] : kind === "entry" ? [Entries, { deleted: true }] : kind === "pledge" ? [Pledges, { deleted: true }] : [];
    if (!Col) throw createHttpError(400, "কী মুছবেন, বোঝা যায়নি");
    const r = await Col.deleteOne({ _id: rid, eventId: event._id, ...f });
    if (!r.deletedCount) throw createHttpError(404, "আগে “মুছে ফেলা” তালিকায় পাঠান, তারপর চিরতরে মুছুন");
    res.send({ success: true, payload: { _id: rid } });
  } catch (e) {
    next(e);
  }
};

module.exports = {
  // আয়োজন (plan.js) এর জন্য
  helpers: { isOpenPage, needView, needMember, loadEvent, s, money, oid, who, ISO, today, isOver, Events, db },
  listEvents, overview, listPayload, mapLinked, buildOverview, roleIn, canView, campaignOptions, campaignNames, fundForCampaign, holderCash, pledgeReceipt, pledgePayHolder, createEvent, updateEvent,
  listEntries, createEntry, updateEntry, review,
  createItem, updateItem, removeItem, renameGroup,
  catalog, catalogAdd, catalogEdit, catalogRemove, catalogGroup, findPeople,
  createPledge, updatePledge,
  setHidden, removeEvent, removeEntry, removePledge, trashEvents, trash, restore, purge,
  payPledge, linkPronami, pronamiShow, unlinkPronami,
  computeTotals,
  buildStatement,
  statementAccess,
  statement,
  cashCheck,
};
