const express = require("express");
const appPostController = require("./controller");
const VerifyToken = require("../../../Middleware/verifyToken");
const optionalAuth = require("../../../Middleware/optionalAuth");
const ownerOrRole = require("../../../Middleware/ownerOrRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { writeLimiter } = require("../../../Middleware/security");
const { postAppsCollection } = require("../../Dbconfig/DatabaseConfig");
const { ACCESS } = require("../../lib/roles");

const appPostsRoute = express.Router();
appPostsRoute.param("id", validateObjectId);

appPostsRoute.get("/", optionalAuth, appPostController.appPostAllGetController);
appPostsRoute.get("/user/posts", VerifyToken, appPostController.appPostUserGetController);
appPostsRoute.get("/:id", optionalAuth, appPostController.appPostIdBasedController);
appPostsRoute.post("/", VerifyToken, writeLimiter, appPostController.appPostCreateController);
appPostsRoute.delete(
  "/:id",
  VerifyToken,
  ownerOrRole(postAppsCollection, ACCESS.cadaManagers),
  appPostController.appPostDeleteController,
);

module.exports = appPostsRoute;
