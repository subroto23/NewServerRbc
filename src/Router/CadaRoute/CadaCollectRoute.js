const express = require("express");
const cadaPostController = require("../../Controller/Cada/CadaPostController");
const cadaGetController = require("../../Controller/Cada/CadaGetController");
const CadaUpdateController = require("../../Controller/Cada/CadaUpdateController");
const cadaGetByIdController = require("../../Controller/Cada/cadaGetByIdController");
const cadaDeleteById = require("../../Controller/Cada/CadaDeleteById");
const ledger = require("../../Controller/Cada/cadaLedger");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

const CadaRoute = express.Router();
CadaRoute.param("id", validateObjectId);
const managers = requireRole(ACCESS.cadaManagers);

// Puja contributions are not public: signed-in contributors only.
CadaRoute.get("/", requireRole(ACCESS.contributors), cadaGetController);
CadaRoute.get("/:id", managers, cadaGetByIdController);
CadaRoute.get("/:id/payments", managers, ledger.listPayments);
CadaRoute.post("/create", managers, writeLimiter, cadaPostController);
CadaRoute.post("/bulk", managers, writeLimiter, ledger.bulkAdd);
CadaRoute.post("/:id/payments", managers, writeLimiter, ledger.addPayment);
CadaRoute.patch("/:id/payments/:payId", managers, writeLimiter, ledger.setHolder);
CadaRoute.get("/:id/receipt", managers, ledger.receipt);
CadaRoute.patch("/update/:id", managers, writeLimiter, CadaUpdateController);
CadaRoute.delete("/:id", requireRole(ACCESS.admin), cadaDeleteById);

module.exports = CadaRoute;
