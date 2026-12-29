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
const ownerOnly = (req, s) => {
  if (!isAdmin(req) && s.owner !== req.user.email) throw createHttpError(403, "এই টিভি অন্য কেউ চালাচ্ছেন");
};

// টিভি: নতুন কোড (লগইন লাগে না; কোডে কিছু দেখা যায় না যতক্ষণ না কেউ অনুমতি নিয়ে জোড়া দেন)
const tvRouter = express.Router();
const tvCreateLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, message: { success: false, message: "অনেকবার কোড চাওয়া হয়েছে, একটু পরে চেষ্টা করুন" } });
const tvPollLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 1500, standardHeaders: "draft-7", legacyHeaders: false, message: { success: false, message: "অনেক বেশি অনুরোধ" } });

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
// টিভি: পরিবর্তন আছে কি না (v এর চেয়ে নতুন হলে পুরো অবস্থা)
tvRouter.get("/:code", tvPollLimiter, async (req, res, next) => {
  try {
    const s = await sessions().findOne({ code: String(req.params.code), expiresAt: { $gt: new Date() } });
    if (!s || typeof req.query.key !== "string" || !crypto.timingSafeEqual(Buffer.from(s.key), Buffer.from(req.query.key.padEnd(s.key.length).slice(0, s.key.length)))) {
      return res.status(404).send({ status: "gone" });
    }
    const seen = {};
    if (Date.now() - new Date(s.tvSeenAt || 0).getTime() > 5000) seen.tvSeenAt = new Date();
    // ওয়েবসাইট কাস্ট: টিভি এখন কোন পাতায়, কতটা নিচে (ফোনে দেখানোর জন্য)
    if (s.state && s.state.mode === "web" && typeof req.query.at === "string") {
      const at = safePath(req.query.at) || s.tvAt || null;
      const pos = Math.min(100, Math.max(0, parseInt(req.query.pos, 10) || 0));
      if (at !== s.tvAt || pos !== s.tvPos) Object.assign(seen, { tvAt: at, tvPos: pos, tvSeenAt: new Date() });
    }
    if (Object.keys(seen).length) sessions().updateOne({ _id: s._id }, { $set: seen }).catch(() => {});
    const v = parseInt(req.query.v, 10);
    res.set("Cache-Control", "no-store");
    if (s.status === "ended") return res.send({ status: "ended", v: s.v });
    if (Number.isInteger(v) && v >= s.v) return res.send({ status: s.status, v: s.v });
    res.send({ status: s.status, v: s.v, state: s.state, deck: v >= 0 && s.deckV && s.deckV <= v ? undefined : s.deck, deckV: s.deckV || 0, owner: s.ownerName || null });
  } catch (e) { next(e); }
});

// ফোন: কোড দিয়ে টিভি জোড়া
router.post("/pair", presenter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.body?.code);
    const idle = Date.now() - new Date(s.ctlAt || s.pairedAt || 0).getTime() >= CTL_IDLE_MS;
    if (s.status === "active" && s.owner && s.owner !== req.user.email && !isAdmin(req) && !idle) throw createHttpError(409, "এই টিভি এখন অন্য কেউ চালাচ্ছেন");
    await sessions().updateOne({ _id: s._id }, { $set: { status: "active", owner: req.user.email, ownerName: req.user.name || req.user.email, pairedAt: new Date(), ctlAt: new Date(), ctlHash: null, ...(s.state && s.state.mode === "web" ? { state: null } : {}) }, $inc: { v: 1 } });
    req.audit = { note: `টিভিতে প্রেজেন্টেশন শুরু (কোড ${s.code})` };
    res.send({ code: s.code, ok: true });
  } catch (e) { next(e); }
});
// ফোন: স্লাইড বদল / বিরতি / নতুন স্লাইড-সেট
router.put("/session/:code", presenter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.params.code);
    ownerOnly(req, s);
    const set = {};
    const st = req.body?.state;
    if (st && typeof st === "object") {
      set.state = { slide: Math.max(0, parseInt(st.slide, 10) || 0), playing: !!st.playing, interval: Math.min(120, Math.max(3, +st.interval || 12)), at: Date.now(), black: !!st.black };
    }
    set.ctlAt = new Date();
    if (req.body?.deck !== undefined) {
      const json = JSON.stringify(req.body.deck || null);
      if (json.length > 900000) throw createHttpError(413, "স্লাইডগুলো খুব বড়");
      set.deck = req.body.deck;
      set.deckV = (s.v || 0) + 1;
    }
    if (!Object.keys(set).length) throw createHttpError(400, "কিছু পাঠানো হয়নি");
    const r = await sessions().findOneAndUpdate({ _id: s._id }, { $set: set, $inc: { v: 1 } }, { returnDocument: "after", projection: { v: 1, tvSeenAt: 1 } });
    res.send({ v: r?.v, tvOnline: Date.now() - new Date(r?.tvSeenAt || 0).getTime() < 15000 });
  } catch (e) { next(e); }
});
router.get("/session/:code", presenter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.params.code);
    ownerOnly(req, s);
    res.send({ code: s.code, status: s.status, v: s.v, tvOnline: Date.now() - new Date(s.tvSeenAt || 0).getTime() < 15000 });
  } catch (e) { next(e); }
});
router.delete("/session/:code", presenter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.params.code);
    ownerOnly(req, s);
    await sessions().updateOne({ _id: s._id }, { $set: { status: "ended", deck: null, state: null }, $inc: { v: 1 } });
    res.send({ ok: true });
  } catch (e) { next(e); }
});

