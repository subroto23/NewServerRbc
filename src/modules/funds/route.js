const express = require("express");
const c = require("./controller");
const VerifyToken = require("../../../Middleware/verifyToken");
const requireRole = require("../../../Middleware/requireRole");
const { writeLimiter } = require("../../../Middleware/security");
const { ACCESS } = require("../../lib/roles");

/**
 * লগইন থাকলে ব্যবহারকারী চেনা হয়, না থাকলেও অনুরোধ চলে (public ইভেন্ট সবাই দেখতে পারেন)।
 * কে কী পারবেন তা controller ইভেন্টের টিম দেখে ঠিক করে।
 */
const optionalAuth = (req, res, next) => {
  if (!/^Bearer \S+/.test(req.headers.authorization || "")) return next();
  VerifyToken(req, res, (err) => {
    if (err) req.user = undefined;
    next();
  });
};
const signedIn = VerifyToken;

const funds = express.Router();

funds.get("/", optionalAuth, c.listEvents);
funds.get("/campaigns", signedIn, c.campaignOptions);
funds.post("/", requireRole(ACCESS.admin), writeLimiter, c.createEvent);
// তৈরি ফর্দের তালিকা ও টিমের জন্য মানুষ খোঁজা ("/:id"-এর আগে থাকতে হবে)
funds.get("/catalog", signedIn, c.catalog);
funds.post("/catalog", signedIn, writeLimiter, c.catalogAdd);
funds.patch("/catalog-group", signedIn, writeLimiter, c.catalogGroup);
funds.patch("/catalog/:cid", signedIn, writeLimiter, c.catalogEdit);
funds.delete("/catalog/:cid", signedIn, writeLimiter, c.catalogRemove);
funds.get("/people", signedIn, c.findPeople);
funds.get("/:id", optionalAuth, c.overview);
funds.patch("/:id", signedIn, writeLimiter, c.updateEvent);

funds.get("/:id/entries", optionalAuth, c.listEntries);
funds.post("/:id/entries", signedIn, writeLimiter, c.createEntry);
funds.patch("/:id/entries/:eid", signedIn, writeLimiter, c.updateEntry);
funds.post("/:id/review", signedIn, writeLimiter, c.review);

funds.post("/:id/items", signedIn, writeLimiter, c.createItem);
funds.patch("/:id/items/:iid", signedIn, writeLimiter, c.updateItem);
funds.delete("/:id/items/:iid", signedIn, writeLimiter, c.removeItem);
funds.patch("/:id/groups", signedIn, writeLimiter, c.renameGroup);

funds.post("/:id/pledges", signedIn, writeLimiter, c.createPledge);
funds.patch("/:id/pledges/:pid", signedIn, writeLimiter, c.updatePledge);

module.exports = funds;
