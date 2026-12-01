const express = require("express");
const rateLimit = require("express-rate-limit");
const csvOrPdfController = require("./csvOrPdfDownlo9ad");
const requireRole = require("../../../Middleware/requireRole");
const { ACCESS } = require("../../lib/roles");

const csvOrPdfRoute = express.Router();

// PDF generation is CPU heavy; keep it from being used to overload the server.
const pdfLimiter = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });

// The full accounts report is for admins only.
csvOrPdfRoute.get("/pdf", requireRole(ACCESS.admin), pdfLimiter, csvOrPdfController.getAllEarnPdfGenerator);

module.exports = csvOrPdfRoute;
