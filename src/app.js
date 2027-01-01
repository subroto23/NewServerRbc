const express = require("express");
const app = express();
const cors = require("cors");
const cookieParser = require("cookie-parser");
const DueRoute = require("./Router/DueRoute/DueRoutes");
const NewsRoute = require("./Router/NewsRoute/NewsRoute");
const eventRoute = require("./Router/EventRoute/EventsRoute");
const TittleRoute = require("./Router/Title Route/TitleRoute");
const CadaRoute = require("./Router/CadaRoute/CadaCollectRoute");
const AuthRouter = require("./Router/UserAuth/UserAuthRoute");
const MonthCadaRoute = require("./Router/MonthCadaRoute/MonthCadaRoute");
const pujaparbonRoute = require("./Router/Pujaparbon/PujaParbonRoute");
const smsSendRoute = require("../schedulejob/EmailSendingRoute");
const notificaionRoute = require("./Router/NotificationRoute/NotificationRoute");
const bannerRouter = require("./Router/Banner/BannerRoute");
const earnRoutes = require("./modules/earnMoney/route");
const spendRoutes = require("./modules/spendMoney/route");
const topAppsBannerRoutes = require("./modules/topAppsBanner/route");
const bottomAppsBannerRoutes = require("./modules/bottomAppsBanner/route");
const appPostsRoute = require("./modules/postApps/route");
const appCommentRoute = require("./modules/comments/route");
const csvOrPdfRoute = require("./modules/csvOrPdfDownload/csvAndPdfRoute");
const googleMeetRoute = require("./modules/googleMeet/route");
const villagePeopleRoute = require("./modules/villagePeople/route");

const { allowedOrigins } = require("./secret");
// MongoDB-তে যা লেখা হয়, তা Google Sheet-এও যায় (কোনো controller বদলাতে হয় না)
const sheetMirror = require("./modules/backup/mirror");
// কিছু মোছার আগে তার কপি রাখা হয়, পরে ফেরানো যায় (modules/trash)
require("./modules/trash/store").install(require("./Dbconfig/DatabaseConfig").client, sheetMirror.currentReq);
sheetMirror.install(require("./Dbconfig/DatabaseConfig").client);
const { securityHeaders, sanitizeInput, apiLimiter } = require("../Middleware/security");
const { notFound, errorHandler } = require("../Middleware/errorHandler");

app.disable("x-powered-by");
app.set("trust proxy", 1);
// Safety net: a request that has not been answered in 25 s gets a 504 instead
// of hanging (a hanging request makes the browser wait and then retry).
app.use((req, res, next) => {
  const timer = setTimeout(() => {
    if (!res.headersSent) res.status(504).send({ success: false, message: "সার্ভার সময়মতো উত্তর দিতে পারেনি" });
  }, 25_000);
  res.on("finish", () => clearTimeout(timer));
  res.on("close", () => clearTimeout(timer));
  next();
});
app.use(securityHeaders);
app.use(sheetMirror.context);
app.use(
  cors({
    // Requests without an Origin header (mobile app, cron, server-to-server)
    // are allowed; browsers are limited to our own sites.
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin.replace(/\/+$/, ""))) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Cast-Token"],
    maxAge: 86400,
  }),
);
// ডাটাবেজ প্রস্তুত না থাকলে (সার্ভার সবে জেগেছে বা সংযোগ ভেঙেছিল) আগে সংযোগ, তারপর অনুরোধ।
// না পেলে (৬ সেকেন্ডে, Vercel-এর ১০ সেকেন্ডের সীমার আগেই): পড়ার অনুরোধ Google Sheet-এর ব্যাকআপ থেকে, লেখা সাময়িক বন্ধ।
// সবে ব্যর্থ হলে (২০ সেকেন্ডের মধ্যে) আর অপেক্ষা না করে সরাসরি ব্যাকআপ, আর পেছনে আবার সংযোগের চেষ্টা চলে।
const { mongodbConnection } = require("./Dbconfig/DatabaseConfig");
const fallback = require("./modules/backup/fallback");
let lastFail = 0;
const offline = (req, res) =>
  fallback.serve(req, res).catch(() => {
    if (!res.headersSent) res.status(503).send({ success: false, message: "সংযোগে সাময়িক সমস্যা, কয়েক সেকেন্ড পরে আবার চেষ্টা করুন" });
  });
