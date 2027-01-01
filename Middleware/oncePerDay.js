const { client } = require("../src/Dbconfig/DatabaseConfig");
const { dhakaDay } = require("../src/lib/dhaka");

const runs = () => client.db("rbcDatabase").collection("_jobRuns");

/**
 * দৈনিক কাজ বাংলাদেশের একদিনে একবারই চলে। Vercel-এর টাইমার আর বাইরের কোনো টাইমার দুটোই ডাকলেও
 * সবাই খবর একবার পায়। কাজটি ব্যর্থ (5xx) হলে সেদিন আবার চালানো যায়।
 * প্রতি কাজে একটিই সারি থাকে: { _id: কাজের নাম, day }।
 */
const oncePerDay = (job) => async (req, res, next) => {
  const day = dhakaDay();
  try {
    await runs().updateOne({ _id: job, day: { $ne: day } }, { $set: { day, at: new Date() } }, { upsert: true });
  } catch (error) {
    // আজকের সারি আগেই আছে: শর্ত মেলে না, তাই নতুন সারি বসাতে গিয়ে একই _id পাওয়া যায়
    if (error.code === 11000) return res.status(200).json({ success: true, skipped: true, message: "আজ একবার পাঠানো হয়েছে" });
    return next(error);
  }
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode < 500) return json(body);
    runs().updateOne({ _id: job, day }, { $set: { day: "" } }).catch((e) => console.error("job reset failed:", e.message)).finally(() => json(body));
    return res;
  };
  next();
};

module.exports = oncePerDay;
