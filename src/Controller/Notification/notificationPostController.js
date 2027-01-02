const createHttpError = require("http-errors");
const { notification } = require("../../Dbconfig/DatabaseConfig");
const { cleanText } = require("../../lib/money");

const MAX_UNVERIFIED = 5;
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * POST /api/v1/notification { token, email, name }
 * একটি ডিভাইস = একটি সারি (টোকেন দিয়ে চেনা)। লগইন থাকলে ই-মেইল আসে অ্যাকাউন্ট থেকে (verified: true);
 * লগইন ছাড়া পাঠালে নতুন সারি হয় (verified: false), কারো আগের ডিভাইস বদলায় না।
 */
const notificationPostController = async (req, res, next) => {
  try {
    const token = text(req.body?.token, 4096);
    const verified = Boolean(req.user);
    const email = verified ? req.user.email : text(req.body?.email, 200);
    const name = cleanText(req.body?.name, 120) || req.user?.name || "";
    if (!token || !/^[^\s@]+@[^\s@]+$/.test(email)) throw createHttpError(400, "Email and token are required");

    const now = new Date();
    const known = await notification.findOne({ token });
    if (known) {
      const same = known.email === email;
      if (!same || (verified && known.verified !== true)) {
        await notification.updateOne(
          { _id: known._id },
          { $set: { email, name: name || (same ? known.name : "") || "", verified: verified || (same && known.verified !== false), updatedAt: now } },
        );
      }
      return res.status(200).json({ success: true, message: "Token already valid" });
    }

    if (!verified) {
      const extra = await notification.find({ email, verified: false }).sort({ createdAt: -1 }).skip(MAX_UNVERIFIED - 1).toArray();
      if (extra.length) await notification.deleteMany({ _id: { $in: extra.map((x) => x._id) } });
    }
    const result = await notification.insertOne({ email, token, name, verified, createdAt: now, updatedAt: now });
    return res.status(201).json({ success: true, message: "Notification token saved successfully", insertedId: result.insertedId });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/notification/release { token } — লগআউটের পর। সবার জন্য পাঠানো খবর আগের মতোই আসে, কিন্তু কারো
 * ব্যক্তিগত খবর (যেমন প্রশ্নের জবাব) এই ফোনে আর আসে না। আবার লগইন করলে ফোনটি নিজে থেকে যাচাই হয়।
 */
const releaseDevice = async (req, res, next) => {
  try {
    const token = text(req.body?.token, 4096);
    if (!token) throw createHttpError(400, "Token is required");
    await notification.updateOne({ token }, { $set: { verified: false, updatedAt: new Date() } });
    return res.json({ success: true });
  } catch (error) {
    next(error);
  }
};

module.exports = notificationPostController;
module.exports.releaseDevice = releaseDevice;