app.use((req, res, next) => {
  if (req.path === "/" || req.path === "/health" || req.method === "OPTIONS") return next();
  if (Date.now() - lastFail < 20000) {
    mongodbConnection().then(() => { lastFail = 0; }, () => { lastFail = Date.now(); });
    return offline(req, res);
  }
  let done = false;
  const timer = setTimeout(() => {
    done = true;
    lastFail = Date.now();
    if (!res.headersSent) offline(req, res);
  }, 6000);
  mongodbConnection().then(
    () => {
      clearTimeout(timer);
      lastFail = 0;
      if (!done) next();
    },
    (e) => {
      clearTimeout(timer);
      lastFail = Date.now();
      console.error("MongoDB connect failed:", e.message);
      if (!done && !res.headersSent) offline(req, res);
    },
  );
});
// Image uploads parse their own (larger) body before the global parser.
app.use("/api/v1/uploads", require("./modules/uploads/route"));
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use(cookieParser());
app.use(sanitizeInput);
// টিভির পর্দা প্রতি সেকেন্ডে স্লাইড বদল দেখে, তাই সাধারণ সীমার বাইরে (নিজস্ব সীমা আছে)
app.use("/api/v1/present/tv", require("./modules/present/route").tvRouter);
app.use(apiLimiter);
// কে কখন কী পরিবর্তন করেছে, সব লেখা থাকে
app.use(require("../Middleware/auditTrail"));

app.get("/health", (req, res) => res.json({ status: "ok" }));

//PujaParbo Route
app.use("/puja/parbon", pujaparbonRoute);

//MonthCada Route
app.use("/api/month/cada", MonthCadaRoute);

//notification
app.use("/api/v1", notificaionRoute);

//Auth Control
app.use("/api", AuthRouter);

// //Events Adding
app.use("/events", eventRoute);

//News Routes
app.use("/api/news", NewsRoute);

// // //Cada Routes
app.use("/cada/details", CadaRoute);
app.use("/cada/campaigns", require("./Router/CadaRoute/CampaignRoute"));

//Due Routes
app.use("/due/details", DueRoute);

// //Title Routes
app.use("/title/heading", TittleRoute);

//Event Send Sms
app.use("/api/v1/sms", smsSendRoute);

//Banner Adding
app.use("/api/v1", bannerRouter);

//Earn Routes
app.use("/api/v1/earns", earnRoutes);

//Spend Routes
app.use("/api/v1/spends", spendRoutes);

//topBanner Apps
app.use("/api/v1/top-banners", topAppsBannerRoutes);

//bottomBanner Apps
app.use("/api/v1/bottom-banners", bottomAppsBannerRoutes);

//apps posts
app.use("/api/v1/app-posts", appPostsRoute);

//app comments
app.use("/api/v1/app-comment", appCommentRoute);

//csv or Pdf
app.use("/api/v1/pdv-csv-generate",csvOrPdfRoute);


//google Meet
app.use("/api/v1/google-meet",googleMeetRoute);

//Push broadcast (admin / contributors)
app.use("/api/v1/push/broadcast", require("./modules/broadcast/route"));

//village People
app.use("/api/v1/village-people",villagePeopleRoute);

// Generated notices / payslips / reports (stored as text)
app.use("/api/v1/documents", require("./modules/documents/route"));

// রোল ও অনুমতি, এবং কার্যক্রমের ইতিহাস (শুধু সুপার অ্যাডমিন)
app.use("/api/v1/roles", require("./modules/access/route").rolesRoute);
app.use("/api/v1/audit", require("./modules/access/route").auditRoute);
app.use("/api/v1/present", require("./modules/present/route").presentRouter);

// ইভেন্ট তহবিল (পূজা বা অনুষ্ঠানের আলাদা হিসাব; public ইভেন্ট লগইন ছাড়াও দেখা যায়)
app.use("/api/v1/funds", require("./modules/funds/route"));
app.use("/api/v1/backup", require("./modules/backup/route"));
// মুছে ফেলা তথ্য দেখা ও ফেরানো (সুপার অ্যাডমিন)
app.use("/api/v1/trash", require("./modules/trash/route"));

// সার্ভারের ঠিকানা বদলালে অ্যাপকে নতুন ঠিকানা জানানো (সুপার অ্যাডমিন)
app.use("/api/v1/server", require("./modules/serverAddress/route"));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