/* ---------------------------------------------------------------------------
 * ওয়েবসাইট কাস্ট: লগইন ছাড়াই যে কেউ ফোন দিয়ে টিভিতে ওয়েবসাইটের সবার-দেখার পাতাগুলো
 * দেখাতে ও চালাতে পারেন। জোড়া লাগলে ফোন একটি গোপন টোকেন পায়; শুধু সেই ফোনই টিভি চালায়।
 * হিসাবের বা সদস্যদের পাতা এখানে যায় না (সেগুলোর জন্য স্লাইড প্রেজেন্টেশন)।
 * ------------------------------------------------------------------------- */
const WEB_BLOCK = /^\/(dashboard|present|tv|cast|login|signup\/|reset-password|api|earn-view|spend-view|pujacada|pujacalculation)(\/|\?|#|$)/i;
function safePath(p) {
  if (typeof p !== "string") return null;
  p = p.trim();
  if (p.length > 300 || !/^\/(?![\/\\])[A-Za-z0-9\-._~\/%?=&#+:@!,;*()']*$/.test(p)) return null;
  if (WEB_BLOCK.test(p)) return null;
  return p;
}
const CTL_IDLE_MS = 20 * 60 * 1000; // ২০ মিনিট কেউ না চালালে অন্য কেউ জোড়া দিতে পারবেন
const sha = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
const webPairLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false, message: { success: false, message: "অনেকবার চেষ্টা হয়েছে, একটু পরে আবার চেষ্টা করুন" } });
const webCtlLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 3000, standardHeaders: "draft-7", legacyHeaders: false, message: { success: false, message: "অনেক বেশি অনুরোধ" } });
const webSession = async (req) => {
  const s = await sessionOf(req.params.code);
  const tok = String(req.get("x-cast-token") || "");
  if (!s.ctlHash || tok.length !== 48 || !crypto.timingSafeEqual(Buffer.from(sha(tok)), Buffer.from(s.ctlHash))) {
    throw createHttpError(403, "এই টিভি এখন আপনার ফোনের সাথে যুক্ত নেই। কোড দিয়ে আবার যুক্ত করুন।");
  }
  return s;
};
const webState = (prev, body, v) => {
  const p = prev && prev.mode === "web" ? prev : { mode: "web", path: "/", zoom: 1, auto: 0, black: false, cmds: [] };
  const st = { mode: "web", path: p.path, zoom: p.zoom, auto: p.auto, black: p.black, cmds: (p.cmds || []).slice(-19), at: Date.now() };
  if (body.path !== undefined) {
    const path = safePath(body.path);
    if (!path) throw createHttpError(400, "এই পাতাটি টিভিতে দেখানো যায় না");
    st.path = path;
    st.nav = v; // একই পাতা আবার পাঠালেও টিভি নতুন করে খুলবে
    st.auto = 0;
  }
  if (body.zoom !== undefined) st.zoom = Math.min(2.2, Math.max(0.5, Math.round((+body.zoom || 1) * 20) / 20));
  if (body.auto !== undefined) st.auto = Math.min(3, Math.max(0, parseInt(body.auto, 10) || 0));
  if (body.black !== undefined) st.black = !!body.black;
  const c = body.cmd;
  if (c && typeof c === "object") {
    const t = String(c.t || "");
    if (!["by", "page", "top", "end", "back", "forward", "reload"].includes(t)) throw createHttpError(400, "অজানা নির্দেশ");
    const cmd = { id: v, t };
    if (t === "by") cmd.dy = Math.max(-5000, Math.min(5000, parseInt(c.dy, 10) || 0));
    if (t === "page") cmd.d = (parseInt(c.d, 10) || 1) > 0 ? 1 : -1;
    st.cmds.push(cmd);
  }
  if (st.nav === undefined && p.nav !== undefined) st.nav = p.nav;
  return st;
};

