/**
 * ডাটাবেজ (MongoDB) সাময়িক বন্ধ থাকলে Google Sheet-এর ব্যাকআপ থেকে শুধু দেখার সুযোগ।
 *
 * - শুধু পড়া (GET): তহবিলের তালিকা ও পুরো হিসাব, একজনের হাতের টাকার বিবরণী, প্রণামীর তালিকাগুলো ও নামের তালিকা।
 *   হিসাব একই কোড দিয়ে হয় (funds controller-এর buildOverview/listPayload/mapLinked), তাই অঙ্ক কখনো আলাদা হয় না।
 * - লেখা (জমা, খরচ, বদল, মোছা) তখন বন্ধ থাকে, স্পষ্ট বার্তা যায়। কারণ: শিটে লিখে পরে ডাটাবেজে মেলাতে গেলে
 *   একই টাকা দুবার ওঠা বা হারিয়ে যাওয়ার ঝুঁকি থাকে; আর্থিক হিসাবে সেটা চলে না।
 * - অনুমতি আগের মতোই: টোকেন যাচাই হয় গোপন কী দিয়ে, রোল আসে শিটের "auth" ট্যাব থেকে।
 * - উত্তরের সাথে fromBackup: true আর backupAt (শিট শেষ কবে হালনাগাদ) যায়, যাতে পাতায় সতর্কবার্তা দেখানো যায়।
 */
const jwt = require("jsonwebtoken");
const sheets = require("./sheets");

const TTL_MS = 60 * 1000;
const cache = new Map(); // name -> { at, fetchedAt, docs }
const NEED = {
  list: ["fundEvents", "fundEntries", "auth"],
  fund: ["fundEvents", "fundEntries", "fundItems", "fundPledges", "cadas", "cadaPayments", "pronamiCampaigns", "auth"],
  campaigns: ["pronamiCampaigns", "cadas", "fundEvents", "auth"],
  cadas: ["pronamiCampaigns", "cadas", "auth"],
};

/** দরকারি ট্যাবগুলো (এক মিনিটের মধ্যে আবার পড়া হয় না)। */
async function load(names) {
  const now = Date.now();
  const miss = names.filter((n) => !cache.has(n) || now - cache.get(n).fetchedAt > TTL_MS);
  if (miss.length) {
    const r = await sheets.readCollections(miss);
    for (const n of miss) cache.set(n, { at: r.at, fetchedAt: now, docs: r.docs[n] || [] });
  }
  const out = {};
  let at = null;
  for (const n of names) {
    const c = cache.get(n);
    out[n] = c.docs;
    if (c.at && (!at || c.at < at)) at = c.at;
  }
  return { docs: out, at };
}

const { ACCESS } = require("../../lib/roles");
const ROLE_OK = { contributors: ACCESS.contributors, managers: ACCESS.cadaManagers };
/** টোকেন থেকে ইমেইল, শিটের auth ট্যাব থেকে নাম ও রোল। টোকেন না থাকলে বা ভুল হলে অতিথি। */
const userOf = (req, auth) => {
  const h = req.headers.authorization || "";
  const token = /^Bearer \S+$/.test(h) ? h.slice(7) : "";
  if (!token) return undefined;
  try {
    const { authAccessKey } = require("../../secret");
    const claims = jwt.verify(token, authAccessKey, { algorithms: ["HS256"], issuer: "rbc-server" });
    const a = auth.find((x) => String(x.email || "").toLowerCase() === String(claims.email || "").toLowerCase());
    if (!a || a.disabled === true) return undefined;
    return { email: a.email, name: a.name || a.email, role: a.role || "user", permissions: [] };
  } catch {
    return undefined;
  }
};

const live = (x) => x.deleted !== true && x.deleted !== "true";
const sid = (v) => String(v ?? "");
const num = (v) => Number(String(v ?? 0).replace(/[০-৯]/g, (d) => "০১২৩৪৫৬৭৮৯".indexOf(d)).replace(/[^\d.-]/g, "")) || 0;
const fail = (status, message) => Object.assign(new Error(message), { status });

