const { MongoClient, ServerApiVersion } = require("mongodb");
const { mongodbUrl } = require("../secret");

//Mongodb Client
const client = new MongoClient(mongodbUrl, {
  serverSelectionTimeoutMS: 15000,
  connectTimeoutMS: 15000,
  maxIdleTimeMS: 60000,
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

//
const mongodbConnection = async () => {
  await client.connect();
  await client.db("rbcDatabase").command({ ping: 1 });
  await ensureIndexes();
  // পুরনো অ্যাকাউন্টগুলোকেও একটি করে ইউজারনেম (একবারই লাগে; পরে কিছু করার থাকে না)
  await require("../lib/username").backfillUsernames().catch((e) => console.error("username backfill:", e.message));
  console.log("MongoDB connected");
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

async function ensureIndexes() {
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
    customRoles.createIndex({ slug: 1 }, { unique: true, sparse: true }),
    authUser.createIndex({ username: 1 }, { unique: true, partialFilterExpression: { username: { $type: "string" } } }),
    client.db("rbcDatabase").collection("fundCatalog").createIndex({ list: 1, group: 1, order: 1 }),
  ]);
}

//Export MongoDb Collections
module.exports = {
  client,
  customRoles,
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
};
