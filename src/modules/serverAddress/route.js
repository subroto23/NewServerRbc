const express = require("express");
const createHttpError = require("http-errors");
const requireRole = require("../../../Middleware/requireRole");
const { ROLES } = require("../../lib/roles");
const { appSettings } = require("../../Dbconfig/DatabaseConfig");
const { sign, cleanAddress, isOurServer, isOurServerCached } = require("./address");

const route = express.Router();
const ID = "serverAddress";

// শুধু সুপার অ্যাডমিন: বাড়তি অনুমতি পাওয়া কেউও অ্যাপের সার্ভার বদলাতে পারে না
const superAdmin = [
  ...requireRole([ROLES.ADMIN]),
  (req, res, next) => next(req.user.role === ROLES.ADMIN ? undefined : createHttpError(403, "শুধু সুপার অ্যাডমিন সার্ভারের ঠিকানা বদলাতে পারেন")),
];
const noStore = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};

// অ্যাপ জিজ্ঞেস করে: এখান থেকে অন্য কোথাও যেতে হবে কি না। ডাটাবেজে হাতে লেখা ঠিকানাও যাচাই ছাড়া যায় না।
route.get("/", noStore, async (req, res, next) => {
  try {
    const doc = await appSettings.findOne({ _id: ID });
    const address = cleanAddress(doc?.address);
    const here = address && new URL(address).host === req.headers.host;
    res.send({ next: address && !here && (await isOurServerCached(address)) ? address : null });
  } catch (error) {
    next(error);
  }
});

// নতুন ঠিকানা যাচাইয়ের সময় পুরাতন সার্ভার এটি ডাকে
route.get("/proof", noStore, (req, res, next) => {
  const nonce = String(req.query.nonce || "");
  if (!/^[0-9a-f]{48}$/.test(nonce)) return next(createHttpError(400, "অবৈধ অনুরোধ"));
  res.send({ proof: sign(String(req.headers.host || "").toLowerCase(), nonce) });
});

const view = async (doc) => {
  const address = cleanAddress(doc?.address);
  return { address: address || "", verified: address ? await isOurServer(address) : false, updatedBy: doc?.updatedBy || "", updatedAt: doc?.updatedAt || null };
};

route.get("/address", noStore, superAdmin, async (req, res, next) => {
  try {
    res.send(await view(await appSettings.findOne({ _id: ID })));
  } catch (error) {
    next(error);
  }
});

// { address: "https://..." } ; ফাঁকা দিলে মুছে যায় (অ্যাপ এই সার্ভারেই থাকে)
route.put("/address", superAdmin, async (req, res, next) => {
  try {
    const raw = String(req.body?.address ?? "").trim();
    const address = raw ? cleanAddress(raw) : "";
    if (address === null) throw createHttpError(400, "পুরো ঠিকানা দিন, যেমন https://api.rbcweb.site");
    if (address && !(await isOurServer(address))) {
      throw createHttpError(400, "এই ঠিকানায় আমাদের সার্ভার পাওয়া যায়নি। নতুন ঠিকানায় সার্ভার চালু করে, একই AUTH_ACCESS_KEY_TOKEN দিয়ে আবার চেষ্টা করুন");
    }
    const before = await appSettings.findOne({ _id: ID });
    const doc = { address, updatedBy: req.user.email, updatedAt: new Date() };
    await appSettings.updateOne({ _id: ID }, { $set: doc }, { upsert: true });
    req.audit = { before, after: doc, note: address ? `অ্যাপের সার্ভারের ঠিকানা: ${address}` : "অ্যাপের সার্ভারের ঠিকানা মুছে দেওয়া হয়েছে" };
    res.send({ address, verified: Boolean(address), updatedBy: doc.updatedBy, updatedAt: doc.updatedAt });
  } catch (error) {
    next(error);
  }
});

module.exports = route;
