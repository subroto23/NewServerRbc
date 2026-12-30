const express = require("express");
const crypto = require("crypto");
const createHttpError = require("http-errors");
const rateLimit = require("express-rate-limit");
const requireRole = require("../../../Middleware/requireRole");
const { ACCESS } = require("../../lib/roles");
const { permits } = require("../../lib/permissions");
const db = require("../../Dbconfig/DatabaseConfig");
const { stats: campaignStats, ensureCampaigns, titleOf } = require("../../Controller/Cada/campaigns");
const { cleanText } = require("../../lib/money");

/**
 * প্রেজেন্টেশন (টিভি / প্রজেক্টরে আয়-ব্যয়ের হিসাব দেখানো)
 *
 *  - /data     : স্লাইডের জন্য সারাংশ (যাদের "প্রেজেন্টেশন" অনুমতি আছে)
 *  - /config   : কোন অংশগুলো দেখানো যাবে (সুপার এডমিন ঠিক করেন)
 *  - টিভি জোড়া লাগানো: টিভি /tv পাতা খুললে ৬ অঙ্কের কোড পায় (লগইন লাগে না);
 *    অনুমতিপ্রাপ্ত ব্যবহারকারী ফোনে সেই কোড দিলে ফোনটি রিমোট হয়ে যায়।
 *    টিভি শুধু সেই সেশনে পাঠানো স্লাইডগুলো দেখে, নিজে কোনো হিসাব আনতে পারে না।
 */

const SECTIONS = ["summary", "income", "expense", "monthly", "category", "compare", "puja", "pronami", "dues", "website"];
const FINANCE = ["summary", "income", "expense", "monthly", "category", "compare"];
const DEFAULT_CONFIG = { sections: Object.fromEntries(SECTIONS.map((k) => [k, true])), interval: 12, org: "রূপসী বাংলা ক্লাব" };
const SESSION_HOURS = 12;

const settings = () => db.client.db("rbcDatabase").collection("appSettings");
const sessions = () => db.client.db("rbcDatabase").collection("presentSessions");
let indexed = false;
const ensureIndexes = async () => {
  if (indexed) return;
  indexed = true;
  await Promise.all([
    sessions().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    sessions().createIndex({ code: 1 }),
  ]).catch(() => { indexed = false; });
};

const isAdmin = (req) => req.user?.role === "admin";
// "প্রেজেন্টেশন" অনুমতি: সুপার এডমিন, অথবা রোল/সরাসরি অনুমতিতে present:read
const canPresent = (req) => isAdmin(req) || (req.user?.permissions || []).includes("present:read");
const presenter = [
  ...requireRole(ACCESS.admin).slice(0, 1), // শুধু টোকেন যাচাই
  (req, res, next) => (canPresent(req) ? next() : next(createHttpError(403, "প্রেজেন্টেশনের অনুমতি নেই"))),
];
const admin = requireRole(ACCESS.admin);

async function readConfig() {
  const doc = await settings().findOne({ _id: "present" });
  const sections = { ...DEFAULT_CONFIG.sections, ...(doc?.sections || {}) };
  return { sections, interval: doc?.interval || DEFAULT_CONFIG.interval, org: doc?.org || DEFAULT_CONFIG.org, updatedAt: doc?.updatedAt || null, updatedBy: doc?.updatedBy || null };
}
// এই ব্যবহারকারী কোন অংশগুলো দেখাতে পারবেন
const allowedFor = (req, cfg) => (isAdmin(req) ? SECTIONS : SECTIONS.filter((k) => cfg.sections[k]));

const NUM = (f) => ({ $convert: { input: `$${f}`, to: "double", onError: 0, onNull: 0 } });

