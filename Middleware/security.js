const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

/**
 * Removes keys that start with "$" or contain "." from user input, so a body
 * like { "email": { "$ne": null } } can never become a MongoDB operator.
 */
const stripOperators = (value, depth = 0) => {
  if (depth > 20 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => stripOperators(item, depth + 1));
  for (const key of Object.keys(value)) {
    if (key.startsWith("$") || key.includes(".") || key === "__proto__" || key === "constructor") {
      delete value[key];
    } else {
      value[key] = stripOperators(value[key], depth + 1);
    }
  }
  return value;
};

const sanitizeInput = (req, res, next) => {
  if (req.body) stripOperators(req.body);
  if (req.params) stripOperators(req.params);
  // Query values must be plain strings; drop nested objects such as ?a[$gt]=.
  for (const key of Object.keys(req.query || {})) {
    const value = req.query[key];
    if (typeof value !== "string") delete req.query[key];
  }
  next();
};

const limiter = (windowMinutes, limit, message) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { success: false, message },
  });

const securityHeaders = helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
});

module.exports = {
  securityHeaders,
  sanitizeInput,
  stripOperators,
  apiLimiter: limiter(15, 600, "অনেক বেশি অনুরোধ, কিছুক্ষণ পরে চেষ্টা করুন"),
  authLimiter: limiter(15, 30, "অনেকবার লগইনের চেষ্টা হয়েছে, ১৫ মিনিট পরে চেষ্টা করুন"),
  writeLimiter: limiter(1, 60, "খুব দ্রুত অনুরোধ পাঠানো হচ্ছে, একটু অপেক্ষা করুন"),
};
