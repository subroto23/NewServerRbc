const express = require("express");
const notificationGetController = require("../../Controller/Notification/notificationGetController");
const notificationPostController = require("../../Controller/Notification/notificationPostController");
const chatNotificationController = require("../../Controller/Notification/notificationChatController");
const sendDailyWishNotification = require("../../Controller/Notification/everyDayWishing");
const birthdayDeathAnniversaryHandler = require("../../Controller/Notification/BirthdayAndDethWish");
const sendDailyEventNotifications = require("../../Controller/Notification/evenDayPushMessage");
const sendMonthDueMessage = require("../../Controller/Notification/monthDueMessage");
const sendDailyEveningWishNotification = require("../../Controller/Notification/everyDayEveningWishing");
const VerifyToken = require("../../../Middleware/verifyToken");
const requireRole = require("../../../Middleware/requireRole");
const cronAuth = require("../../../Middleware/cronAuth");
const optionalAuth = require("../../../Middleware/optionalAuth");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

const notificaionRoute = express.Router();

// Device tokens are private: only admins can read the list.
notificaionRoute.get("/device/token", requireRole(ACCESS.admin), notificationGetController);
// Apps register their push token right after install, before login.
notificaionRoute.post("/notification", writeLimiter, optionalAuth, notificationPostController);
notificaionRoute.post("/chat/notification", VerifyToken, writeLimiter, chatNotificationController);

// Scheduled jobs (called by the cron service with CRON_SECRET).
notificaionRoute.get("/daily/wish", cronAuth, sendDailyWishNotification);
notificaionRoute.get("/daily/wish/evening", cronAuth, sendDailyEveningWishNotification);
notificaionRoute.get("/check-birthday-death", cronAuth, birthdayDeathAnniversaryHandler);
notificaionRoute.get("/events-message", cronAuth, sendDailyEventNotifications);
notificaionRoute.get("/month-due-message", cronAuth, sendMonthDueMessage);

module.exports = notificaionRoute;