// আয় বা ব্যয়: বছর · ক্যাটাগরি · ধরন · মাস অনুযায়ী যোগফল
const ledgerRows = (col, dateField, valueField) =>
  col
    .aggregate([
      { $match: { [dateField]: { $type: "string" } } },
      {
        $group: {
          _id: { y: { $substrCP: [`$${dateField}`, 0, 4] }, m: { $substrCP: [`$${dateField}`, 5, 2] }, c: { $ifNull: ["$catagory", ""] }, t: { $ifNull: ["$type", "others"] } },
          s: { $sum: NUM(valueField) },
          n: { $sum: 1 },
        },
      },
    ])
    .toArray()
    .then((rows) =>
      rows
        .filter((r) => /^\d{4}$/.test(r._id.y))
        .map((r) => ({ y: +r._id.y, m: Math.min(12, Math.max(1, +r._id.m || 1)), c: r._id.c || "rbc", t: r._id.t || "others", s: Math.round(r.s * 100) / 100, n: r.n }))
    );

const router = express.Router();

// ---------- সেটিংস ----------
router.get("/config", presenter, async (req, res, next) => {
  try {
    const cfg = await readConfig();
    res.send({ ...cfg, allowed: allowedFor(req, cfg), all: SECTIONS, isAdmin: isAdmin(req) });
  } catch (e) { next(e); }
});
router.put("/config", admin, async (req, res, next) => {
  try {
    const before = await readConfig();
    const sections = {};
    SECTIONS.forEach((k) => { sections[k] = req.body?.sections?.[k] !== false; });
    const interval = Math.min(60, Math.max(5, parseInt(req.body?.interval, 10) || DEFAULT_CONFIG.interval));
    const org = cleanText(req.body?.org, 80) || DEFAULT_CONFIG.org;
    await settings().updateOne({ _id: "present" }, { $set: { sections, interval, org, updatedAt: new Date(), updatedBy: req.user.email } }, { upsert: true });
    req.audit = { before, after: { sections, interval, org }, note: "প্রেজেন্টেশনের সেটিংস পরিবর্তন" };
    res.send({ sections, interval, org });
  } catch (e) { next(e); }
});

// ---------- স্লাইডের তথ্য ----------
router.get("/data", presenter, async (req, res, next) => {
  try {
    const cfg = await readConfig();
    const allowed = allowedFor(req, cfg);
    const want = (k) => allowed.includes(k);
    const out = { org: cfg.org, interval: cfg.interval, allowed, generatedAt: new Date(), by: req.user.name || req.user.email };
    const jobs = [];
    if (FINANCE.some(want)) {
      jobs.push(ledgerRows(db.earnsCollection, "earnDate", "earnValue").then((r) => (out.income = r)));
      jobs.push(ledgerRows(db.spendCollection, "spendDate", "spendValue").then((r) => (out.expense = r)));
    }
    if (want("puja")) {
      jobs.push(
        db.pujaparbon
          .find({}, { projection: { pronami: 0 } })
          .limit(500)
          .toArray()
          .then((list) => {
            const flat = (arr) => Object.assign({}, ...(Array.isArray(arr) ? arr : []).filter((x) => x && typeof x === "object"));
            const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(String(v).replace(/[^\d.]/g, "")) || 0]));
            out.puja = list.map((p) => ({ id: String(p._id), title: String(p.title || ""), cat: String(p.catagory || ""), year: parseInt(p.selectYear, 10) || null, income: num(flat(p.income)), spend: num(flat(p.spend)) }));
          })
      );
    }
    if (want("pronami")) {
      jobs.push(
        (async () => {
          await ensureCampaigns();
          const list = await db.pronamiCampaigns.find().sort({ year: -1, createdAt: -1 }).limit(30).toArray();
          const s = await campaignStats(list.map((c) => c._id));
          out.pronami = list.map((c) => ({ id: String(c._id), title: titleOf(c), name: c.name, year: c.year, status: c.status, current: !!c.current, ...(s[String(c._id)] || { count: 0, fixed: 0, paid: 0, remaining: 0, cleared: 0 }) }));
        })()
      );
    }
    if (want("dues")) {
      jobs.push(
        db.DueModel.aggregate([{ $group: { _id: null, n: { $sum: 1 }, fixed: { $sum: NUM("fixedTk") }, paid: { $sum: NUM("paidTk") }, open: { $sum: { $cond: [{ $gt: [NUM("fixedTk"), NUM("paidTk")] }, 1, 0] } } } }])
          .toArray()
          .then(([d]) => (out.dues = { count: d?.n || 0, open: d?.open || 0, fixed: d?.fixed || 0, paid: d?.paid || 0, remaining: Math.max(0, (d?.fixed || 0) - (d?.paid || 0)) }))
      );
    }
    if (want("website")) {
      jobs.push(
        Promise.all([db.NewsModel.estimatedDocumentCount(), db.EventsModel.estimatedDocumentCount(), db.authUser.estimatedDocumentCount(), db.villagePeople.estimatedDocumentCount()]).then(
          ([news, events, users, villagers]) => (out.site = { news, events, users, villagers })
        )
      );
    }
    await Promise.all(jobs);
    res.set("Cache-Control", "no-store").send(out);
  } catch (e) { next(e); }
});

