const jwt = require("jsonwebtoken");
const createHttpError = require("http-errors");
const admin = require("../../lib/firebaseAdmin");
const { authUser } = require("../../Dbconfig/DatabaseConfig");
const { authAccessKey, accessTokenTtl } = require("../../secret");
const { TOKEN_ISSUER } = require("../../../Middleware/verifyToken");
const { ensureUsername } = require("../../lib/username");

const cleanName = (value) =>
  typeof value === "string" ? value.replace(/[<>]/g, "").trim().slice(0, 80) : "";

/**
 * Exchanges a Firebase ID token for an API access token.
 *
 * The client proves who it is with the Firebase ID token; the email comes from
 * that verified token and the role always comes from our database. Nothing in
 * the request body can choose an identity or a role.
 */
const UserAuthPostController = async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    const idToken = header.startsWith("Bearer ") ? header.slice(7) : req.body?.idToken;
    if (!idToken || typeof idToken !== "string") {
      throw createHttpError(401, "Firebase ID token প্রয়োজন");
    }

    let firebaseUser;
    try {
      firebaseUser = await admin.auth().verifyIdToken(idToken, true);
    } catch {
      throw createHttpError(401, "লগইন যাচাই করা যায়নি, আবার লগইন করুন");
    }

    const email = firebaseUser.email?.toLowerCase();
    if (!email) throw createHttpError(400, "অ্যাকাউন্টে ই-মেইল নেই");

    const name = cleanName(firebaseUser.name) || cleanName(req.body?.name) || email.split("@")[0];
    const now = new Date();

    const account = await authUser.findOneAndUpdate(
      { email: { $in: [email, firebaseUser.email] } },
      {
        $setOnInsert: { email, name, role: "user", createdAt: now },
        $set: { uid: firebaseUser.uid, lastLoginAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );

    if (account.disabled) throw createHttpError(403, "অ্যাকাউন্টটি বন্ধ করা হয়েছে");
    // নতুন অ্যাকাউন্টে ইমেইল থেকে একটি অনন্য ইউজারনেম (পরে নিজে বদলানো যায়)
    if (!account.username) await ensureUsername(account);

    const token = jwt.sign(
      { email: account.email, name: account.name, role: account.role },
      authAccessKey,
      { expiresIn: accessTokenTtl, issuer: TOKEN_ISSUER, subject: String(account._id), algorithm: "HS256" },
    );

    // The web app reads the body as the raw token string.
    return res.status(200).send(token);
  } catch (error) {
    next(error);
  }
};

module.exports = UserAuthPostController;
