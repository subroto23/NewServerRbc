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
const oncePerDay = require("../../../Middleware/oncePerDay");
const optionalAuth = require("../../../Middleware/optionalAuth");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

const notificaionRoute = express.Router();

// Device tokens are private: only admins can read the list.
notificaionRoute.get("/device/token", requireRole(ACCESS.admin), notificationGetController);
// Apps register their push token right after install, before login.
notificaionRoute.post("/notification", writeLimiter, optionalAuth, notificationPostController);
notificaionRoute.post("/notification/release", writeLimiter, notificationPostController.releaseDevice);
notificaionRoute.post("/chat/notification", VerifyToken, writeLimiter, chatNotificationController);

// Scheduled jobs: vercel.json calls them (except month-due) with CRON_SECRET; an
// outside timer may call them too, each still runs once a day.
notificaionRoute.get("/daily/wish", cronAuth, oncePerDay("daily/wish"), sendDailyWishNotification);
notificaionRoute.get("/daily/wish/evening", cronAuth, oncePerDay("daily/wish/evening"), sendDailyEveningWishNotification);
notificaionRoute.get("/check-birthday-death", cronAuth, oncePerDay("check-birthday-death"), birthdayDeathAnniversaryHandler);
notificaionRoute.get("/events-message", cronAuth, oncePerDay("events-message"), sendDailyEventNotifications);
notificaionRoute.get("/month-due-message", cronAuth, oncePerDay("month-due-message"), sendMonthDueMessage);

module.exports = notificaionRoute;
