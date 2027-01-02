/**
 * MongoDB-তে যেকোনো লেখার পর Google Sheet-এও লেখা।
 *
 * কীভাবে:
 * - MongoDB driver-এর লেখার মেথডগুলো (insertOne, updateMany, deleteOne ...) একবার মুড়ে দেওয়া হয়,
 *   তাই কোনো controller বদলাতে হয় না; নতুন কোনো ফিচার যোগ হলেও নিজে থেকে শিটে যায়।
 * - লেখা সফল হলে: কোন কালেকশন বদলাল তা `_sheetSync`-এ, আর "কে কী করলেন" এক লাইন `_sheetJournal`-এ জমা হয়।
 *   (ডাটাবেজে জমা থাকে বলে Google সাময়িক বন্ধ থাকলেও কিছু হারায় না; পরের বার পাঠানো হয়।)
 * - দেড় সেকেন্ড পর (একসাথে অনেক লেখা হলে একবারেই) বদলানো ট্যাবগুলো নতুন করে লেখা হয় এবং খাতায় লাইন যোগ হয়।
 * - পুরো ব্যাকআপ শুধু প্রথমবার (শিটে কখনো লেখা না হলে); এরপর শুধু বদলানো ট্যাব একই জায়গায় হালনাগাদ হয়।
 *   প্রতিদিন রাতের cron একই ট্যাবগুলো মিলিয়ে নেয় (নতুন শিট/ট্যাব খোলে না)। ব্যর্থ হলে ঘণ্টায় একবারের বেশি আবার চেষ্টা হয় না।
 * Vercel-এ উত্তর পাঠানোর পরও কাজটা শেষ করতে waitUntil ব্যবহার হয়।
 */
const { AsyncLocalStorage } = require("async_hooks");
const { Collection } = require("mongodb");
const sheets = require("./sheets");

const als = new AsyncLocalStorage();
const DELAY_MS = Number(process.env.SHEETS_DELAY_MS) || 1500;
const RETRY_FULL_MS = 60 * 60 * 1000;
const META_DB = "rbcDatabase";
// এগুলোর ট্যাব হালনাগাদ হয়, কিন্তু খাতায় আলাদা লাইন লাগে না (অন্য কাজের সাথেই লেখা হয়)
// fundQuestions: খাতায় লেখকের নাম ওঠে, কিন্তু প্রশ্নকারীর পরিচয় গোপন (funds/questions.js)
const NO_JOURNAL = new Set(["auditLogs", "fundQuestions"]);
const ACTIONS = {
  insertOne: "যোগ", insertMany: "যোগ",
  updateOne: "বদল", updateMany: "বদল", replaceOne: "বদল", findOneAndUpdate: "বদল", findOneAndReplace: "বদল",
  deleteOne: "মুছে ফেলা", deleteMany: "মুছে ফেলা", findOneAndDelete: "মুছে ফেলা",
  bulkWrite: "একসাথে বদল",
};

let client = null;
const meta = () => client.db(META_DB);
const syncCol = () => meta().collection("_sheetSync");
const journalCol = () => meta().collection("_sheetJournal");

/** অনুরোধ চলাকালে কে লিখছেন তা জানতে (express middleware)। সাথে আটকে থাকা হালনাগাদ থাকলে আবার পাঠানো। */
const context = (req, res, next) => {
  maybeRetry();
  als.run({ req }, next);
};

// Google সাময়িক বন্ধ থাকায় কিছু পাঠানো বাকি থাকলে: পরের লেখা বা রাতের cron-এর অপেক্ষা না করে
// সাইটে কেউ এলেই (৫ মিনিটে একবারের বেশি নয়) আবার পাঠানো, যাতে শিট সবসময় প্রায় সাথে সাথে মিলে থাকে।
const RETRY_MS = 5 * 60 * 1000;
let lastRetry = 0;
function maybeRetry() {
  if (!client || !sheets.enabled() || pending || Date.now() - lastRetry < RETRY_MS) return;
  lastRetry = Date.now();
  const p = (async () => {
    const [waiting, journal, st] = await Promise.all([
      syncCol().countDocuments({ _id: { $not: /^_/ }, dirtyAt: { $exists: true }, $expr: { $or: [{ $not: ["$syncedAt"] }, { $gt: ["$dirtyAt", "$syncedAt"] }] } }),
      journalCol().estimatedDocumentCount(),
      syncCol().findOne({ _id: "_status" }),
    ]);
    if (waiting || journal || (!st?.fullAt && sheets.enabled())) await schedule();
  })().catch(() => {});
  keepAlive(p);
}

