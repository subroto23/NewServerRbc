const express = require("express");
const DueGetController = require("../../Controller/DueController/DueGetController");
const DueIdBasedSearchController = require("../../Controller/DueController/DueIdBasedSearch");
const DuePostController = require("../../Controller/DueController/DuePostController");
const DueUpdateController = require("../../Controller/DueController/DueUpdateController");
const DueDeleteController = require("../../Controller/DueController/DueDeleteController");
const ledger = require("../../Controller/DueController/dueLedger");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

const DueRoute = express.Router();
DueRoute.param("id", validateObjectId);
DueRoute.param("txId", validateObjectId);
const admin = requireRole(ACCESS.admin);

DueRoute.get("/", requireRole(ACCESS.members), DueGetController);
DueRoute.get("/:id", requireRole(ACCESS.members), DueIdBasedSearchController);
DueRoute.get("/:id/transactions", requireRole(ACCESS.members), ledger.listTransactions);

DueRoute.post("/create", admin, writeLimiter, DuePostController);
DueRoute.post("/:id/transactions", admin, writeLimiter, ledger.addTransaction);
DueRoute.post("/:id/transactions/:txId/reverse", admin, writeLimiter, ledger.reverseTransaction);
DueRoute.put("/update/:id", admin, writeLimiter, DueUpdateController);
DueRoute.delete("/:id", admin, DueDeleteController);

module.exports = DueRoute;