/** ইভেন্টের তালিকা (GET /api/v1/funds) */
async function fundList(req) {
  const f = require("../funds/controller");
  const { docs, at } = await load(NEED.list);
  const user = userOf(req, docs.auth);
  const admin = user?.role === "admin";
  const visible = docs.fundEvents
    .filter((e) => !e.deleted && !e.purged && (!e.hidden || admin) && f.canView(e, user))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const ids = new Set(visible.map((e) => sid(e._id)));
  const sums = new Map();
  const pend = new Map();
  for (const x of docs.fundEntries) {
    if (!ids.has(sid(x.eventId)) || !live(x)) continue;
    if (x.status === "pending") pend.set(sid(x.eventId), (pend.get(sid(x.eventId)) || 0) + 1);
    if (x.status !== "approved") continue;
    const key = `${sid(x.eventId)}|${x.kind}|${Boolean(x.advanceId)}`;
    sums.set(key, (sums.get(key) || 0) + (Number(x.amount) || 0));
  }
  const sumRows = [...sums.entries()].map(([k, sum]) => {
    const [e, kind, adv] = k.split("|");
    return { _id: { e, k: kind, adv: adv === "true" }, sum };
  });
  const pendRows = [...pend.entries()].map(([e, n]) => ({ _id: e, n }));
  return { payload: f.listPayload(visible, user, sumRows, pendRows), at };
}

/** একটি ইভেন্টের সব তথ্য শিট থেকে (ডাটাবেজের overview-র মতো একই বাছাই)। */
async function fundData(req, id) {
  const f = require("../funds/controller");
  const { docs, at } = await load(NEED.fund);
  const user = userOf(req, docs.auth);
  const admin = user?.role === "admin";
  const event = docs.fundEvents.find((e) => sid(e._id) === id);
  if (!event || event.purged || ((event.hidden || event.deleted) && !admin)) throw fail(404, "ইভেন্টটি পাওয়া যায়নি");
  if (!f.canView(event, user)) throw fail(user ? 403 : 401, "এই হিসাব দেখার অনুমতি নেই");
  const me = f.roleIn(event, user);
  const mine = (x) => sid(x.eventId) === id && live(x);
  const entries = docs.fundEntries.filter((x) => mine(x) && x.status === "approved");
  const pending = me.member ? docs.fundEntries.filter((x) => mine(x) && x.status === "pending").length : 0;
  const items = docs.fundItems.filter((x) => sid(x.eventId) === id && x.removed !== true).sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  const pledges = docs.fundPledges.filter(mine).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  let linked = { pledges: [], entries: [], campaign: null };
  if (event.campaignId) {
    const cid = sid(event.campaignId);
    const campaign = docs.pronamiCampaigns.find((c) => sid(c._id) === cid) || null;
    const people = docs.cadas.filter((c) => sid(c.campaignId) === cid).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const ids = new Set(people.map((p) => sid(p._id)));
    const pays = docs.cadaPayments.filter((p) => ids.has(sid(p.cadaId)));
    linked = f.mapLinked(event, campaign, people, pays);
  }
  return { f, user, event, me, entries, items, pledges, linked, pending, at };
}

/** একটি ইভেন্টের পুরো হিসাব (GET /api/v1/funds/:id) */
async function fundOverview(req, id) {
  const { f, event, me, entries, items, pledges, linked, pending, at } = await fundData(req, id);
  return { payload: f.buildOverview(event, me, entries, items, pledges, linked, pending), at };
}

/** একজনের হাতের টাকার বিবরণী (GET /api/v1/funds/:id/statement?holder=) */
async function fundStatement(req, id) {
  const { f, user, event, me, entries, linked, at } = await fundData(req, id);
  try {
    f.statementAccess(me, user, req.query.holder);
  } catch (e) {
    throw fail(e.status || 403, e.message);
  }
  return { payload: f.buildStatement(event, entries.concat(linked.entries), req.query.holder), at };
}

const title = (c) => `${c.name} ${String(c.year).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d])}`;
const canContribute = (u) => Boolean(u) && ROLE_OK.contributors.includes(u.role);
const isManager = (u) => Boolean(u) && ROLE_OK.managers.includes(u.role);

