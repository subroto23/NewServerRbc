const express = require("express");
const newsPostController = require("../../Controller/NewsController/NewsPostController");
const newsGetController = require("../../Controller/NewsController/NewsGetController");
const newsListController = require("../../Controller/NewsController/NewsListController");
const newsIdBasedController = require("../../Controller/NewsController/NewsIdSearched");
const newsUpdateController = require("../../Controller/NewsController/NewsUpdateController");
const NewsDeleteController = require("../../Controller/NewsController/NewsDeleteController");
const UserGetControllerPost = require("../../Controller/NewsController/UserGetControllerPost");
const VerifyToken = require("../../../Middleware/verifyToken");
const requireRole = require("../../../Middleware/requireRole");
const ownerOrRole = require("../../../Middleware/ownerOrRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { NewsModel } = require("../../Dbconfig/DatabaseConfig");
const { ACCESS } = require("../../lib/roles");
const { revalidateAfter } = require("../../helper/revalidateFrontend");

const NewsRoute = express.Router();
NewsRoute.param("id", validateObjectId);
const contributors = requireRole(ACCESS.contributors);
const ownerOrManager = ownerOrRole(NewsModel, ACCESS.cadaManagers);

NewsRoute.get("/view", newsGetController);
NewsRoute.get("/list", newsListController); // হালকা, পাতা-ভিত্তিক তালিকা (/:id এর আগে থাকতে হবে)
NewsRoute.get("/user/posts", VerifyToken, UserGetControllerPost);
NewsRoute.get("/:id", newsIdBasedController);
NewsRoute.post("/create", contributors, revalidateAfter("news"), newsPostController);
NewsRoute.put("/update/:id", contributors, ownerOrManager, revalidateAfter("news"), newsUpdateController);
NewsRoute.delete("/:id", contributors, ownerOrManager, revalidateAfter("news"), NewsDeleteController);

module.exports = NewsRoute;
