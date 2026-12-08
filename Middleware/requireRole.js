const createHttpError = require("http-errors");
const VerifyToken = require("./verifyToken");
const { permits } = require("../src/lib/permissions");

/** Path without the query string and trailing slash, e.g. "/api/v1/earns". */
const routePath = (req) => (`${req.baseUrl || ""}${req.path || ""}`.replace(/\/+$/, "") || "/");

/** Base role allowed, or a permission granted by the super admin opens this route. */
const hasAccess = (req, allowed) =>
  Boolean(req.user) && (allowed.includes(req.user.role) || permits(req.user.permissions || [], req.method, routePath(req)));

/**
 * requireRole(["admin", "moderator"]) -> [VerifyToken, roleCheck]
 * Use it in a route definition in place of VerifyToken.
 */
const requireRole = (allowed) => [
  VerifyToken,
  (req, res, next) => {
    if (!hasAccess(req, allowed)) {
      return next(createHttpError(403, "এই কাজের অনুমতি আপনার নেই"));
    }
    next();
  },
];

requireRole.hasAccess = hasAccess;
module.exports = requireRole;
