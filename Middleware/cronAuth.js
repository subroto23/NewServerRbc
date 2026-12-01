const crypto = require("crypto");
const createHttpError = require("http-errors");
const { cronSecret, isProduction } = require("../src/secret");

const safeEqual = (a, b) => {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

/**
 * Protects the scheduled notification endpoints. The scheduler sends the
 * secret as "Authorization: Bearer <CRON_SECRET>" (Vercel cron does this
 * automatically) or as ?key=<CRON_SECRET> for services that only take a URL.
 */
const cronAuth = (req, res, next) => {
  if (!cronSecret) {
    if (isProduction) {
      return next(createHttpError(503, "CRON_SECRET is not configured"));
    }
    return next();
  }
  const header = req.headers.authorization || "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : req.query.key;
  if (!supplied || !safeEqual(supplied, cronSecret)) {
    return next(createHttpError(401, "Unauthorized"));
  }
  next();
};

module.exports = cronAuth;