// ---------- টিভি জোড়া ----------
/*
 * একটি টিভি = একটি সেশন (৬ অঙ্কের কোড)। টিভি চালু থাকলে কোড বদলায় না।
 * ফোন একবার জোড়া দিলে একটি গোপন টোকেন পায়; সেই টোকেন দিয়েই ওয়েবসাইট দেখানো ও
 * (অনুমতি থাকলে) হিসাবের স্লাইড চালানো যায়, বারবার কোড দিতে হয় না।
 * ফোন "বন্ধ" করলে, ফোন অনেকক্ষণ সাড়া না দিলে, বা টিভির রিমোট দিয়ে "সংযোগ বিচ্ছিন্ন" করলে
 * টিভি আবার কোডের পর্দায় ফেরে এবং অন্য কেউ যুক্ত হতে পারেন।
 */
const ALIVE_MS = 15000; // এর মধ্যে সাড়া দিলে "চালু"
const PHONE_GONE_MS = 90 * 1000; // ফোন এতক্ষণ সাড়া না দিলে অন্য কেউ যুক্ত হতে পারেন
const sha = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
const ago = (d) => Date.now() - new Date(d || 0).getTime();
const tokenOf = (req) => String(req.get("x-cast-token") || "");
const hasToken = (s, tok) => !!(s && s.ctlHash && typeof tok === "string" && tok.length === 48 && crypto.timingSafeEqual(Buffer.from(sha(tok)), Buffer.from(s.ctlHash)));
const phoneAlive = (s) => s.status === "active" && ago(s.ctlSeenAt || s.ctlAt || s.pairedAt) < PHONE_GONE_MS;
const tvKeyOk = (s, key) => !!(s && typeof key === "string" && key.length === s.key.length && crypto.timingSafeEqual(Buffer.from(s.key), Buffer.from(key)));

const newCode = async () => {
  for (let i = 0; i < 20; i++) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!(await sessions().findOne({ code, expiresAt: { $gt: new Date() } }, { projection: { _id: 1 } }))) return code;
  }
  throw createHttpError(503, "এখন কোড তৈরি করা যাচ্ছে না, আবার চেষ্টা করুন");
};
const sessionOf = async (code) => {
  if (!/^\d{6}$/.test(String(code || ""))) throw createHttpError(400, "৬ অঙ্কের কোড দিন");
  const s = await sessions().findOne({ code: String(code), expiresAt: { $gt: new Date() }, status: { $ne: "ended" } });
  if (!s) throw createHttpError(404, "এই কোডে কোনো টিভি পাওয়া যায়নি। টিভির পর্দার কোডটি আবার দেখে দিন।");
  return s;
};
// টিভি আবার কোডের পর্দায় (একই কোড), আগের ফোনের টোকেন বাতিল
const release = (s) =>
  sessions().updateOne({ _id: s._id }, { $set: { status: "waiting", state: null, deck: null, deckV: 0, owner: null, ownerName: null, ctlHash: null, tvAt: null, tvPos: 0 }, $inc: { v: 1 } });
