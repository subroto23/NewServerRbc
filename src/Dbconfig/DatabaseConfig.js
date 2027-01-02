const { MongoClient, ServerApiVersion } = require("mongodb");
const { mongodbUrl } = require("../secret");

//Mongodb Client
const client = new MongoClient(mongodbUrl, {
  // Vercel-এ একটি অনুরোধ ১০ সেকেন্ডে শেষ হতে হয়: সংযোগ আটকে থাকলে দ্রুত ছেড়ে আবার চেষ্টা
  serverSelectionTimeoutMS: 7000,
  connectTimeoutMS: 7000,
  socketTimeoutMS: 30000,
  maxIdleTimeMS: 60000,
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

/**
 * সংযোগ: একবার সফল হলে আর অপেক্ষা নেই। ব্যর্থ হলে (বা পরে সংযোগ ভেঙে গেলে) পরের অনুরোধে আবার চেষ্টা।
 * index ও পুরনো তথ্য ঠিক করার কাজ পেছনে চলে, তাই প্রথম অনুরোধ আটকে থাকে না।
 */
let up = false;
let connecting = null;
let setupDone = false;
const markDown = () => {
  up = false;
};
const mongodbConnection = async () => {
  if (up) return;
  connecting ||= (async () => {
    await client.connect();
    await client.db("rbcDatabase").command({ ping: 1 });
    up = true;
    console.log("MongoDB connected");
    if (!setupDone) {
      setupDone = true;
      const setup = (async () => {
        await ensureIndexes().catch((e) => console.error("indexes:", e.message));
        // পুরনো অ্যাকাউন্টগুলোকেও একটি করে ইউজারনেম (একবারই লাগে; পরে কিছু করার থাকে না)
        await require("../lib/username").backfillUsernames().catch((e) => console.error("username backfill:", e.message));
      })();
      try {
        globalThis[Symbol.for("@vercel/request-context")]?.get?.()?.waitUntil?.(setup);
      } catch {
        /* লোকাল সার্ভারে দরকার নেই */
      }
      if (process.env.NODE_ENV === "test") await setup;
    }
  })().finally(() => {
    connecting = null;
  });
  return connecting;
};
const userSchemaModel = client.db("rbcDatabase").collection("users");
const Cada = client.db("rbcDatabase").collection("cadas");
const DueModel = client.db("rbcDatabase").collection("dues");
const EventsModel = client.db("rbcDatabase").collection("events");
const NewsModel = client.db("rbcDatabase").collection("news");
const titleModel = client.db("rbcDatabase").collection("titles");
const authUser = client.db("rbcDatabase").collection("auth");
const monthcada = client.db("rbcDatabase").collection("monthcada");
const pujaparbon = client.db("rbcDatabase").collection("pujaparbon");
const notification = client.db("rbcDatabase").collection("notification");
const bannerCollection = client.db("rbcDatabase").collection("banner");
const earnsCollection = client.db("rbcDatabase").collection("earns");
const spendCollection = client.db("rbcDatabase").collection("spend");
const topAppsBannerCollection = client
  .db("rbcDatabase")
  .collection("topbanner");
const bottomAppsBannerCollection = client
  .db("rbcDatabase")
  .collection("bottombanner");
const postAppsCollection = client.db("rbcDatabase").collection("appsPost");
const googleMeetLink = client.db("googleMeetLink").collection("googleMeetLink");
const villagePeople = client.db("villagePeople").collection("villagePeople");
const dueTransactions = client.db("rbcDatabase").collection("dueTransactions");
const cadaPayments = client.db("rbcDatabase").collection("cadaPayments");
// এক একটি পূজার প্রণামীর তালিকা (যেমন "দুর্গা পূজা ২০২৬"); প্রতিটি প্রণামী একটি তালিকার অংশ
const pronamiCampaigns = client.db("rbcDatabase").collection("pronamiCampaigns");
// Notices, payslips and reports generated from the dashboard, stored as text.
const generatedDocuments = client.db("rbcDatabase").collection("generatedDocuments");
// Custom roles (e.g. "ম্যানেজার") with the permissions they grant.
const customRoles = client.db("rbcDatabase").collection("customRoles");
// Who did what and when (all changes by signed-in users).
const auditLogs = client.db("rbcDatabase").collection("auditLogs");
// অ্যাপের সেটিংস, যেমন সার্ভারের নতুন ঠিকানা (modules/serverAddress)
const appSettings = client.db("rbcDatabase").collection("appSettings");

async function ensureIndexes() {
  // পুরনো ভুল নিয়ম: প্রণামীর নাম সারা ডাটাবেজে একবারই রাখা যেত, ফলে নতুন বছরের তালিকায় একই মানুষের নাম যোগ করলে ত্রুটি হতো।
  // নাম একই তালিকার মধ্যে আলাদা থাকলেই যথেষ্ট (সেটি অ্যাপ নিজেই দেখে)।
  const cadaIndexes = await Cada.indexes().catch(() => []);
  if (cadaIndexes.some((i) => i.name === "name_1" && i.unique)) await Cada.dropIndex("name_1").catch((e) => console.error("drop cadas name_1:", e.message));
  await Promise.all([
    dueTransactions.createIndex({ dueId: 1, createdAt: -1 }),
    cadaPayments.createIndex({ cadaId: 1, createdAt: -1 }),
    Cada.createIndex({ campaignId: 1, name: 1 }),
    pronamiCampaigns.createIndex({ year: -1, createdAt: -1 }),
    earnsCollection.createIndex({ paymentId: 1 }, { sparse: true }),
    generatedDocuments.createIndex({ type: 1, createdAt: -1 }),
    auditLogs.createIndex({ at: -1 }),
    auditLogs.createIndex({ "actor.email": 1, at: -1 }),
    auditLogs.createIndex({ area: 1, at: -1 }),
    client.db("rbcDatabase").collection("_deletedRecords").createIndex({ at: -1 }),
    client.db("rbcDatabase").collection("_deletedRecords").createIndex({ batch: 1 }),
    customRoles.createIndex({ slug: 1 }, { unique: true, sparse: true }),
    authUser.createIndex({ username: 1 }, { unique: true, partialFilterExpression: { username: { $type: "string" } } }),
    client.db("rbcDatabase").collection("fundCatalog").createIndex({ list: 1, group: 1, order: 1 }),
    // প্রতিটি অনুরোধে লগইন যাচাই ইমেইল দিয়ে; তহবিলের সব পড়া eventId দিয়ে
    authUser.createIndex({ email: 1 }),
    client.db("rbcDatabase").collection("fundEntries").createIndex({ eventId: 1, status: 1, date: -1 }),
    client.db("rbcDatabase").collection("fundEntries").createIndex({ eventId: 1, itemId: 1 }),
    client.db("rbcDatabase").collection("fundItems").createIndex({ eventId: 1, order: 1 }),
    client.db("rbcDatabase").collection("fundPledges").createIndex({ eventId: 1, name: 1 }),
    client.db("rbcDatabase").collection("fundPlans").createIndex({ eventId: 1, date: 1 }),
    client.db("rbcDatabase").collection("fundEvents").createIndex({ campaignId: 1 }),
    client.db("rbcDatabase").collection("fundQuestions").createIndex({ eventId: 1, updatedAt: -1 }),
    client.db("rbcDatabase").collection("_fundQuestionAskers").createIndex({ eventId: 1, email: 1 }),
  ]);
}

//Export MongoDb Collections
module.exports = {
  client,
  customRoles,
  appSettings,
  auditLogs,
  generatedDocuments,
  dueTransactions,
  cadaPayments,
  pronamiCampaigns,
  userSchemaModel,
  monthcada,
  Cada,
  DueModel,
  EventsModel,
  NewsModel,
  titleModel,
  authUser,
  pujaparbon,
  notification,
  bannerCollection,
  earnsCollection,
  spendCollection,
  topAppsBannerCollection,
  bottomAppsBannerCollection,
  postAppsCollection,
  googleMeetLink,
  villagePeople,
  mongodbConnection,
  markDown,
};
