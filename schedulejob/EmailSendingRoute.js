const express = require("express");
const EventsSendSms = require("./EventEmailSending");
const MonthCadaDueSms = require("./allusersSendEmail");
const enventSmsSendAutometic = require("./eventSmsSendAutometic");
const monthCadaAutometicSend = require("./monthCadaAutoSma/monthCadaAutometic");
const requireRole = require("../Middleware/requireRole");
const cronAuth = require("../Middleware/cronAuth");
const { ACCESS } = require("../src/lib/roles");

const smsSendRoute = express.Router();
const admin = requireRole(ACCESS.admin);

smsSendRoute.post("/events", admin, EventsSendSms);
smsSendRoute.post("/month-cada/due", admin, MonthCadaDueSms);
// "auto" endpoints are hit by the scheduler, not by a person.
smsSendRoute.post("/events/auto", cronAuth, enventSmsSendAutometic);
smsSendRoute.post("/month-cada/auto", cronAuth, monthCadaAutometicSend);

module.exports = smsSendRoute;
