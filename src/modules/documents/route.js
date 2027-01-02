const express = require("express");
const requireRole = require("../../../Middleware/requireRole");
const { ACCESS } = require("../../lib/roles");
const { createDocument, listDocuments, getDocument } = require("./controller");

// Generated notices, payslips and reports. Admin, or a permission for that kind (see controller.js).
// Records are permanent: there is no delete route on purpose (audit trail).
const documentsRoute = express.Router();

documentsRoute.get("/", requireRole(ACCESS.admin), listDocuments);
documentsRoute.post("/", requireRole(ACCESS.admin), createDocument);
documentsRoute.get("/:id", requireRole(ACCESS.admin), getDocument);

module.exports = documentsRoute;