/** প্রণামীর তালিকাগুলো (GET /cada/campaigns) */
async function campaigns(req) {
  const { docs, at } = await load(NEED.campaigns);
  const user = userOf(req, docs.auth);
  if (!user) throw fail(401, "লগইন করা প্রয়োজন");
  if (!canContribute(user)) throw fail(403, "এই কাজের অনুমতি আপনার নেই");
  const { canView } = require("../funds/controller");
  const list = docs.pronamiCampaigns.filter((c) => isManager(user) || c.published === true).sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
  const payload = list.map((c) => {
    const rows = docs.cadas.filter((x) => sid(x.campaignId) === sid(c._id));
    const fixed = rows.reduce((t, x) => t + num(x.fixedTk), 0);
    const paid = rows.reduce((t, x) => t + num(x.paidTk), 0);
    const fund = docs.fundEvents.find((e) => sid(e.campaignId) === sid(c._id) && !e.deleted && !e.hidden && !e.purged && canView(e, user));
    return {
      ...c,
      title: title(c),
      stats: { count: rows.length, fixed, paid, remaining: Math.max(0, fixed - paid), cleared: rows.filter((x) => num(x.fixedTk) > 0 && num(x.paidTk) >= num(x.fixedTk)).length },
      fund: fund ? { _id: fund._id, title: fund.title } : null,
    };
  });
  return { payload, at };
}

/** একটি তালিকার নাম, ধার্য, জমা (GET /cada/details?campaign=ID, পাতা ছাড়া) */
async function cadas(req) {
  const { docs, at } = await load(NEED.cadas);
  const user = userOf(req, docs.auth);
  if (!user) throw fail(401, "লগইন করা প্রয়োজন");
  if (!canContribute(user)) throw fail(403, "এই কাজের অনুমতি আপনার নেই");
  const want = sid(req.query.campaign);
  const camp = want
    ? docs.pronamiCampaigns.find((c) => sid(c._id) === want)
    : docs.pronamiCampaigns.find((c) => c.current === true);
  if (camp && camp.published !== true && !isManager(user)) throw fail(404, "তালিকাটি পাওয়া যায়নি");
  const rows = camp ? docs.cadas.filter((x) => sid(x.campaignId) === sid(camp._id)).sort((a, b) => String(a.name).localeCompare(String(b.name))) : [];
  return { payload: rows, at };
}

const OID = /^[a-f0-9]{24}$/i;
/** এই অনুরোধটি ব্যাকআপ থেকে দেওয়া যায় কি না; গেলে কোন কাজ। */
const route = (req) => {
  if (req.method !== "GET" || !sheets.enabled()) return null;
  const p = req.path.replace(/\/+$/, "");
  if (p === "/api/v1/funds") return () => fundList(req);
  const m = p.match(/^\/api\/v1\/funds\/([a-f0-9]{24})$/i);
  if (m && OID.test(m[1])) return () => fundOverview(req, m[1].toLowerCase());
  const st = p.match(/^\/api\/v1\/funds\/([a-f0-9]{24})\/statement$/i);
  if (st) return () => fundStatement(req, st[1].toLowerCase());
  if (p === "/cada/campaigns") return () => campaigns(req);
  if (p === "/cada/details" && !req.query.page && !req.query.limit) return () => cadas(req);
  return null;
};

/**
 * ডাটাবেজ না পেলে: পড়ার অনুরোধ হলে ব্যাকআপ থেকে উত্তর, নইলে স্পষ্ট ৫০৩।
 * ফেরত true = উত্তর পাঠানো হয়েছে।
 */
async function serve(req, res) {
  const job = route(req);
  if (!job) {
    res.status(503).send({
      success: false,
      offline: true,
      message: req.method === "GET" ? "ডাটাবেজের সংযোগে সাময়িক সমস্যা, কয়েক সেকেন্ড পরে আবার চেষ্টা করুন" : "ডাটাবেজ সাময়িক বন্ধ: এখন কিছু লেখা যাবে না (টাকার হিসাব যাতে দুবার না ওঠে বা হারিয়ে না যায়)। একটু পরে আবার চেষ্টা করুন।",
    });
    return;
  }
  try {
    const { payload, at } = await job();
    res.set("X-Data-Source", "sheets-backup");
    res.status(200).send({ success: true, fromBackup: true, backupAt: at, message: "ডাটাবেজ সাময়িক বন্ধ: Google Sheet-এর ব্যাকআপ থেকে দেখানো হচ্ছে (শুধু দেখা যাবে)", payload });
  } catch (e) {
    const status = e.status && e.status < 500 ? e.status : 503;
    if (status === 503) console.error("Sheets fallback failed:", e.message);
    res.status(status).send({ success: false, offline: status === 503, message: status === 503 ? "ডাটাবেজ ও ব্যাকআপ দুটোই এখন পাওয়া যাচ্ছে না, একটু পরে আবার চেষ্টা করুন" : e.message });
  }
}

const clearCache = () => cache.clear();
module.exports = { serve, route, clearCache, userOf };
