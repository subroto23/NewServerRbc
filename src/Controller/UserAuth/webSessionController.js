const createHttpError = require("http-errors");
const admin = require("../../lib/firebaseAdmin");
const { authUser } = require("../../Dbconfig/DatabaseConfig");

/**
 * POST /api/auth/web-session  →  { token }
 *
 * মোবাইল অ্যাপে একবার লগইন করলে অ্যাপের ভেতরে খোলা ওয়েব পাতাতেও (তহবিল, ড্যাশবোর্ড) একই অ্যাকাউন্ট
 * চালু থাকে। অ্যাপ নিজের Firebase ID token দেয়, বদলে একই uid-এর এককালীন Firebase custom token পায়।
 * uid আসে শুধু যাচাই করা টোকেন থেকে; অনুরোধের body থেকে কিছু নেওয়া হয় না।
 */
const webSessionController = async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    const idToken = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!idToken) throw createHttpError(401, "Firebase ID token প্রয়োজন");

    let firebaseUser;
    try {
      firebaseUser = await admin.auth().verifyIdToken(idToken, true);
    } catch {
      throw createHttpError(401, "লগইন যাচাই করা যায়নি, আবার লগইন করুন");
    }

    const emails = [firebaseUser.email, firebaseUser.email?.toLowerCase()].filter(Boolean);
    const account = emails.length ? await authUser.findOne({ email: { $in: emails } }, { projection: { disabled: 1 } }) : null;
    if (account?.disabled) throw createHttpError(403, "অ্যাকাউন্টটি বন্ধ করা হয়েছে");

    const token = await admin.auth().createCustomToken(firebaseUser.uid);
    res.set("Cache-Control", "no-store");
    return res.status(200).json({ token });
  } catch (error) {
    next(error);
  }
};

module.exports = webSessionController;
