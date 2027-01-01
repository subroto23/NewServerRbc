// নোটিফিকেশনের পরীক্ষা: in-memory ডাটাবেজ আর নকল FCM, কোনো আসল ফোনে কিছু যায় না।
const path = require("path");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const ROOT = path.join(__dirname, "..");
(async () => {
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  Object.assign(process.env, { MONGODB_ATLAS_URL: rs.getUri(), AUTH_ACCESS_KEY_TOKEN: "k".repeat(48), NODE_ENV: "test", CRON_SECRET: "cron123", CLIENT_WEBSITE_ADDRESS: "https://rbcweb.site" });
  const admin = require(path.join(ROOT, "src/lib/firebaseAdmin"));
  let batches = [];
  let failBatch = -1;
  Object.defineProperty(admin, "messaging", { configurable: true, value: () => ({
    sendEach: async (list) => {
      if (list.length > 500) throw new Error("messages list must not contain more than 500 items");
      batches.push(list);
      if (batches.length - 1 === failBatch) throw new Error("network");
      return { responses: list.map((m) => (m.token.startsWith("dead") ? { success: false, error: { code: "messaging/registration-token-not-registered" } } : { success: true })) };
    },
  }) });
  const { mongodbUrl } = require(path.join(ROOT, "src/secret"));
  if (mongodbUrl !== rs.getUri()) { console.error("ABORT: test is not using the in-memory database"); await rs.stop(); process.exit(1); }
  const db = require(path.join(ROOT, "src/Dbconfig/DatabaseConfig"));
  await db.mongodbConnection();
  const sendPush = require(path.join(ROOT, "src/Controller/Notification/pushNotification"));
  const { buildMessage } = require(path.join(ROOT, "src/lib/push"));
  const { dhakaDay, dayOfYear } = require(path.join(ROOT, "src/lib/dhaka"));
  const server = require(path.join(ROOT, "src/app")).listen(0);
  const get = async (url) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { headers: { authorization: "Bearer cron123" } }); return { s: r.status, data: await r.json() }; };
  let fails = 0;
  const check = (name, cond, extra) => { console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(extra)); if (!cond) fails++; };

  // দিন গোনা বাংলাদেশের সময়ে
  check("18:30 UTC is already tomorrow in Dhaka", dhakaDay(0, new Date("2027-01-04T18:30:00Z")) === "2027-01-05", {});
  check("month end rolls over", dhakaDay(1, new Date("2027-01-31T05:00:00Z")) === "2027-02-01", {});
  check("day of year", dayOfYear(new Date("2027-01-01T05:00:00Z")) === 1 && dayOfYear(new Date("2027-12-31T05:00:00Z")) === 365, {});

  // অনেক ডিভাইস
  const devices = Array.from({ length: 1201 }, (_, i) => ({ token: i < 3 ? `dead${i}` : `t${i}`, email: `u${i}@x.com`, name: i % 2 ? `নাম${i}` : "" }));
  await db.notification.insertMany(devices);
  let r = await sendPush({ title: "ক", description: "খ" });
  check("1201 devices go in three batches", batches.map((b) => b.length).join() === "500,500,201" && r.successCount === 1198, { r, n: batches.map((b) => b.length) });
  check("only dead tokens are removed", (await db.notification.countDocuments({})) === 1198 && (await db.notification.countDocuments({ token: /^dead/ })) === 0, {});
  batches = []; failBatch = 0;
  r = await sendPush({ title: "ক" }); failBatch = -1;
  check("one failed batch does not stop the rest, nor delete anyone", r.successCount === 698 && (await db.notification.countDocuments({})) === 1198, r);

  // লম্বা সংবাদ: HTML বাদ, ৪ KB এর নিচে
  const long = `<p style="color:red">${"রূপসী বাংলা ".repeat(900)}</p><img src="data:image/png;base64,${"A".repeat(9000)}">`;
  const m = buildMessage({ token: "t", title: "শিরোনাম ".repeat(60), body: long, deepLink: "https://rbcweb.site/post/view/1", image: `data:image/png;base64,${"A".repeat(9000)}` });
  const { token, ...payload } = m;
  check("long news fits in one push and has no HTML", Buffer.byteLength(JSON.stringify(payload)) < 4096 && !/[<>]/.test(m.notification.body) && !m.notification.imageUrl, Buffer.byteLength(JSON.stringify(payload)));
  check("every data value is a string", Object.values(m.data).every((v) => typeof v === "string"), m.data);
  check("browser opens the post, or the site for app links", m.webpush.fcmOptions.link.endsWith("/post/view/1") && buildMessage({ token: "t", title: "a", body: "b", deepLink: "rbc://meeting" }).webpush.fcmOptions.link === "https://rbcweb.site", {});

  // দৈনিক কাজ
  batches = [];
  await db.EventsModel.insertMany([{ title: "আজকের পূজা", date: dhakaDay() }, { title: "কালকের সভা", date: dhakaDay(1) }]);
  r = await get("/api/v1/events-message");
  const sent = batches.flat();
  check("today and tomorrow go to everyone", r.s === 200 && r.data.todayEventsCount === 1 && r.data.tomorrowEventsCount === 1 && sent.length === 2396, { s: r.s, n: sent.length });
  check("no one is called undefined", !sent.some((x) => /undefined/.test(x.notification.title)) && sent[0].notification.title.startsWith("নাম3, আজ "), sent[0].notification.title);
  for (const url of ["/api/v1/daily/wish", "/api/v1/daily/wish/evening"]) {
    batches = []; r = await get(url);
    check(`${url} reaches everyone`, r.s === 200 && r.data.successCount === 1198 && batches.flat().every((x) => x.notification.body && !/undefined/.test(x.notification.title)), r.data);
  }
  const clearRuns = () => db.client.db("rbcDatabase").collection("_jobRuns").deleteMany({});
  batches = [];
  const twice = await Promise.all([get("/api/v1/daily/wish"), get("/api/v1/events-message")]);
  check("a second timer on the same day sends nothing", twice.every((x) => x.s === 200 && x.data.skipped) && !batches.length, twice);
  await clearRuns(); batches = [];
  const race = await Promise.all([1, 2, 3, 4].map(() => get("/api/v1/daily/wish")));
  check("four timers at the same moment: one sends", race.filter((x) => x.data.skipped).length === 3 && batches.flat().length === 1198, race.map((x) => x.data));
  await db.client.db("rbcDatabase").collection("_jobRuns").updateOne({ _id: "daily/wish" }, { $set: { day: "2020-01-01" } });
  batches = []; r = await get("/api/v1/daily/wish"); check("the next day it runs again", !r.data.skipped && batches.flat().length === 1198, r.data);
  const oncePerDay = require(path.join(ROOT, "Middleware/oncePerDay"));
  const attempt = (code) => new Promise((done) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json: (b) => done(b) };
    oncePerDay("broken")({}, res, () => res.status(code).json({ ran: true }));
  });
  await attempt(500); check("a failed run may be tried again, a good one not", (await attempt(200)).ran && (await attempt(200)).skipped, {});

  r = await get("/api/v1/check-birthday-death"); check("birthday check answers with an empty list", r.s === 200 && r.data.birthdayCount === 0, r);
  await db.villagePeople.insertOne({ name: "রহিম", dateOfBirth: `1990${dhakaDay().slice(4)}`, isAlive: true });
  await clearRuns();
  batches = []; r = await get("/api/v1/check-birthday-death");
  check("today's birthday goes to everyone", r.data.birthdayCount === 1 && r.data.birthdays[0].age === Number(dhakaDay().slice(0, 4)) - 1990 && batches.flat().length === 1198, r.data);

  server.close(); await db.client?.close?.(); await rs.stop();
  console.log(fails ? `${fails} failed` : "all passed"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
