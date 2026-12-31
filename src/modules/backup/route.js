const express = require("express");
const cronAuth = require("../../../Middleware/cronAuth");
const createHttpError = require("http-errors");
const VerifyToken = require("../../../Middleware/verifyToken");

/** ব্যাকআপ শুধু সুপার অ্যাডমিন (role: admin) দেখেন ও চালান; আলাদা অনুমতি দিয়েও খোলে না। */
const superAdmin = [VerifyToken, (req, res, next) => (req.user?.role === "admin" ? next() : next(createHttpError(403, "এই কাজের অনুমতি আপনার নেই")))];
const mirror = require("./mirror");

/**
 * Google Sheet-এ ডাটাবেজের কপি।
 * প্রতিটি লেখা নিজে থেকেই শিটে যায় (mirror.js); এখানে পুরো ব্যাকআপ ও অবস্থা দেখা।
 * cron প্রতিদিন একবার পুরোটা লেখে; অ্যাডমিন চাইলে এখনই চালাতে পারেন।
 */
const backup = express.Router();

const run = async (req, res, next) => {
  try {
    const result = await mirror.fullNow();
    res.send({ success: true, message: "Google Sheet-এ পুরো ব্যাকআপ নেওয়া হয়েছে", payload: result });
  } catch (e) {
    next(e);
  }
};

backup.get("/sheets", cronAuth, run);
backup.post("/sheets", superAdmin, run);
backup.get("/status", superAdmin, async (req, res, next) => {
  try {
    res.send({ success: true, payload: await mirror.info() });
  } catch (e) {
    next(e);
  }
});

module.exports = backup;
