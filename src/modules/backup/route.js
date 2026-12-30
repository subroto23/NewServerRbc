const express = require("express");
const cronAuth = require("../../../Middleware/cronAuth");
const requireRole = require("../../../Middleware/requireRole");
const { ACCESS } = require("../../lib/roles");
const { backupToSheets } = require("./sheets");

// Google Sheet-এ ডাটাবেজের কপি: প্রতিদিন cron চালায়, অ্যাডমিন চাইলে এখনই চালাতে পারেন
const backup = express.Router();

const run = async (req, res, next) => {
  try {
    const result = await backupToSheets();
    res.send({ success: true, message: "Google Sheet-এ ব্যাকআপ নেওয়া হয়েছে", payload: result });
  } catch (e) {
    next(e);
  }
};

backup.get("/sheets", cronAuth, run);
backup.post("/sheets", requireRole(ACCESS.admin), run);

module.exports = backup;
