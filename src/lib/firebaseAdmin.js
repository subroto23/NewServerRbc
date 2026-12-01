const fs = require("fs");
const path = require("path");
const admin = require("firebase-admin");

// Credentials come from FIREBASE_SERVICE_ACCOUNT (the JSON as one line, handy
// on Vercel) or from firebase-adminsdk.json in the project root.
const loadServiceAccount = () => {
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  }
  const file = path.join(__dirname, "..", "..", "firebase-adminsdk.json");
  if (fs.existsSync(file)) {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }
  return null;
};

// Without credentials the server still runs; only push notifications fail
// (admin.messaging() throws inside the notification handlers' try/catch).
if (!admin.apps.length) {
  const serviceAccount = loadServiceAccount();
  if (serviceAccount) {
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  } else {
    console.warn(
      "⚠ Firebase credentials not found (FIREBASE_SERVICE_ACCOUNT or firebase-adminsdk.json). Push notifications are disabled.",
    );
  }
}

module.exports = admin;
