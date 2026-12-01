// Tests inject their own env (in-memory DB) and must never be overridden by .env.
require("dotenv").config({ override: process.env.NODE_ENV !== "test" });

const isProduction = process.env.NODE_ENV === "production";

const required = (name) => {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.trim();
};

const PortNumber = process.env.PORT || process.env.SERVER_PORT_NUMBER || 5000;
const mongodbUrl = required("MONGODB_ATLAS_URL");

// The access-token secret signs every login session. A short or guessable
// value lets anyone forge an admin token, so refuse to boot without a real one.
const authAccessKey = required("AUTH_ACCESS_KEY_TOKEN");
if (authAccessKey.length < 32) {
  throw new Error("AUTH_ACCESS_KEY_TOKEN must be at least 32 characters long");
}

const jsonWebTokensKey =
  process.env.JSONWEBTOKE_NEWUSER_REGISTATION || authAccessKey;

const stripSlash = (url) => String(url || "").trim().replace(/\/+$/, "");

// Public address of the web app: used in emails, notification deep links, etc.
const clientUrl = stripSlash(process.env.CLIENT_WEBSITE_ADDRESS || "https://rbcweb.site");

const allowedOrigins = (
  process.env.CORS_ORIGINS ||
  "http://localhost:3000,https://rbcweb.vercel.app,https://rbcweb.site,https://www.rbcweb.site,https://rbc-server.vercel.app"
)
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

module.exports = {
  isProduction,
  PortNumber,
  mongodbUrl,
  authAccessKey,
  authLoginKey: authAccessKey,
  jsonWebTokensKey,
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || "12h",
  cronSecret: process.env.CRON_SECRET || "",
  allowedOrigins,
  userDefaultsImages:
    process.env.USER_DEFAULT_IMAGE_PATH || "../public/Images/user.jpg",
  smtpUserName: process.env.SMTP_USERNAME,
  smtpPassword: process.env.SMTP_PASSWORD,
  smtpPasswordLatest: process.env.SMTP_PASSWORD_EMAIL_LATEST,
  userEmail: process.env.USER_EMAIL,
  clientUrl,
  clintWebsiteAddress: clientUrl, // old name, kept for existing imports
  imgbbApiKey: process.env.IMGBB_API_KEY || "",
  defaultNotificationImage:
    process.env.DEFAULT_NOTIFICATION_IMAGE ||
    "https://i.ibb.co.com/7NvsPsDr/105629191-19585706509423sss1-631298054909406055-n.jpg",
  MAX_FILE_SIZE: 2097152,
  ALLOWED_FILE_TYPES: ["image/jpg", "image/jpeg", "image/png"],
};