const BUSY_MSG = "এই টিভি এখন অন্য একটি ফোন থেকে চালানো হচ্ছে। তিনি “বন্ধ” করলে, অথবা টিভির রিমোটে OK চেপে “সংযোগ বিচ্ছিন্ন” করলে যুক্ত হতে পারবেন।";
/** ফোনকে টিভির নিয়ন্ত্রণ দেওয়া। একই ফোন আবার এলে (টোকেন মিললে) আগের টোকেনই থাকে। */
async function takeControl(s, req, { owner, ownerName, force = false, state }) {
  const tok = tokenOf(req);
  const same = hasToken(s, tok);
  if (!same && !force && phoneAlive(s)) throw createHttpError(409, BUSY_MSG);
  const token = same ? tok : crypto.randomBytes(24).toString("hex");
  const now = new Date();
  const set = { status: "active", owner, ownerName, ctlHash: sha(token), ctlAt: now, ctlSeenAt: now };
  if (!same) Object.assign(set, { pairedAt: now, deck: null, deckV: 0, state: null, tvAt: null, tvPos: 0 });
  if (state !== undefined) set.state = state;
  await sessions().updateOne({ _id: s._id }, { $set: set, $inc: { v: 1 } });
  return { token, resumed: same };
}
const seen = (s) => (ago(s.ctlSeenAt) > 5000 ? sessions().updateOne({ _id: s._id }, { $set: { ctlSeenAt: new Date() } }).catch(() => {}) : null);
const tvInfo = (s) => ({ tvOnline: ago(s.tvSeenAt) < ALIVE_MS, tvAt: s.tvAt || null, tvPos: s.tvPos || 0, tvH: s.tvH || 0, tvVh: s.tvVh || 0 });

// টিভি: নতুন কোড (লগইন লাগে না; কোডে কিছু দেখা যায় না যতক্ষণ না কেউ জোড়া দেন)
const tvRouter = express.Router();
const tvCreateLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, message: { success: false, message: "অনেকবার কোড চাওয়া হয়েছে, একটু পরে চেষ্টা করুন" } });
const tvPollLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 6000, standardHeaders: "draft-7", legacyHeaders: false, message: { success: false, message: "অনেক বেশি অনুরোধ" } });

