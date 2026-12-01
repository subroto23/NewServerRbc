const express = require("express");
const createHttpError = require("http-errors");
const requireRole = require("../../../Middleware/requireRole");
const { writeLimiter } = require("../../../Middleware/security");
const sendPushNotification = require("../../Controller/Notification/pushNotification");
const { cleanText } = require("../../lib/money");
const { ACCESS } = require("../../lib/roles");

const broadcastRoute = express.Router();

/**
 * Sends a push notification to every registered device. Replaces the old
 * browser-side FCM call, which exposed the server key to every visitor.
 */
broadcastRoute.post("/", requireRole(ACCESS.contributors), writeLimiter, async (req, res, next) => {
  try {
    const title = cleanText(req.body?.title, 120);
    const description = cleanText(req.body?.body ?? req.body?.description, 500);
    if (!title) throw createHttpError(400, "শিরোনাম লিখুন");
    const image = typeof req.body?.image === "string" && /^https:\/\//.test(req.body.image) ? req.body.image : undefined;
    await sendPushNotification({ title, description, ...(image ? { imageLink: image } : {}) });
    res.status(200).json({ success: true, message: "নোটিফিকেশন পাঠানো হয়েছে" });
  } catch (error) {
    next(error);
  }
});

module.exports = broadcastRoute;
