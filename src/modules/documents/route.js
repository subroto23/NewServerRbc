const express = require("express");
const requireRole = require("../../../Middleware/requireRole");
const { ACCESS } = require("../../lib/roles");
const { createDocument, listDocuments, getDocument, deleteDocument } = require("./controller");

// Generated notices, payslips and reports. Admin only.
const documentsRoute = express.Router();

documentsRoute.get("/", requireRole(ACCESS.admin), listDocuments);
documentsRoute.post("/", requireRole(ACCESS.admin), createDocument);
documentsRoute.get("/:id", requireRole(ACCESS.admin), getDocument);
documentsRoute.delete("/:id", requireRole(ACCESS.admin), deleteDocument);

module.exports = documentsRoute;
