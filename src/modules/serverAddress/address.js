const crypto = require("crypto");
const net = require("net");
const { authAccessKey } = require("../../secret");

/*
 * সার্ভারের ঠিকানা (ডোমেইন) বদলালে অ্যাপকে নতুন ঠিকানায় পাঠানো।
 *
 * অ্যাপ এখানে লগইনের টোকেন পাঠায়, তাই ভুল বা অন্যের ঠিকানা কখনো দেওয়া যাবে না। নতুন ঠিকানাকে
 * প্রমাণ দিতে হয় যে সেটি আমাদেরই সার্ভার: একই AUTH_ACCESS_KEY_TOKEN দিয়ে একটি এলোমেলো লেখায় সই।
 * সইয়ের মধ্যে ঠিকানার নামও থাকে, তাই অন্য কেউ আমাদের সার্ভারের সই এনে নিজের বলে চালাতে পারে না।
 */

// সেশনের টোকেন সইয়ের কী সরাসরি ব্যবহার হয় না, তা থেকে বানানো আলাদা কী
const proofKey = crypto.createHmac("sha256", authAccessKey).update("rbc-server-address-proof").digest();
const sign = (host, nonce) => crypto.createHmac("sha256", proofKey).update(`${host}|${nonce}`).digest("hex");

const TEST = process.env.NODE_ENV === "test";

/** "https://api.example.com/" -> "https://api.example.com"; গ্রহণযোগ্য না হলে null */
function cleanAddress(value) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    return null;
  }
  if (TEST && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)) return url.origin;
  const host = url.hostname;
  const bad = url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || !/^\/*$/.test(url.pathname);
  if (bad || net.isIP(host.replace(/^\[|\]$/g, "")) || !/\.[a-z][a-z0-9-]+$/i.test(host) || /\.(local|internal|localhost)$/i.test(host)) return null;
  return url.origin;
}

/** ঠিকানাটি এখন সাড়া দিচ্ছে এবং সেটি আমাদেরই সার্ভার কি না */
async function isOurServer(address) {
  const nonce = crypto.randomBytes(24).toString("hex");
  try {
    const res = await fetch(`${address}/api/v1/server/proof?nonce=${nonce}`, { redirect: "error", signal: AbortSignal.timeout(6000) });
    if (!res.ok) return false;
    const { proof } = await res.json();
    const want = Buffer.from(sign(new URL(address).host, nonce));
    const got = Buffer.from(String(proof || ""));
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  } catch {
    return false;
  }
}

// সব অ্যাপ এটি জিজ্ঞেস করে, তাই যাচাইয়ের ফল কিছুক্ষণ মনে রাখা হয়
const checked = new Map();
async function isOurServerCached(address) {
  const hit = checked.get(address);
  if (hit && Date.now() < hit.until) return hit.ok;
  const ok = await isOurServer(address);
  checked.clear();
  checked.set(address, { ok, until: Date.now() + (ok ? 10 : 1) * 60_000 });
  return ok;
}

module.exports = { sign, cleanAddress, isOurServer, isOurServerCached };
