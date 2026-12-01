const express = require("express");
const { revalidateAfter } = require("../../helper/revalidateFrontend");
const { eventsPostController } = require("../../Controller/EventsController/EventController");
const { getEventController } = require("../../Controller/EventsController/GetController");
const getEventUserController = require("../../Controller/EventsController/getEventUserController");
const eventsDeleteController = require("../../Controller/EventsController/EventDeleteControler");
const VerifyToken = require("../../../Middleware/verifyToken");
const requireRole = require("../../../Middleware/requireRole");
const ownerOrRole = require("../../../Middleware/ownerOrRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { EventsModel } = require("../../Dbconfig/DatabaseConfig");
const { ACCESS } = require("../../lib/roles");

const eventRoute = express.Router();
eventRoute.param("id", validateObjectId);

eventRoute.get("/", getEventController);
eventRoute.get("/user/event", VerifyToken, getEventUserController);
eventRoute.post("/create", requireRole(ACCESS.contributors), revalidateAfter("events"), eventsPostController);
eventRoute.delete(
  "/delete/:id",
  requireRole(ACCESS.contributors),
  ownerOrRole(EventsModel, ACCESS.cadaManagers),
  revalidateAfter("events"),
  eventsDeleteController,
);

module.exports = eventRoute;
