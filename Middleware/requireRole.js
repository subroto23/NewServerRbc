const createHttpError = require("http-errors");
const VerifyToken = require("./verifyToken");

/**
 * requireRole(["admin", "moderator"]) -> [VerifyToken, roleCheck]
 * Use it in a route definition in place of VerifyToken.
 */
const requireRole = (allowed) => [
  VerifyToken,
  (req, res, next) => {
    if (!req.user || !allowed.includes(req.user.role)) {
      return next(createHttpError(403, "এই কাজের অনুমতি আপনার নেই"));
    }
    next();
  },
];

module.exports = requireRole;
