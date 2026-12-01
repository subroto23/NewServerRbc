const express = require("express");
const MonthCadaPostController = require("../../Controller/MonthCadaController/MonthCadaPostController");
const MonthCadaGetController = require("../../Controller/MonthCadaController/MonthCadaGetController");
const MonthCadaAdminGetController = require("../../Controller/MonthCadaController/MonthCadaAdminGetController");
const VerifyToken = require("../../../Middleware/verifyToken");
const requireRole = require("../../../Middleware/requireRole");
const { ACCESS } = require("../../lib/roles");

const MonthCadaRoute = express.Router();

MonthCadaRoute.get("/", VerifyToken, MonthCadaGetController);
// Everyone's dues: admins only. Members read their own count from GET "/".
MonthCadaRoute.get("/admin", requireRole(ACCESS.admin), MonthCadaAdminGetController);
MonthCadaRoute.post("/create", requireRole(ACCESS.admin), MonthCadaPostController);

module.exports = MonthCadaRoute;
