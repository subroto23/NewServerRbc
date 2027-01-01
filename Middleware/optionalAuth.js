const VerifyToken = require("./verifyToken");

/** লগইন থাকলে req.user বসে; না থাকলে বা মেয়াদ শেষ হলে অতিথি হিসেবে চলে। */
const optionalAuth = (req, res, next) => {
  if (!/^Bearer \S+/.test(req.headers.authorization || "")) return next();
  VerifyToken(req, res, (err) => {
    if (err) req.user = undefined;
    next();
  });
};

module.exports = optionalAuth;
