// নিরাপত্তা ও তথ্য না হারানোর পরীক্ষা: in-memory ডাটাবেজে চলে, আসল কিছু ছোঁয় না।
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { ObjectId } = require("mongodb");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const ROOT = path.join(__dirname, "..");
(async () => {
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  Object.assign(process.env, {
    MONGODB_ATLAS_URL: rs.getUri(), AUTH_ACCESS_KEY_TOKEN: "k".repeat(48), NODE_ENV: "test", CRON_SECRET: "cron123",
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ type: "service_account", project_id: "p", client_email: "a@p.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
  });
  const admin = require(path.join(ROOT, "src/lib/firebaseAdmin"));
  // টোকেন: "email|uid|verified"
  Object.defineProperty(admin, "auth", { configurable: true, value: () => ({ verifyIdToken: async (t) => { const [email, uid, v] = t.split("|"); return { email, uid, email_verified: v === "1", name: email.split("@")[0] }; } }) });
  const sent = [];
  Object.defineProperty(admin, "messaging", { configurable: true, value: () => ({
    send: async (m) => { sent.push(m); return "id"; },
    sendEach: async (list) => { sent.push(...list); return { responses: list.map(() => ({ success: true })) }; },
  }) });
  const { mongodbUrl } = require(path.join(ROOT, "src/secret"));
  if (mongodbUrl !== rs.getUri() || !/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(mongodbUrl)) {
    console.error("ABORT: test is not using the in-memory database"); await rs.stop(); process.exit(1);
  }
  const db = require(path.join(ROOT, "src/Dbconfig/DatabaseConfig"));
  await db.mongodbConnection();
  const app = require(path.join(ROOT, "src/app"));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; } return { s: r.status, data };
  };
  let fails = 0; const check = (name, cond, extra) => { console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(extra)); if (!cond) fails++; };
  const login = async (email, role, uid = `u-${email}`, v = 1) => {
    const r = await call("POST", "/api/auth/create", {}, `${email}|${uid}|${v}`);
    if (role) await db.authUser.updateOne({ email }, { $set: { role } });
    return r.data;
  };
  let r;
  const boss = await login("boss@rbc.com", "admin");
  const mem = await login("mem@rbc.com", "rbc");
  const user = await login("user@rbc.com");

  // লগইন
  r = await call("POST", "/api/auth/create", {}, "boss@rbc.com|other|0"); check("unverified e-mail cannot open an existing account", r.s === 403, r);
  check("...and the account is unchanged", (await db.authUser.findOne({ email: "boss@rbc.com" })).uid === "u-boss@rbc.com", {});
  r = await call("POST", "/api/auth/create", {}, "boss@rbc.com|u-boss@rbc.com|0"); check("same account still logs in without verification", r.s === 200, r);
  r = await call("POST", "/api/auth/create", {}, "boss@rbc.com|u-boss@rbc.com|1"); check("verified login works", r.s === 200, r);
  await db.authUser.insertOne({ email: "old@rbc.com", name: "old", role: "moderator" });
  r = await call("POST", "/api/auth/create", {}, "old@rbc.com|x|0"); check("old role account needs a verified e-mail once", r.s === 403, r);
  r = await call("POST", "/api/auth/create", {}, "old@rbc.com|x|1"); check("old role account opens after verification", r.s === 200, r);
  r = await call("POST", "/api/auth/create", {}, "fresh@rbc.com|f|0"); check("new sign-up works as before", r.s === 200, r);

  // ডিভাইস টোকেন
  r = await call("POST", "/api/v1/notification", { token: "phone-1" }, mem); check("signed-in device saved", r.s === 201, r);
  r = await call("POST", "/api/v1/notification", { token: "evil", email: "mem@rbc.com" }); check("guest device saved separately", r.s === 201, r);
  const rows = await db.notification.find({ email: "mem@rbc.com" }).toArray();
  check("existing device token not replaced", rows.some((x) => x.token === "phone-1" && x.verified === true) && rows.some((x) => x.token === "evil" && x.verified === false), rows);
  for (let i = 0; i < 8; i++) await call("POST", "/api/v1/notification", { token: `g${i}`, email: "mem@rbc.com" });
  check("guest devices are capped", (await db.notification.countDocuments({ email: "mem@rbc.com", verified: false })) === 5 && (await db.notification.countDocuments({ token: "phone-1" })) === 1, {});
  r = await call("POST", "/api/v1/notification", { token: { a: 1 }, email: "x@y.z" }); check("bad token rejected", r.s === 400, r);

  // মাসিক চাঁদা: একসাথে দুটি জমা
  const before = await call("POST", "/api/month/cada/create", { email: "mem@rbc.com", pay: 1, perValue: 50 }, boss);
  check("first month saved", before.s === 200, before);
  const len = (await db.monthcada.findOne({ email: "mem@rbc.com" })).month.length;
  await Promise.all([1, 2, 3].map((pay) => call("POST", "/api/month/cada/create", { email: "mem@rbc.com", pay, perValue: 50 }, boss)));
  check("parallel payments are all kept", (await db.monthcada.findOne({ email: "mem@rbc.com" })).month.length === len + 6, { len });
  r = await call("POST", "/api/month/cada/create", { email: "mem@rbc.com", pay: 999999999 }, boss); check("absurd month count rejected", r.s === 400, r);
  sent.length = 0;
  r = await call("GET", "/api/v1/month-due-message?key=cron123"); check("due message only to the verified device", r.s === 200 && sent.length === 1 && sent[0].token === "phone-1", sent.map((x) => x.token));

  // চ্যাট, পোস্ট, মন্তব্য: অন্যের নামে নয়
  sent.length = 0;
  r = await call("POST", "/api/v1/chat/notification", { message: "hi", senderId: "1", senderName: "সভাপতি", deepLink: "https://evil.example" }, user);
  check("chat uses the account's name and a safe link", r.s === 200 && sent[0].data.senderName === "user" && sent[0].data.deepLink === "rbc://meeting", sent);
  r = await call("POST", "/api/v1/chat/notification", { message: "hi", senderId: "1", room: "panjika-daily" }, user); check("reserved topic refused", r.s === 400, r);
  r = await call("POST", "/api/v1/app-posts", { post: "নমস্কার", creatorName: "সভাপতি" }, user);
  const postId = r.data.insertedId;
  check("post carries the account's name", (await db.postAppsCollection.findOne({ _id: new ObjectId(postId) })).creatorName === "user", r);
  r = await call("POST", "/api/v1/app-comment/create-comment", { postId, comments: "ভালো", name: "সভাপতি" }, user);
  const c0 = (await db.postAppsCollection.findOne({ _id: new ObjectId(postId) })).comments[0];
  check("comment carries the account's name", r.s === 200 && c0.name === "user" && c0.comments === "ভালো" && c0.email === "user@rbc.com", c0);
  r = await call("POST", "/api/v1/app-comment/create-comment", { postId: "x" }, user); check("comment bad id -> 400", r.s === 400, r);
  r = await call("POST", "/api/v1/google-meet", { title: "সভা", meetLink: "https://meet.google.com/a", meetingTime: "10", meetingDate: "2027-01-02", password: "s3" }, boss);
  check("meeting saved and answered once", r.s === 200 && r.data.success === true, r);
  r = (await call("GET", "/api/v1/google-meet")).data.data;
  check("guests get the meeting the app shows, without the password", r.title === "সভা" && r.meetLink && r.meetingTime && r.meetingDate && !("password" in r), r);
  check("members do not get the password", !("password" in (await call("GET", "/api/v1/google-meet", null, mem)).data.data), {});
  check("admin sees the password", (await call("GET", "/api/v1/google-meet", null, boss)).data.data.password === "s3", {});
  await call("POST", "/api/v1/app-comment/create-reaction", { postId }, mem);
  r = await call("POST", "/api/v1/app-comment/create-reaction", { postId }, user);
  check("own like stays recognisable, others are hidden", r.s === 200 && r.data.likes.length === 2 && r.data.likes.includes("user@rbc.com") && !JSON.stringify(r.data).includes("mem@rbc.com"), r);
  for (const url of ["/api/v1/app-posts", `/api/v1/app-posts/${postId}`]) {
    r = await call("GET", url); const p = [].concat(r.data).find((x) => x._id === postId);
    check(`${url.length > 20 ? "post" : "post list"} has no e-mail for guests, counts stay`, !JSON.stringify(r.data).includes("@rbc.com") && p.likes.length === 2 && p.comments[0].comments === "ভালো" && p.comments[0].name === "user", r.data);
  }
  check("signed-in list keeps my like", (await call("GET", "/api/v1/app-posts", null, mem)).data.find((x) => x._id === postId).likes.includes("mem@rbc.com"), {});
  check("stored likes are unchanged", (await db.postAppsCollection.findOne({ _id: new ObjectId(postId) })).likes.join() === "mem@rbc.com,user@rbc.com", {});

  // খোলা তালিকায় ই-মেইল নেই
  await call("POST", "/api/news/create", { title: "খবর", details: "<p>আসল লেখা</p>" }, boss);
  await call("POST", "/events/create", { title: "উৎসব", date: "2020-01-01" }, boss);
  const news = (await call("GET", "/api/news/view")).data.payload.allNews[0];
  check("news has no e-mail", !("email" in news), news);
  check("news detail has no e-mail", !("email" in (await call("GET", `/api/news/${news._id}`)).data.payload.newsDetails), {});
  check("events have no e-mail", !("email" in (await call("GET", "/events")).data.payload.event[0]), {});
  r = await call("GET", "/api/news/aaaaaaaaaaaaaaaaaaaaaaaa"); check("unknown news -> 404", r.s === 404, r);

  // সরাসরি HTML কোড: সাজানো থাকে, স্ক্রিপ্ট থাকে না (নতুন ও সম্পাদনা দুটোতেই)
  const code = '<h2 style="color:#c00;background:linear-gradient(90deg, #fff, #eee);position:fixed" onclick="x()">শিরোনাম</h2><script>alert(1)</script><img src="https://i.ibb.co/a.jpg" onerror="x()"><a href="javascript:x()">ক</a><table><tr><td colspan="2">ঘর</td></tr></table><iframe src="https://evil.example/"></iframe><iframe src="https://www.youtube.com/embed/abc"></iframe>';
  const safe = (d) => !/script|onclick|onerror|position|evil/.test(d) && d.includes("color:#c00") && d.includes("linear-gradient") && d.includes('colspan="2"') && d.includes("youtube.com/embed/abc") && d.includes("i.ibb.co/a.jpg");
  r = await call("POST", "/api/news/create", { title: "কোড", details: code }, boss);
  const coded = r.data.payload.publishNews.insertedId;
  let saved = (await call("GET", `/api/news/${coded}`)).data.payload.newsDetails.details;
  check("new post keeps HTML, drops scripts", safe(saved), saved);
  await db.NewsModel.updateOne({ _id: new ObjectId(coded) }, { $set: { details: "x" } });
  r = await call("PUT", `/api/news/update/${coded}`, { details: code }, boss);
  saved = (await call("GET", `/api/news/${coded}`)).data.payload.newsDetails.details;
  check("edited post keeps HTML, drops scripts", r.s < 300 && safe(saved), saved);
  await db.NewsModel.deleteOne({ _id: new ObjectId(coded) });

  // গ্রামবাসী
  const person = { name: "রহিম", gender: "Male", mobile: "017", nid: "12345" };
  const pid = (await call("POST", "/api/v1/village-people", person, boss)).data.insertedId;
  r = await call("GET", "/api/v1/village-people", null, mem); check("member list hides NID", r.s === 200 && !("nid" in r.data.data[0]) && r.data.data[0].mobile === "017", r.data);
  r = await call("GET", `/api/v1/village-people/${pid}`, null, mem); check("member detail hides NID", r.s === 200 && !("nid" in r.data.data), r.data);
  r = await call("GET", `/api/v1/village-people/family/tree/${pid}`, null, mem); check("family tree hides NID", r.s === 200 && !("nid" in r.data.data.person), r.data);
  r = await call("GET", "/api/v1/village-people", null, boss); check("admin sees NID", r.data.data[0].nid === "12345", r.data);
  r = await call("PUT", `/api/v1/village-people/${pid}`, { mobile: "018", nid: "", spouseIds: "broken", _id: "x" }, mem);
  const p1 = await db.villagePeople.findOne({ _id: new ObjectId(pid) });
  check("member edit keeps NID and family links", r.s === 200 && p1.mobile === "018" && p1.nid === "12345" && Array.isArray(p1.spouseIds), p1);
  r = await call("DELETE", `/api/v1/village-people/${pid}`, null, mem); check("member cannot delete a villager", r.s === 403, r);

  // মোছা ও ফেরানো
  const find = async (q, kind = "delete") => (await call("GET", `/api/v1/trash?kind=${kind}&q=${encodeURIComponent(q)}`, null, boss)).data.payload.items;
  r = await call("GET", "/api/v1/trash", null, mem); check("trash is super admin only", r.s === 403, r);
  r = await call("DELETE", `/api/v1/village-people/${pid}`, null, boss); check("admin deletes a villager", r.s === 200, r);
  let item = (await find("রহিম"))[0];
  check("deleted villager is listed with who and when", item && item.by.email === "boss@rbc.com" && item.at && !("doc" in item), item);
  r = await call("POST", `/api/v1/trash/${item._id}/restore`, {}, mem); check("member cannot restore", r.s === 403, r);
  r = await call("POST", `/api/v1/trash/${item._id}/restore`, {}, boss);
  const back = await db.villagePeople.findOne({ _id: new ObjectId(pid) });
  check("restored exactly as it was", r.s === 200 && JSON.stringify(back) === JSON.stringify(p1), back);
  r = await call("POST", `/api/v1/trash/${item._id}/restore`, {}, boss); check("cannot restore twice", r.s === 409, r);

  const due = (await call("POST", "/due/details/create", { name: "করিম", fixedTk: 1000, paidTk: 200 }, boss)).data.payload.insertedId;
  await call("POST", `/due/details/${due}/transactions`, { type: "deposit", amount: 50 }, boss);
  r = await call("DELETE", `/due/details/${due}`, null, boss); check("due deleted", r.s === 200, r);
  check("due and history gone", !(await db.DueModel.countDocuments({})) && !(await db.dueTransactions.countDocuments({})), {});
  item = (await find("করিম"))[0];
  r = await call("POST", `/api/v1/trash/${item._id}/restore`, {}, boss); check("due comes back with its 3 transactions", r.s === 200 && r.data.payload.restored === 4, r);
  r = await call("GET", `/due/details/${due}/transactions`, null, boss); check("balance is the same after restore", r.data.payload.due.remaining === 750 && r.data.payload.history.length === 3, r.data.payload);

  r = await call("PUT", `/api/news/update/${news._id}`, { title: "ভুল", details: "" }, boss); check("news edited", r.s < 300, r);
  item = (await find("খবর", "edit"))[0];
  r = await call("POST", `/api/v1/trash/${item._id}/restore`, {}, boss);
  check("the earlier text comes back", r.s === 200 && (await db.NewsModel.findOne({ _id: new ObjectId(news._id) })).details === "<p>আসল লেখা</p>", r);
  check("the replaced text is kept too", (await find("ভুল", "edit")).length === 1, {});

  r = await call("GET", "/api/v1/events-message?key=cron123"); check("nightly job keeps a copy of past events", (await find("উৎসব")).length === 1, r);

  const uid = (await db.authUser.findOne({ email: "user@rbc.com" }))._id;
  await call("DELETE", `/api/auth/user/delete/${uid}`, null, boss);
  await login("user@rbc.com");
  item = (await find("user"))[0];
  r = await call("POST", `/api/v1/trash/${item._id}/restore`, {}, boss); check("no duplicate account on restore", r.s === 409, r);
  check("failed restore changes nothing", (await db.authUser.countDocuments({ email: "user@rbc.com" })) === 1, {});

  // কপি রাখা না গেলে মোছা হয় না
  const store = require(path.join(ROOT, "src/modules/trash/store"));
  await db.client.db("rbcDatabase").command({ collMod: "_deletedRecords", validator: { nope: { $exists: true } }, validationAction: "error" });
  const earn = (await db.earnsCollection.insertOne({ senderName: "a", earnValue: 5 })).insertedId;
  await call("DELETE", `/api/v1/earns/${earn}`, null, boss);
  check("nothing is deleted when the copy cannot be saved", (await db.earnsCollection.countDocuments({ _id: earn })) === 1, {});
  await db.client.db("rbcDatabase").command({ collMod: "_deletedRecords", validator: {} });
  check("store reachable", (await store.records().countDocuments({})) > 0, {});

  // পুরো ব্যাকআপ ও ফেরানো
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rbc-"));
  const log = console.log; console.log = () => {};
  const { backup } = require(path.join(ROOT, "scripts/backup-full"));
  const { restore } = require(path.join(ROOT, "scripts/restore-full"));
  const b = await backup(dir);
  console.log = log;
  const full = await db.DueModel.findOne({});
  await db.client.db("rbcDatabase").collection("dues").drop();
  await db.NewsModel.updateOne({}, { $set: { title: "নতুন লেখা" } });
  let rep = await restore(b.dir);
  check("restore shows what is missing without writing", rep.find((x) => x.name === "rbcDatabase.dues").missing === 1 && (await db.DueModel.countDocuments({})) === 0, rep);
  rep = await restore(b.dir, { apply: true });
  check("backup brings lost data back exactly", JSON.stringify(await db.DueModel.findOne({})) === JSON.stringify(full) && (await db.DueModel.findOne({})).createdAt instanceof Date, rep);
  check("restore never overwrites newer data", (await db.NewsModel.findOne({})).title === "নতুন লেখা", {});
  fs.rmSync(dir, { recursive: true });

  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  server.close(); await db.client.close(); await rs.stop(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
