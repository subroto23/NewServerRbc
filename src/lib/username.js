/**
 * প্রতিটি অ্যাকাউন্টের একটি অনন্য ইউজারনেম (যেমন "suman" বা "badol.das")।
 * ইমেইলের বদলে এটা দিয়েই কাউকে খোঁজা ও তহবিলের টিমে যোগ করা হয়।
 * - ৩–২০ অক্ষর: ছোট হাতের ইংরেজি অক্ষর, সংখ্যা, ডট (.) ও আন্ডারস্কোর (_); প্রথমটি অক্ষর বা সংখ্যা।
 * - নতুন অ্যাকাউন্টে ইমেইলের প্রথম অংশ থেকে নিজে থেকে তৈরি হয়; পরে নিজে বদলানো যায়।
 */
const { authUser } = require("../Dbconfig/DatabaseConfig");

const RULE = /^[a-z0-9][a-z0-9._]{2,19}$/;
const RESERVED = new Set(["admin", "root", "rbc", "support", "system", "null", "undefined", "api", "me", "help", "login", "fund", "cast", "tv"]);

const normalize = (v) => String(v ?? "").trim().replace(/^@+/, "").toLowerCase();

/** ভুল থাকলে কারণ (বাংলায়), ঠিক থাকলে "" */
const problem = (u) => {
  if (!u) return "ইউজারনেম লিখুন";
  if (u.length < 3) return "অন্তত ৩ অক্ষর লাগবে";
  if (u.length > 20) return "২০ অক্ষরের বেশি নয়";
  if (!RULE.test(u)) return "শুধু ইংরেজি ছোট অক্ষর (a-z), সংখ্যা, ডট (.) আর _ চলবে; শুরুতে অক্ষর বা সংখ্যা";
  if (/[._]{2}/.test(u) || /[._]$/.test(u)) return "শেষে বা পরপর দুটো ডট/আন্ডারস্কোর চলবে না";
  if (RESERVED.has(u)) return "এই নামটি সংরক্ষিত, অন্য একটি বাছুন";
  return "";
};

/** ইমেইল থেকে একটি প্রস্তাবিত নাম: "Suman.Das+1@gmail.com" -> "suman.das" */
const baseFrom = (email) => {
  let b = String(email || "").split("@")[0].toLowerCase().split("+")[0].replace(/[^a-z0-9._]/g, "").replace(/[._]{2,}/g, ".").replace(/^[._]+|[._]+$/g, "");
  if (b.length < 3) b = `${b}user`.slice(0, 8);
  b = b.slice(0, 16).replace(/[._]+$/, "");
  return RESERVED.has(b) ? `${b}1` : b;
};

const isDup = (e) => e && (e.code === 11000 || /E11000/.test(e.message || ""));

/** অ্যাকাউন্টের ইউজারনেম না থাকলে নিজে থেকে একটি বসানো (অন্য কারো সাথে না মিললে)। ফেরত: ইউজারনেম */
async function ensureUsername(account) {
  if (!account || account.username) return account?.username || "";
  const base = baseFrom(account.email);
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base.slice(0, 16)}${i + 1}`;
    if (await authUser.findOne({ username: candidate }, { projection: { _id: 1 } })) continue;
    try {
      const r = await authUser.updateOne({ _id: account._id, username: { $exists: false } }, { $set: { username: candidate } });
      if (r.matchedCount) return candidate;
      const now = await authUser.findOne({ _id: account._id }, { projection: { username: 1 } });
      return now?.username || "";
    } catch (e) {
      if (!isDup(e)) throw e;
    }
  }
  return "";
}

/** যাদের ইউজারনেম নেই, সবাইকে একটি করে দেওয়া (সার্ভার চালুর সময় একবার)। */
async function backfillUsernames() {
  const missing = await authUser.find({ username: { $exists: false } }, { projection: { email: 1 } }).limit(5000).toArray();
  for (const a of missing) await ensureUsername(a);
  return missing.length;
}

module.exports = { normalize, problem, baseFrom, ensureUsername, backfillUsernames, isDup };