// ফোন: কোড দিয়ে টিভিতে ওয়েবসাইট দেখানো শুরু (লগইন লাগে না)
tvRouter.post("/:code/web", webPairLimiter, async (req, res, next) => {
  try {
    const s = await sessionOf(req.params.code);
    const last = new Date(s.ctlAt || s.pairedAt || 0).getTime();
    if (s.status === "active" && Date.now() - last < CTL_IDLE_MS) throw createHttpError(409, "এই টিভি এখন অন্য একটি ফোন থেকে চালানো হচ্ছে। তিনি বন্ধ করলে বা কিছুক্ষণ পরে আবার চেষ্টা করুন।");
    const token = crypto.randomBytes(24).toString("hex");
    const name = cleanText(req.body?.name || "").slice(0, 40) || "একজন দর্শক";
    const path = safePath(req.body?.path) || "/";
    const v = (s.v || 0) + 1;
    await sessions().updateOne(
      { _id: s._id },
      { $set: { status: "active", owner: `web:${sha(token).slice(0, 16)}`, ownerName: name, ctlHash: sha(token), ctlAt: new Date(), pairedAt: new Date(), deck: null, deckV: 0, tvAt: null, tvPos: 0, state: { mode: "web", path, nav: v, zoom: 1, auto: 0, black: false, cmds: [], at: Date.now() } }, $inc: { v: 1 } },
    );
    res.status(201).send({ code: s.code, token, path });
  } catch (e) { next(e); }
});
// ফোন: পাতা বদল, স্ক্রল, জুম, নিজে নিজে স্ক্রল, কালো পর্দা
tvRouter.put("/:code/web", webCtlLimiter, async (req, res, next) => {
  try {
    const s = await webSession(req);
    const st = webState(s.state, req.body || {}, (s.v || 0) + 1);
    const r = await sessions().findOneAndUpdate({ _id: s._id }, { $set: { state: st, ctlAt: new Date() }, $inc: { v: 1 } }, { returnDocument: "after", projection: { v: 1, tvSeenAt: 1, tvAt: 1, tvPos: 1 } });
    res.send({ v: r?.v, path: st.path, zoom: st.zoom, auto: st.auto, black: st.black, tvOnline: Date.now() - new Date(r?.tvSeenAt || 0).getTime() < 15000, tvAt: r?.tvAt || null, tvPos: r?.tvPos || 0 });
  } catch (e) { next(e); }
});
tvRouter.get("/:code/web", webCtlLimiter, async (req, res, next) => {
  try {
    const s = await webSession(req);
    res.set("Cache-Control", "no-store");
    const st = s.state || {};
    res.send({ code: s.code, path: st.path || "/", zoom: st.zoom || 1, auto: st.auto || 0, black: !!st.black, tvOnline: Date.now() - new Date(s.tvSeenAt || 0).getTime() < 15000, tvAt: s.tvAt || null, tvPos: s.tvPos || 0 });
  } catch (e) { next(e); }
});
tvRouter.delete("/:code/web", webCtlLimiter, async (req, res, next) => {
  try {
    const s = await webSession(req);
    await sessions().updateOne({ _id: s._id }, { $set: { status: "waiting", state: null, deck: null, deckV: 0, owner: null, ownerName: null, ctlHash: null, tvAt: null }, $inc: { v: 1 } });
    res.send({ ok: true });
  } catch (e) { next(e); }
});

module.exports = { presentRouter: router, tvRouter, SECTIONS, safePath };
