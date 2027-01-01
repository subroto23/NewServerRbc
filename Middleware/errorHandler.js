const { isProduction } = require("../src/secret");

const notFound = (req, res) => {
  res.status(404).json({ success: false, message: "রুটটি পাওয়া যায়নি" });
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    console.error(`[${req.method} ${req.path}] after response:`, err.message);
    return;
  }
  let status = err.status || err.statusCode || 500;
  if (err.type === "entity.too.large") status = 413;
  if (err.type === "entity.parse.failed") status = 400;
  if (status < 400 || status > 599) status = 500;
  // একই জিনিস দুবার (ডাটাবেজের unique নিয়ম): সার্ভারের ত্রুটি নয়, ব্যবহারকারীকে স্পষ্ট বলা
  let message = err.message;
  if (err.code === 11000) {
    status = 409;
    const dup = err.keyValue && Object.values(err.keyValue).filter((v) => typeof v === "string").join(", ");
    message = dup ? `“${dup}” আগে থেকেই আছে` : "এটি আগে থেকেই আছে";
  }
  // ডাটাবেজের সাথে সংযোগ সাময়িক বিচ্ছিন্ন: আবার চেষ্টা করলে চলবে
  if (/Topology is closed|MongoServerSelectionError|MongoNetworkError|ECONNRESET|EPIPE|connection .* closed/i.test(`${err.name} ${err.message}`)) {
    status = 503;
    message = "সংযোগে সাময়িক সমস্যা, কয়েক সেকেন্ড পরে আবার চেষ্টা করুন";
    require("../src/Dbconfig/DatabaseConfig").markDown?.();
  }

  if (status >= 500) {
    console.error(`[${req.method} ${req.originalUrl}]`, err);
  }

  const exposeMessage = status < 500 || status === 503 || !isProduction;
  res.status(status).json({
    success: false,
    message: exposeMessage && message ? message : "সার্ভারে সমস্যা হয়েছে, আবার চেষ্টা করুন",
  });
};

module.exports = { notFound, errorHandler };
