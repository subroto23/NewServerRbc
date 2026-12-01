const express = require("express");
const topBannerController = require("./controller");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { ACCESS } = require("../../lib/roles");

const topAppsBannerRoutes = express.Router();
topAppsBannerRoutes.param("id", validateObjectId);
const admin = requireRole(ACCESS.admin);

topAppsBannerRoutes.get("/", topBannerController.topAppsBannerAllGetController);
topAppsBannerRoutes.post("/", admin, topBannerController.topAppsBannerPostController);
topAppsBannerRoutes.delete("/:id", admin, topBannerController.topAppsBannerDeleteController);

module.exports = topAppsBannerRoutes;
