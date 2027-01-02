const { auditLogs } = require("../src/Dbconfig/DatabaseConfig");

/**
 * Activity log: every change (POST / PUT / PATCH / DELETE) made by a signed-in
 * user is stored with who, when, what and the result. Controllers may add
 * `req.audit = { before, after, note }` for a fuller record (e.g. finance).
 * Logging never blocks or breaks the request.
 */

const AREAS = [
  [/^\/api\/v1\/earns/, "আয়"],
  [/^\/api\/v1\/spends/, "ব্যয়"],
  [/^\/api\/month\/cada/, "মাসিক চাঁদা"],
  [/^\/due\/details/, "বকেয়া"],
  [/^\/cada\/(details|campaigns)/, "পূজার প্রণামী"],
  [/^\/puja\/parbon/, "পূজার হিসাব"],
  [/^\/api\/auth\/user/, "ব্যবহারকারী ও রোল"],
  [/^\/api\/v1\/roles/, "ব্যবহারকারী ও রোল"],
  [/^\/title\/heading/, "টাইটেল"],
  [/^\/api\/news/, "সংবাদ"],
  [/^\/events/, "উৎসব"],
  [/^\/api\/v1\/(create-banner|banners|top-banners|bottom-banners)/, "ব্যানার"],
  [/^\/api\/v1\/documents/, "ডকুমেন্ট"],
  [/^\/api\/v1\/village-people/, "গ্রামবাসী"],
  [/^\/api\/v1\/(sms|push)/, "বার্তা ও নোটিফিকেশন"],
  [/^\/api\/v1\/google-meet/, "গুগল মিট"],
  [/^\/api\/v1\/app-(posts|comment)/, "অ্যাপ পোস্ট"],
  [/^\/api\/v1\/present/, "প্রেজেন্টেশন"],
  [/^\/api\/v1\/funds/, "ইভেন্ট তহবিল"],
  [/^\/api\/v1\/trash/, "মুছে ফেলা তথ্য"],
  [/^\/api\/v1\/server/, "সার্ভারের ঠিকানা"],
];
// Finance-related areas: shown under "আর্থিক" in the log.
const FINANCE = new Set(["আয়", "ব্যয়", "মাসিক চাঁদা", "বকেয়া", "পূজার প্রণামী", "পূজার হিসাব", "ইভেন্ট তহবিল"]);

// Too noisy or not a real change.
const SKIP = [/^\/api\/v1\/uploads/, /^\/api\/auth\/create$/, /^\/api\/v1\/notification$/, /^\/api\/v1\/chat\/notification$/, /^\/api\/v1\/audit/, /^\/api\/v1\/present\/(tv|session)/];

const VERB = { POST: "যোগ", PUT: "এডিট", PATCH: "এডিট", DELETE: "মোছা" };

const SECRET = /pass|token|secret|authorization|otp/i;
/** A safe, small copy of a request body / document for the log. */
const snapshot = (value, depth = 0) => {
  if (value == null) return value;
  if (typeof value === "string") {
    if (/^data:[^;]+;base64,/.test(value)) return "[ছবি/ফাইল]";
    return value.length > 400 ? `${value.slice(0, 400)}…` : value;
  }
  if (typeof value !== "object") return value;
  if (value instanceof Date) return value;
  if (value._bsontype === "ObjectId" || value._bsontype === "ObjectID") return String(value);
  if (depth > 3) return "[…]";
  if (Array.isArray(value)) return value.slice(0, 30).map((v) => snapshot(v, depth + 1));
  const out = {};
  Object.entries(value)
    .slice(0, 40)
    .forEach(([k, v]) => {
      out[k] = SECRET.test(k) ? "[গোপন]" : snapshot(v, depth + 1);
    });
  return out;
};

const routePath = (req) => (req.originalUrl || "").split("?")[0].replace(/\/+$/, "") || "/";

const auditTrail = (req, res, next) => {
  if (!VERB[req.method]) return next();
  const path = routePath(req);
  if (SKIP.some((re) => re.test(path))) return next();
  const started = Date.now();
  res.on("finish", () => {
    if (!req.user) return; // anonymous / cron requests are not user actions
    if (req.noAudit) return; // the route keeps its own record (funds/questions.js)
    const area = (AREAS.find(([re]) => re.test(path)) || [null, "অন্যান্য"])[1];
    const id = path.match(/[a-f0-9]{24}/)?.[0] || null;
    const entry = {
      at: new Date(),
      actor: { email: req.user.email, name: req.user.name || "", role: req.user.role },
      method: req.method,
      action: VERB[req.method],
      area,
      finance: FINANCE.has(area),
      path,
      targetId: id,
      status: res.statusCode,
      ok: res.statusCode < 400,
      body: snapshot(req.body),
      ...(req.audit ? { before: snapshot(req.audit.before), after: snapshot(req.audit.after), note: req.audit.note, target: snapshot(req.audit.target) } : {}),
      ms: Date.now() - started,
      ip: req.ip,
    };
    auditLogs.insertOne(entry).catch(() => {});
  });
  next();
};

auditTrail.snapshot = snapshot;
module.exports = auditTrail;
