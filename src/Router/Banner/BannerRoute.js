const express = require("express");
const { revalidateAfter } = require("../../helper/revalidateFrontend");
const bannerPostController = require("../../Controller/banner/bannerPostController");
const bannerAllGetController = require("../../Controller/banner/BannnerGetController");
const bannerDeleteController = require("../../Controller/banner/bannerDeleteController");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { ACCESS } = require("../../lib/roles");

const bannerRouter = express.Router();
bannerRouter.param("id", validateObjectId);

bannerRouter.get("/banners", bannerAllGetController);
bannerRouter.post("/create-banner", requireRole(ACCESS.admin), revalidateAfter("banners"), bannerPostController);
bannerRouter.delete("/banners/delete/:id", requireRole(ACCESS.admin), revalidateAfter("banners"), bannerDeleteController);

module.exports = bannerRouter;
