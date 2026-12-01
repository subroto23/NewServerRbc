const express = require("express");
const bottomBannerController = require("./controller");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { ACCESS } = require("../../lib/roles");

const bottomAppsBannerRoutes = express.Router();
bottomAppsBannerRoutes.param("id", validateObjectId);
const admin = requireRole(ACCESS.admin);

bottomAppsBannerRoutes.get("/", bottomBannerController.bottomAppsBannerAllGetController);
bottomAppsBannerRoutes.post("/", admin, bottomBannerController.bottomAppsBannerPostController);
bottomAppsBannerRoutes.delete("/:id", admin, bottomBannerController.bottomAppsBannerDeleteController);

module.exports = bottomAppsBannerRoutes;
