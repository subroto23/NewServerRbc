const express = require("express");
const c = require("./controller");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

const spendRoutes = express.Router();
spendRoutes.param("id", validateObjectId);
const admin = requireRole(ACCESS.admin);
// Club finances are not public: members (admin, moderator, rbc) only.
const members = requireRole(ACCESS.members);

spendRoutes.get("/", members, c.getAllSpendController);
spendRoutes.get("/:id", members, c.getSingleSpendController);
spendRoutes.post("/create-spends", admin, writeLimiter, c.createSpendController);
spendRoutes.patch("/update", admin, writeLimiter, c.updateSpendController);
spendRoutes.patch("/update/:id", admin, writeLimiter, c.updateSpendController);
spendRoutes.delete("/delete/:id", admin, c.deleteSpendController);
// The web app calls DELETE /:id
spendRoutes.delete("/:id", admin, c.deleteSpendController);

module.exports = spendRoutes;