const countOf = (method, r) => {
  if (!r) return 0;
  if (method === "insertOne") return 1;
  if (method === "insertMany") return r.insertedCount || 0;
  if (method.startsWith("findOneAnd")) return r.value !== undefined ? (r.value ? 1 : 0) : 1;
  if (method === "bulkWrite") return (r.insertedCount || 0) + (r.modifiedCount || 0) + (r.deletedCount || 0) + (r.upsertedCount || 0);
  if (method.startsWith("delete")) return r.deletedCount || 0;
  return (r.modifiedCount || 0) + (r.upsertedCount || 0);
};
const idsOf = (method, args, r) => {
  const ids = [];
  if (method === "insertOne") ids.push(r.insertedId);
  else if (method === "insertMany") ids.push(...Object.values(r.insertedIds || {}));
  else if (method.startsWith("findOneAnd")) ids.push((r.value !== undefined ? r.value : r)?._id);
  else if (r?.upsertedId) ids.push(r.upsertedId);
  else if (args[0] && args[0]._id && typeof args[0]._id !== "object") ids.push(args[0]._id);
  else if (args[0] && args[0]._id && args[0]._id._bsontype) ids.push(args[0]._id);
  const list = ids.filter(Boolean).map(String);
  return list.length > 5 ? `${list.slice(0, 5).join(", ")} … (${list.length}টি)` : list.join(", ");
};

/** লেখার পর: কী বদলাল তা জমা রাখা ও শিটে পাঠানোর সময় ঠিক করা। */
function touched(col, method, args, result) {
  if (!client || !sheets.enabled()) return;
  const name = col.collectionName;
  if (sheets.SKIP(name) || !sheets.DATABASES.includes(col.dbName)) return;
  const n = countOf(method, result);
  if (!n) return;
  const key = `${col.dbName}.${name}`;
  const now = new Date();
  const user = als.getStore()?.req?.user;
  const jobs = [syncCol().updateOne({ _id: key }, { $set: { dirtyAt: now } }, { upsert: true })];
  if (!NO_JOURNAL.has(name)) {
    jobs.push(journalCol().insertOne({ at: now, who: user?.name || (user ? "" : "সিস্টেম"), email: user?.email || "", key, action: ACTIONS[method] || method, n, ids: idsOf(method, args, result) }));
  }
  const p = Promise.all(jobs).then(schedule, (e) => console.error("Sheets mirror:", e.message));
  keepAlive(p);
}

/** Vercel-এ উত্তর চলে যাওয়ার পরও কাজটা শেষ হতে দেওয়া। */
const keepAlive = (p) => {
  try {
    const ctx = globalThis[Symbol.for("@vercel/request-context")]?.get?.();
    if (ctx?.waitUntil) ctx.waitUntil(p);
  } catch {
    /* লোকাল সার্ভারে দরকার নেই */
  }
};

let pending = null; // চলমান বা অপেক্ষমাণ flush
let rerun = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref?.());
/** দেড় সেকেন্ড পর একবার পাঠানো; পাঠানোর মাঝে নতুন লেখা এলে শেষে আরেকবার। */
function schedule() {
  if (pending) {
    rerun = true;
    return pending;
  }
  pending = (async () => {
    await sleep(DELAY_MS);
    do {
      rerun = false;
      await flush();
    } while (rerun);
  })().finally(() => {
    pending = null;
  });
  return pending;
}

const status = async (patch) => syncCol().updateOne({ _id: "_status" }, { $set: patch }, { upsert: true }).catch(() => {});

