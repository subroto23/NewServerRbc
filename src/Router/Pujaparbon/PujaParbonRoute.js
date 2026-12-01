const express = require("express");
const { revalidateAfter } = require("../../helper/revalidateFrontend");
const PujaparbonPostController = require("../../Controller/PujaParbon/PujaparbonPostController");
const PujaparbonGetController = require("../../Controller/PujaParbon/PujaparbonGetController");
const pujaParbonSingleGet = require("../../Controller/PujaParbon/pujaParbonSingleGet");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { ACCESS } = require("../../lib/roles");

const pujaparbonRoute = express.Router();
pujaparbonRoute.param("id", validateObjectId);

pujaparbonRoute.get("/", PujaparbonGetController);
pujaparbonRoute.get("/single/puja/:id", pujaParbonSingleGet);
pujaparbonRoute.post("/create", requireRole(ACCESS.admin), revalidateAfter("puja"), PujaparbonPostController);

module.exports = pujaparbonRoute;
