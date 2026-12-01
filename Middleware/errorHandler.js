const { isProduction } = require("../src/secret");

const notFound = (req, res) => {
  res.status(404).json({ success: false, message: "রুটটি পাওয়া যায়নি" });
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  let status = err.status || err.statusCode || 500;
  if (err.type === "entity.too.large") status = 413;
  if (err.type === "entity.parse.failed") status = 400;
  if (status < 400 || status > 599) status = 500;

  if (status >= 500) {
    console.error(`[${req.method} ${req.originalUrl}]`, err);
  }

  const exposeMessage = status < 500 || !isProduction;
  res.status(status).json({
    success: false,
    message: exposeMessage && err.message ? err.message : "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন",
  });
};

module.exports = { notFound, errorHandler };
