const createHttpError = require("http-errors");

// Must run after VerifyToken.
const verifyAdmin = (req, res, next) => {
  if (req.user?.role !== "admin") {
    return next(createHttpError(403, "শুধুমাত্র অ্যাডমিন এই কাজটি করতে পারবেন"));
  }
  next();
};

module.exports = verifyAdmin;
