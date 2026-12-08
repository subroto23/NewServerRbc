const jwt = require("jsonwebtoken");
const createHttpError = require("http-errors");
const { authAccessKey } = require("../src/secret");
const { authUser } = require("../src/Dbconfig/DatabaseConfig");
const { effectivePermissions } = require("../src/lib/access");

const TOKEN_ISSUER = "rbc-server";

const readBearer = (req) => {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token || token === "null" || token === "undefined") {
    return null;
  }
  return token;
};

/**
 * Verifies the access token and loads the account from the database, so a
 * role change or a deleted account takes effect on the very next request
 * instead of waiting for the token to expire.
 */
const VerifyToken = async (req, res, next) => {
  try {
    const token = readBearer(req);
    if (!token) throw createHttpError(401, "লগইন করা প্রয়োজন");

    let claims;
    try {
      claims = jwt.verify(token, authAccessKey, {
        algorithms: ["HS256"],
        issuer: TOKEN_ISSUER,
      });
    } catch {
      throw createHttpError(401, "সেশনের মেয়াদ শেষ, আবার লগইন করুন");
    }

    const account = await authUser.findOne(
      { email: claims.email },
      { projection: { email: 1, name: 1, role: 1, disabled: 1, extraRoles: 1, permissions: 1 } },
    );
    if (!account || account.disabled) {
      throw createHttpError(401, "অ্যাকাউন্টটি পাওয়া যায়নি");
    }

    req.user = {
      id: account._id,
      email: account.email,
      name: account.name,
      role: account.role || "user",
      // Extra access granted by the super admin (custom roles + direct grants).
      permissions: account.role === "admin" ? [] : await effectivePermissions(account),
    };
    // Older controllers read req.decoded; keep it in sync with the database.
    req.decoded = { email: account.email, name: account.name, role: req.user.role };
    next();
  } catch (error) {
    next(error);
  }
};

VerifyToken.TOKEN_ISSUER = TOKEN_ISSUER;
module.exports = VerifyToken;
