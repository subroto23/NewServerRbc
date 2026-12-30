const express = require("express");
const c = require("../../Controller/Cada/campaigns");
const requireRole = require("../../../Middleware/requireRole");
const validateObjectId = require("../../../Middleware/validateObjectId");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

// এক একটি পূজার প্রণামীর তালিকা (দুর্গা পূজা ২০২৬, কালী পূজা ২০২৬ ...)
const CampaignRoute = express.Router();
CampaignRoute.param("id", validateObjectId);
const managers = requireRole(ACCESS.cadaManagers);

CampaignRoute.get("/", requireRole(ACCESS.contributors), c.listCampaigns);
CampaignRoute.get("/:id/card", c.campaignCard); // শেয়ারের প্রিভিউ: লগইন ছাড়া, শুধু মোট হিসাব
CampaignRoute.post("/", managers, writeLimiter, c.createCampaign);
CampaignRoute.patch("/:id", managers, writeLimiter, c.updateCampaign);
CampaignRoute.delete("/:id", requireRole(ACCESS.admin), c.deleteCampaign);

module.exports = CampaignRoute;
