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
funds.get("/campaigns/:cid/names", signedIn, c.campaignNames);
funds.post("/", requireRole(ACCESS.admin), writeLimiter, c.createEvent);
// তৈরি ফর্দের তালিকা ও টিমের জন্য মানুষ খোঁজা ("/:id"-এর আগে থাকতে হবে)
funds.get("/catalog", signedIn, c.catalog);
funds.post("/catalog", signedIn, writeLimiter, c.catalogAdd);
funds.patch("/catalog-group", signedIn, writeLimiter, c.catalogGroup);
funds.patch("/catalog/:cid", signedIn, writeLimiter, c.catalogEdit);
funds.delete("/catalog/:cid", signedIn, writeLimiter, c.catalogRemove);
funds.get("/people", signedIn, c.findPeople);
// সবার জন্য খোলা কর্মসূচির তালিকা ("/:id"-এর আগে)
funds.get("/public-list", require("./plan").publicList);
// সুপার অ্যাডমিন: লুকানো, মুছে ফেলা, ফিরিয়ে আনা
funds.get("/trash", signedIn, c.trashEvents);
funds.get("/:id", optionalAuth, c.overview);
funds.patch("/:id", signedIn, writeLimiter, c.updateEvent);
funds.delete("/:id", signedIn, writeLimiter, c.removeEvent);
funds.patch("/:id/hidden", signedIn, writeLimiter, c.setHidden);
funds.get("/:id/trash", signedIn, c.trash);
funds.post("/:id/restore", signedIn, writeLimiter, c.restore);
funds.post("/:id/purge", signedIn, writeLimiter, c.purge);

funds.get("/:id/entries", optionalAuth, c.listEntries);
funds.post("/:id/entries", signedIn, writeLimiter, c.createEntry);
funds.patch("/:id/entries/:eid", signedIn, writeLimiter, c.updateEntry);
funds.delete("/:id/entries/:eid", signedIn, writeLimiter, c.removeEntry);
funds.post("/:id/review", signedIn, writeLimiter, c.review);
// একজনের হাতের টাকার বিবরণী (ম্যানেজার সবারটা, সহকারী নিজেরটা) ও ক্যাশ মেলানো (ম্যানেজার)
funds.get("/:id/statement", signedIn, c.statement);
funds.post("/:id/cash-checks", signedIn, writeLimiter, c.cashCheck);

funds.post("/:id/items", signedIn, writeLimiter, c.createItem);
funds.patch("/:id/items/:iid", signedIn, writeLimiter, c.updateItem);
funds.delete("/:id/items/:iid", signedIn, writeLimiter, c.removeItem);
funds.patch("/:id/groups", signedIn, writeLimiter, c.renameGroup);

funds.post("/:id/pledges", signedIn, writeLimiter, c.createPledge);
funds.patch("/:id/pledges/:pid", signedIn, writeLimiter, c.updatePledge);
funds.post("/:id/pledges/:pid/pay", signedIn, writeLimiter, c.payPledge);
funds.get("/:id/pledges/:pid/receipt", signedIn, c.pledgeReceipt);
funds.patch("/:id/pledges/:pid/payments/:payId", signedIn, writeLimiter, c.pledgePayHolder);
// প্রণামীর তালিকা: খোলা/যুক্ত করা (ম্যানেজার), প্রণামী পাতায় দেখানো ও আলাদা করা (সুপার অ্যাডমিন)
funds.post("/:id/pronami", signedIn, writeLimiter, c.linkPronami);
funds.patch("/:id/pronami", signedIn, writeLimiter, c.pronamiShow);
funds.delete("/:id/pronami", signedIn, writeLimiter, c.unlinkPronami);
funds.delete("/:id/pledges/:pid", signedIn, writeLimiter, c.removePledge);

// আয়োজন: কর্মসূচি, দায়িত্ব, কাজ, দান সামগ্রী, সেবা, মণ্ডপে দান, ধার আনা মালামাল
const plan = require("./plan");
funds.get("/:id/plan", signedIn, plan.list);
funds.post("/:id/plan", signedIn, writeLimiter, plan.create);
funds.patch("/:id/plan/:rid", signedIn, writeLimiter, plan.update);
funds.patch("/:id/plan-public", signedIn, writeLimiter, plan.setPublic);
// সবার জন্য খোলা পাতা (লগইন লাগে না; ম্যানেজার চালু করলে)
funds.get("/:id/public", plan.publicPage);

module.exports = funds;
