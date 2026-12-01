const express = require("express");
const c = require("./controller");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

const earnRoutes = express.Router();
earnRoutes.param("id", validateObjectId);
const admin = requireRole(ACCESS.admin);

earnRoutes.get("/", c.getAllEarnController);
earnRoutes.get("/:id", c.getSingleEarnController);
earnRoutes.post("/create-earns", admin, writeLimiter, c.createEarnController);
earnRoutes.patch("/update", admin, writeLimiter, c.updateEarnController);
earnRoutes.patch("/update/:id", admin, writeLimiter, c.updateEarnController);
earnRoutes.delete("/delete/:id", admin, c.deleteEarnController);
// The web app calls DELETE /:id
earnRoutes.delete("/:id", admin, c.deleteEarnController);

module.exports = earnRoutes;