tvRouter.post("/", tvCreateLimiter, async (req, res, next) => {
  try {
    await ensureIndexes();
    const code = await newCode();
    const key = crypto.randomBytes(18).toString("hex");
    const now = new Date();
    await sessions().insertOne({ code, key, status: "waiting", v: 0, state: null, deck: null, createdAt: now, tvSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_HOURS * 36e5) });
    res.status(201).send({ code, key, hours: SESSION_HOURS });
  } catch (e) { next(e); }
});
// টিভি: পরিবর্তন আছে কি না (v এর চেয়ে নতুন হলে পুরো অবস্থা)। টিভি চালু থাকলে কোডের মেয়াদ নিজে থেকে বাড়ে।
tvRouter.get("/:code", tvPollLimiter, async (req, res, next) => {
  try {
    const s = await sessions().findOne({ code: String(req.params.code), expiresAt: { $gt: new Date() } });
    if (!s || !tvKeyOk(s, typeof req.query.key === "string" ? req.query.key : "")) return res.status(404).send({ status: "gone" });
    const upd = {};
    if (ago(s.tvSeenAt) > 5000) {
      upd.tvSeenAt = new Date();
      if (new Date(s.expiresAt).getTime() - Date.now() < (SESSION_HOURS / 2) * 36e5) upd.expiresAt = new Date(Date.now() + SESSION_HOURS * 36e5);
    }
    // ওয়েবসাইট দেখানোর সময়: টিভির পাতা কোনটি, কতটা নিচে (০–১০০০), পাতার উচ্চতা: ফোনে দেখানোর জন্য
    if (s.state && s.state.mode === "web" && typeof req.query.at === "string") {
      const at = safePath(req.query.at) || s.tvAt || null;
      const pos = Math.min(1000, Math.max(0, parseInt(req.query.pos, 10) || 0));
      const h = Math.min(1e6, Math.max(0, parseInt(req.query.h, 10) || 0));
      const vh = Math.min(1e4, Math.max(0, parseInt(req.query.vh, 10) || 0));
      if (at !== s.tvAt || pos !== s.tvPos || h !== s.tvH || vh !== s.tvVh) Object.assign(upd, { tvAt: at, tvPos: pos, tvH: h, tvVh: vh, tvSeenAt: new Date() });
    }
    if (Object.keys(upd).length) sessions().updateOne({ _id: s._id }, { $set: upd }).catch(() => {});
    const v = parseInt(req.query.v, 10);
    res.set("Cache-Control", "no-store");
    if (s.status === "ended") return res.send({ status: "ended", v: s.v });
    const live = s.status === "active" && ago(s.ctlSeenAt || s.ctlAt || s.pairedAt) < PHONE_GONE_MS;
    if (Number.isInteger(v) && v >= s.v) return res.send({ status: s.status, v: s.v, phone: live });
    res.send({ status: s.status, v: s.v, phone: live, state: s.state, deck: v >= 0 && s.deckV && s.deckV <= v ? undefined : s.deck, deckV: s.deckV || 0, owner: s.ownerName || null });
  } catch (e) { next(e); }
});
// টিভি নিজে (টিভির রিমোট দিয়ে): সংযোগ বিচ্ছিন্ন, আবার কোডের পর্দা
tvRouter.post("/:code/release", tvCreateLimiter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.params.code);
    if (!tvKeyOk(s, String(req.body?.key || ""))) throw createHttpError(404, "টিভি পাওয়া যায়নি");
    await release(s);
    res.send({ ok: true, code: s.code });
  } catch (e) { next(e); }
});

// ফোন (অনুমতিপ্রাপ্ত): হিসাবের স্লাইডের জন্য জোড়া। আগে ওয়েবসাইটের জন্য যুক্ত থাকলে একই টোকেনে, কোড ছাড়াই।
router.post("/pair", presenter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.body?.code);
    const mine = s.owner === req.user.email && phoneAlive(s);
    const { token } = await takeControl(s, req, { owner: req.user.email, ownerName: req.user.name || req.user.email, force: isAdmin(req) || mine });
    req.audit = { note: `টিভিতে প্রেজেন্টেশন শুরু (কোড ${s.code})` };
    res.send({ code: s.code, ok: true, token });
  } catch (e) { next(e); }
});
const presenterCtl = (req, s) => {
  if (isAdmin(req) || hasToken(s, tokenOf(req)) || (s.owner && s.owner === req.user.email)) return;
  throw createHttpError(403, "এই টিভি এখন অন্য কেউ চালাচ্ছেন");
};
// ফোন: স্লাইড বদল / বিরতি / নতুন স্লাইড-সেট
router.put("/session/:code", presenter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.params.code);
    presenterCtl(req, s);
    const set = {};
    const st = req.body?.state;
    if (st && typeof st === "object") {
      set.state = { slide: Math.max(0, parseInt(st.slide, 10) || 0), playing: !!st.playing, interval: Math.min(120, Math.max(3, +st.interval || 12)), at: Date.now(), black: !!st.black };
    }
    if (req.body?.deck !== undefined) {
      const json = JSON.stringify(req.body.deck || null);
      if (json.length > 900000) throw createHttpError(413, "স্লাইডগুলো খুব বড়");
      set.deck = req.body.deck;
      set.deckV = (s.v || 0) + 1;
    }
    if (!Object.keys(set).length) throw createHttpError(400, "কিছু পাঠানো হয়নি");
    set.ctlAt = set.ctlSeenAt = new Date();
    const r = await sessions().findOneAndUpdate({ _id: s._id }, { $set: set, $inc: { v: 1 } }, { returnDocument: "after", projection: { v: 1, tvSeenAt: 1 } });
    res.send({ v: r?.v, tvOnline: ago(r?.tvSeenAt) < ALIVE_MS });
  } catch (e) { next(e); }
});
router.get("/session/:code", presenter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.params.code);
    presenterCtl(req, s);
    seen(s);
    res.set("Cache-Control", "no-store").send({ code: s.code, status: s.status, v: s.v, mode: s.state?.mode === "web" ? "web" : "slides", ...tvInfo(s) });
  } catch (e) { next(e); }
});
router.delete("/session/:code", presenter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.params.code);
    presenterCtl(req, s);
    await release(s);
    res.send({ ok: true });
  } catch (e) { next(e); }
});

