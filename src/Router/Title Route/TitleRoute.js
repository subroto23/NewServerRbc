const express = require("express");
const titlePostController = require("../../Controller/TitleController/TitlePostController");
const titleGetController = require("../../Controller/TitleController/TitleGetController");
const titleGetByIdController = require("../../Controller/TitleController/TitleIdBasedSearch");
const titleUpdateController = require("../../Controller/TitleController/TitleUpdateController");
const titleDeleteController = require("../../Controller/TitleController/TitleDeleteController");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { ACCESS } = require("../../lib/roles");

const TittleRoute = express.Router();
TittleRoute.param("id", validateObjectId);
const admin = requireRole(ACCESS.admin);

TittleRoute.get("/", titleGetController);
TittleRoute.get("/:id", admin, titleGetByIdController);
TittleRoute.post("/create", admin, titlePostController);
TittleRoute.put("/update/:id", admin, titleUpdateController);
TittleRoute.delete("/:id", admin, titleDeleteController);

module.exports = TittleRoute;
