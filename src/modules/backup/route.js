const express = require("express");
const cronAuth = require("../../../Middleware/cronAuth");
const requireRole = require("../../../Middleware/requireRole");
const { ACCESS } = require("../../lib/roles");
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
backup.post("/sheets", requireRole(ACCESS.admin), run);
backup.get("/status", requireRole(ACCESS.admin), async (req, res, next) => {
  try {
    res.send({ success: true, payload: await mirror.info() });
  } catch (e) {
    next(e);
  }
});

module.exports = backup;
