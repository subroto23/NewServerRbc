/**
 * মুছে ফেলা কোনো তথ্য যেন হারিয়ে না যায়।
 *
 * - যেকোনো জায়গা থেকে নথি মোছা হলে (deleteOne, deleteMany, findOneAndDelete) মোছার আগে তার পুরো কপি
 *   `_deletedRecords`-এ রাখা হয়: কী, কোথা থেকে, কে, কবে। কপি রাখা না গেলে মোছাও হয় না।
 * - একই অনুরোধে মোছা সবকিছু এক দলে (batch) থাকে, যেমন একটি বকেয়া ও তার সব লেনদেন; ফেরানোও হয় একসাথে।
 * - এডিটের আগের লেখাও রাখা যায়: keepVersion(collection, doc)।
 * ফেরানোর রুট: route.js (শুধু সুপার অ্যাডমিন)।
 */
const { Collection, ObjectId } = require("mongodb");

const NAME = "_deletedRecords";
const DB = "rbcDatabase";
// "_" ও system = ভেতরের হিসাব; বাকিগুলো ক্ষণস্থায়ী: টিভির সংযোগ ও অচল ডিভাইস টোকেন
const SKIP = (name) => name.startsWith("_") || name.startsWith("system.") || name.startsWith("images.") || name === "presentSessions" || name === "notification";

let client = null;
let currentReq = () => null;
const records = () => client.db(DB).collection(NAME);

const entryFor = (col, doc, kind, batch) => {
  const user = currentReq()?.user;
  return {
    kind, // "delete" | "edit"
    db: col.dbName,
    collection: col.collectionName,
    docId: doc._id,
    doc,
    batch,
    at: new Date(),
    by: user ? { email: user.email, name: user.name || "" } : { email: "", name: "সিস্টেম" },
  };
};

const batchOf = () => {
  const req = currentReq();
  if (!req) return new ObjectId();
  return (req.trashBatch ||= new ObjectId());
};

const keep = async (col, docs, session) => {
  const batch = batchOf();
  const { insertedIds } = await records().insertMany(docs.map((d) => entryFor(col, d, "delete", batch)), { session });
  return Object.values(insertedIds);
};

/** এডিটের আগের অবস্থা রেখে দেওয়া (সংবাদ, টাইটেল, গ্রামবাসী ...)। */
const keepVersion = async (col, doc) => {
  if (!client || !doc) return;
  await records().insertOne(entryFor(col, doc, "edit", new ObjectId()));
};

const only = (filter, ids) => ({ $and: [filter || {}, { _id: { $in: ids } }] });

/** একবারই: driver-এর মোছার মেথডগুলো মোড়ানো। getReq = এখনকার অনুরোধ (কে মুছছেন)। */
function install(mongoClient, getReq) {
  client = mongoClient;
  currentReq = getReq || currentReq;
  const proto = Collection.prototype;
  if (proto.__trash) return;
  Object.defineProperty(proto, "__trash", { value: true });
  const { deleteOne, deleteMany, findOneAndDelete } = proto;

  // মোছা না হলে (অন্য কেউ আগেই মুছেছেন, বা ত্রুটি) বাড়তি কপি থাকে না
  const guarded = async (col, docs, session, run, count) => {
    const saved = await keep(col, docs, session);
    const drop = () => deleteMany.call(records(), { _id: { $in: saved } }, { session });
    let result;
    try {
      result = await run();
    } catch (error) {
      if (!session) await drop().catch(() => {});
      throw error;
    }
    if (!count(result)) await drop();
    return result;
  };

  proto.deleteOne = async function kept(filter, options = {}) {
    if (SKIP(this.collectionName)) return deleteOne.call(this, filter, options);
    const doc = await this.findOne(filter || {}, { session: options.session });
    if (!doc) return deleteOne.call(this, filter, options);
    return guarded(this, [doc], options.session, () => deleteOne.call(this, only(filter, [doc._id]), options), (r) => r.deletedCount);
  };
  proto.deleteMany = async function kept(filter, options = {}) {
    if (SKIP(this.collectionName)) return deleteMany.call(this, filter, options);
    const docs = await this.find(filter || {}, { session: options.session }).toArray();
    if (!docs.length) return deleteMany.call(this, filter, options);
    return guarded(this, docs, options.session, () => deleteMany.call(this, only(filter, docs.map((d) => d._id)), options), (r) => r.deletedCount);
  };
  proto.findOneAndDelete = async function kept(filter, options = {}) {
    if (SKIP(this.collectionName)) return findOneAndDelete.call(this, filter, options);
    const doc = await this.findOne(filter || {}, { session: options.session, sort: options.sort });
    if (!doc) return findOneAndDelete.call(this, filter, options);
    return guarded(this, [doc], options.session, () => findOneAndDelete.call(this, only(filter, [doc._id]), options), (r) => (r && "value" in r && "ok" in r ? r.value : r));
  };
}

module.exports = { install, keepVersion, records };