/** জমে থাকা বদল শিটে পাঠানো। কোনো ত্রুটি হলে জমা থেকে যায়, পরের বার আবার চেষ্টা হয়। */
async function flush() {
  if (!client || !sheets.enabled()) return { skipped: true };
  const started = new Date();
  try {
    const st = await syncCol().findOne({ _id: "_status" });
    // আগে কখনো পুরো ব্যাকআপ না হলে একবার (ব্যর্থ হলে ঘণ্টায় একবারের বেশি নয়, যাতে প্রতিটি লেখায় সব আবার শুরু না হয়)
    const fullDue = !st?.fullAt && (!st?.fullTriedAt || started - new Date(st.fullTriedAt) > RETRY_FULL_MS);
    if (fullDue) await status({ fullTriedAt: started });
    const dirty = await syncCol().find({ _id: { $not: /^_/ }, dirtyAt: { $exists: true } }).toArray();
    const keys = dirty.filter((d) => !d.syncedAt || d.dirtyAt > d.syncedAt).map((d) => d._id);
    if (fullDue) await sheets.writeCollections(null, { full: true });
    else if (keys.length) await sheets.writeCollections(keys);
    if (keys.length || fullDue) {
      await syncCol().updateMany({ _id: { $in: fullDue ? dirty.map((d) => d._id) : keys }, dirtyAt: { $lte: started } }, { $set: { syncedAt: started } });
    }
    // খাতা: পুরনো থেকে নতুন, একবারে ৫০০টি
    let sent = 0;
    for (;;) {
      const rows = await journalCol().find({}).sort({ at: 1, _id: 1 }).limit(500).toArray();
      if (!rows.length) break;
      await sheets.appendJournal(rows.map((x) => [sheets.when(x.at), x.who, x.email, sheets.titleOf(x.key), x.action, x.n, x.ids]));
      await journalCol().deleteMany({ _id: { $in: rows.map((x) => x._id) } });
      sent += rows.length;
      if (rows.length < 500) break;
    }
    await status({ syncAt: started, error: "", ...(fullDue ? { fullAt: started } : {}) });
    return { tabs: fullDue ? "all" : keys, journal: sent };
  } catch (e) {
    console.error("Sheets sync failed:", e.message);
    await status({ error: e.message, errorAt: new Date() });
    return { error: e.message };
  }
}

/** একবারই: driver-এর লেখার মেথডগুলো মোড়ানো। */
function install(mongoClient) {
  client = mongoClient;
  if (Collection.prototype.__sheetMirror) return;
  Object.defineProperty(Collection.prototype, "__sheetMirror", { value: true });
  for (const method of Object.keys(ACTIONS)) {
    const original = Collection.prototype[method];
    if (typeof original !== "function") continue;
    Collection.prototype[method] = async function mirrored(...args) {
      const result = await original.apply(this, args);
      try {
        touched(this, method, args, result);
      } catch (e) {
        console.error("Sheets mirror:", e.message);
      }
      return result;
    };
  }
}

/** অ্যাডমিনের জন্য অবস্থা: চালু কিনা, শেষ কবে লেখা হলো, কিছু বাকি আছে কিনা, কোনো ত্রুটি। */
async function info() {
  const key = sheets.readKey();
  const base = { enabled: sheets.enabled(), serviceEmail: key?.email || "", sheetUrl: sheets.sheetUrl() };
  if (!client) return base;
  const [st, dirty, journal] = await Promise.all([
    syncCol().findOne({ _id: "_status" }),
    syncCol().find({ _id: { $not: /^_/ } }).toArray(),
    journalCol().estimatedDocumentCount(),
  ]);
  return {
    ...base,
    fullAt: st?.fullAt || null,
    syncAt: st?.syncAt || null,
    error: st?.error || "",
    errorAt: st?.errorAt || null,
    waiting: dirty.filter((d) => !d.syncedAt || d.dirtyAt > d.syncedAt).length,
    journalWaiting: journal,
  };
}

/** পুরো ব্যাকআপ এখনই (পুরনো সব তথ্যসহ), তারপর জমে থাকা খাতাও পাঠানো। */
async function fullNow() {
  const r = await sheets.backupToSheets();
  const now = new Date();
  await syncCol().updateMany({ _id: { $not: /^_/ }, dirtyAt: { $lte: r.at } }, { $set: { syncedAt: r.at } });
  await status({ fullAt: r.at, syncAt: now, error: "" });
  await flush();
  return r;
}

/** এখনকার অনুরোধ (থাকলে): কে কাজটি করছেন জানতে। */
const currentReq = () => als.getStore()?.req || null;

module.exports = { install, context, currentReq, flush, info, fullNow, schedule };