/* ---------------------------------------------------------------------------
 * ওয়েবসাইট দেখানো: লগইন ছাড়াই যে কেউ। শুধু সবার-দেখার পাতা টিভিতে যায়
 * (হিসাবের বা সদস্যদের পাতা নয়; সেগুলোর জন্য স্লাইড প্রেজেন্টেশন)।
 * ------------------------------------------------------------------------- */
const WEB_BLOCK = /^\/(dashboard|present|tv|cast|login|signup\/|reset-password|api|earn-view|spend-view|pujacada|pujacalculation)(\/|\?|#|$)/i;
function safePath(p) {
  if (typeof p !== "string") return null;
  p = p.trim();
  if (p.length > 300 || !/^\/(?![\/\\])[A-Za-z0-9\-._~\/%?=&#+:@!,;*()']*$/.test(p)) return null;
  if (WEB_BLOCK.test(p)) return null;
  return p;
}
const webPairLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: "draft-7", legacyHeaders: false, message: { success: false, message: "অনেকবার চেষ্টা হয়েছে, একটু পরে আবার চেষ্টা করুন" } });
const webCtlLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8000, standardHeaders: "draft-7", legacyHeaders: false, message: { success: false, message: "অনেক বেশি অনুরোধ" } });
const webSession = async (req) => {
  const s = await sessionOf(req.params.code);
  if (!hasToken(s, tokenOf(req))) throw createHttpError(403, "এই টিভির সাথে আপনার ফোনের সংযোগ শেষ হয়েছে। কোড দিয়ে আবার যুক্ত করুন।");
  return s;
};
const freshWeb = (path, v) => ({ mode: "web", path, nav: v, zoom: 1, auto: 0, black: false, cmds: [], scroll: null, at: Date.now() });
const webState = (prev, body, v) => {
  const p = prev && prev.mode === "web" ? prev : freshWeb("/", v);
  const st = { mode: "web", path: p.path, nav: p.nav, zoom: p.zoom, auto: p.auto, black: p.black, cmds: (p.cmds || []).slice(-19), scroll: p.scroll || null, at: Date.now() };
  if (body.path !== undefined) {
    const path = safePath(body.path);
    if (!path) throw createHttpError(400, "এই পাতাটি টিভিতে দেখানো যায় না");
    Object.assign(st, { path, nav: v, auto: 0, scroll: null }); // একই পাতা আবার পাঠালেও টিভি নতুন করে খোলে
  }
  if (body.zoom !== undefined) st.zoom = Math.min(2.2, Math.max(0.5, Math.round((+body.zoom || 1) * 20) / 20));
  if (body.auto !== undefined) st.auto = Math.min(3, Math.max(0, parseInt(body.auto, 10) || 0));
  if (body.black !== undefined) st.black = !!body.black;
  if (body.scroll !== undefined) {
    const pos = Number(body.scroll);
    if (!(pos >= 0 && pos <= 1)) throw createHttpError(400, "স্ক্রলের অবস্থান ০ থেকে ১");
    st.scroll = { id: v, pos: Math.round(pos * 10000) / 10000 };
    if (body.auto === undefined) st.auto = 0; // হাতে সরালে নিজে-নিজে স্ক্রল থামে
  }
  const c = body.cmd;
  if (c && typeof c === "object") {
    const t = String(c.t || "");
    if (!["by", "page", "top", "end", "back", "forward", "reload"].includes(t)) throw createHttpError(400, "অজানা নির্দেশ");
    const cmd = { id: v, t };
    if (t === "by") cmd.dy = Math.max(-5000, Math.min(5000, parseInt(c.dy, 10) || 0));
    if (t === "page") cmd.d = (parseInt(c.d, 10) || 1) > 0 ? 1 : -1;
    st.cmds.push(cmd);
    if (["back", "forward", "reload"].includes(t)) st.scroll = null;
  }
  return st;
};
const webReply = (s, st, v) => ({ v, mode: "web", path: st.path, zoom: st.zoom, auto: st.auto, black: st.black, ...tvInfo(s) });

