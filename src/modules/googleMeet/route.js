const express = require("express");
const requireRole = require("../../../Middleware/requireRole");
const optionalAuth = require("../../../Middleware/optionalAuth");
const { ACCESS } = require("../../lib/roles");
const { googleMeetCreateUpdateController, googleMeetGetController } = require("./controller");

const googleMeetRoute = express.Router();

googleMeetRoute.get("/", optionalAuth, googleMeetGetController);
googleMeetRoute.post("/", requireRole(ACCESS.admin), googleMeetCreateUpdateController);

module.exports = googleMeetRoute;
