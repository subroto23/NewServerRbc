const { MongoClient, ServerApiVersion } = require("mongodb");
const { mongodbUrl } = require("../secret");

//Mongodb Client
const client = new MongoClient(mongodbUrl, {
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
// Notices, payslips and reports generated from the dashboard, stored as text.
const generatedDocuments = client.db("rbcDatabase").collection("generatedDocuments");

async function ensureIndexes() {
  await Promise.all([
    dueTransactions.createIndex({ dueId: 1, createdAt: -1 }),
    cadaPayments.createIndex({ cadaId: 1, createdAt: -1 }),
    earnsCollection.createIndex({ paymentId: 1 }, { sparse: true }),
    generatedDocuments.createIndex({ type: 1, createdAt: -1 }),
  ]);
}

//Export MongoDb Collections
module.exports = {
  client,
  generatedDocuments,
  dueTransactions,
  cadaPayments,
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