// ফোন: কোড দিয়ে টিভিতে ওয়েবসাইট দেখানো শুরু (লগইন লাগে না)। একই ফোন আবার এলে কোড ছাড়াই চালু থাকে।
tvRouter.post("/:code/web", webPairLimiter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.params.code);
    const name = cleanText(req.body?.name || "").slice(0, 40) || "একজন দর্শক";
    const path = safePath(req.body?.path) || null;
    const same = hasToken(s, tokenOf(req));
    const keepWeb = same && s.state && s.state.mode === "web" && !path;
    const v = (s.v || 0) + 1;
    const { token, resumed } = await takeControl(s, req, {
      owner: same && s.owner ? s.owner : `web:${crypto.randomBytes(6).toString("hex")}`,
      ownerName: same && s.ownerName ? s.ownerName : name,
      state: keepWeb ? undefined : freshWeb(path || "/", v),
    });
    res.status(201).send({ code: s.code, token, resumed, path: keepWeb ? s.state.path : path || "/" });
  } catch (e) { next(e); }
});
// ফোন: পাতা বদল, স্ক্রল, জুম, নিজে নিজে স্ক্রল, কালো পর্দা (স্লাইড চলাকালে পাঠালে টিভি ওয়েবসাইটে চলে যায়)
tvRouter.put("/:code/web", webCtlLimiter, async (req, res, next) => {
  try {
    const s = await webSession(req);
    const st = webState(s.state, req.body || {}, (s.v || 0) + 1);
    const now = new Date();
    const r = await sessions().findOneAndUpdate({ _id: s._id }, { $set: { state: st, ctlAt: now, ctlSeenAt: now } , $inc: { v: 1 } }, { returnDocument: "after" });
    res.send(webReply(r || s, st, r?.v));
  } catch (e) { next(e); }
});
// ফোন: টিভি চালু আছে কি না, কোন পাতায় (ফোন খোলা থাকার সংকেতও)
tvRouter.get("/:code/web", webCtlLimiter, async (req, res, next) => {
  try {
    const s = await webSession(req);
    seen(s);
    const st = s.state || {};
    res.set("Cache-Control", "no-store").send({ code: s.code, mode: st.mode === "web" ? "web" : "slides", path: st.path || "/", zoom: st.zoom || 1, auto: st.auto || 0, black: !!st.black, owner: s.ownerName || null, ...tvInfo(s) });
  } catch (e) { next(e); }
});
tvRouter.delete("/:code/web", webCtlLimiter, async (req, res, next) => {
  try {
    const s = await webSession(req);
    await release(s);
    res.send({ ok: true });
  } catch (e) { next(e); }
});

module.exports = { presentRouter: router, tvRouter, SECTIONS, safePath };
