// তহবিলের প্রশ্ন ও জবাব: in-memory ডাটাবেজ, নকল FCM ও নকল Google Sheet। মূল কথা: প্রশ্নকারীর পরিচয় কোথাও বেরোয় না।
const path = require("path");
const crypto = require("crypto");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const ROOT = path.join(__dirname, "..");
(async () => {
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  Object.assign(process.env, {
    MONGODB_ATLAS_URL: rs.getUri(), AUTH_ACCESS_KEY_TOKEN: "k".repeat(48), NODE_ENV: "test", CRON_SECRET: "cron123", SHEETS_DELAY_MS: "10",
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ type: "service_account", project_id: "p", client_email: "a@p.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
  });
  const pushes = [];
  const admin = require(path.join(ROOT, "src/lib/firebaseAdmin"));
  Object.defineProperty(admin, "auth", { configurable: true, value: () => ({ verifyIdToken: async (t) => ({ email: t, uid: t, name: t.split("@")[0] }) }) });
  Object.defineProperty(admin, "messaging", { configurable: true, value: () => ({ sendEach: async (list) => { pushes.push(...list); return { responses: list.map(() => ({ success: true })) }; } }) });
  const sheets = require(path.join(ROOT, "src/modules/backup/sheets"));
  const journal = []; const tabs = new Set();
  Object.assign(sheets, { enabled: () => true, writeCollections: async (keys) => { (keys || []).forEach((k) => tabs.add(k)); }, appendJournal: async (rows) => { journal.push(...rows); } });
  const { mongodbUrl } = require(path.join(ROOT, "src/secret"));
  if (mongodbUrl !== rs.getUri()) { console.error("ABORT: test is not using the in-memory database"); await rs.stop(); process.exit(1); }
  const db = require(path.join(ROOT, "src/Dbconfig/DatabaseConfig"));
  await db.mongodbConnection();
  const server = require(path.join(ROOT, "src/app")).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  let sent = 0;
  const call = async (method, url, token, body) => {
    const r = await fetch(base + url, { method, headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${1 + Math.floor(sent++ / 40)}`, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { s: r.status, data };
  };
  let fails = 0;
  const check = (name, cond, extra) => { console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(extra)); if (!cond) fails++; };
  const settle = () => new Promise((ok) => setTimeout(ok, 300));
  const login = async (email, role) => {
    const token = (await call("POST", "/api/auth/create", email, {})).data;
    if (role) await db.authUser.updateOne({ email }, { $set: { role } });
    return token;
  };
  const SECRET = "gopon.kumar";
  const boss = await login("boss@rbc.com", "admin");
  const mgr = await login("mgr@rbc.com");
  const asst = await login("asst@rbc.com");
  const asker = await login(`${SECRET}@rbc.com`, "villagers");
  const other = await login("other@rbc.com", "villagers");
  const outsider = await login("outsider@rbc.com", "user");
  const ids = await db.authUser.findOne({ email: `${SECRET}@rbc.com` });
  const leaks = (x) => { const t = JSON.stringify(x); return t.includes(SECRET) || t.includes(String(ids._id)); };

  let r = await call("POST", "/api/v1/funds", boss, { title: "দুর্গাপূজা", managers: ["mgr@rbc.com"], assistants: ["asst@rbc.com"] });
  const F = `/api/v1/funds/${r.data.payload._id}`; const Q = `${F}/questions`;
  const expense = (await call("POST", `${F}/entries`, mgr, { kind: "expense", amount: 5000, category: "প্রতিমা", party: "পাল" })).data.payload._id;
  const pending = (await call("POST", `${F}/entries`, asst, { kind: "expense", amount: 70, category: "ফুল" })).data.payload._id;
  await db.notification.insertMany([
    { email: "Mgr@rbc.com", token: "mgr-phone", verified: true }, { email: "asst@rbc.com", token: "asst-phone", verified: true }, { email: "boss@rbc.com", token: "boss-phone", verified: true }, { email: `${SECRET}@rbc.com`, token: "asker-phone", verified: true },
    { email: `${SECRET}@rbc.com`, token: "spy-phone", verified: false }, { email: "other@rbc.com", token: "other-phone", verified: true },
  ]);
  const ask = { kind: "claim", about: { type: "entry", id: expense }, text: "প্রতিমার দাম এত বেশি কেন?" };

  r = await call("POST", Q, null, ask); check("guest cannot ask", r.s === 401, r);
  r = await call("POST", Q, outsider, ask); check("one who cannot see the fund cannot ask", r.s === 403, r);
  r = await call("POST", Q, asker, { ...ask, text: " " }); check("empty text refused", r.s === 400, r);
  r = await call("POST", Q, asker, { ...ask, kind: "x" }); check("unknown kind refused", r.s === 400, r);
  r = await call("POST", Q, asker, { ...ask, about: { type: "entry", id: pending } }); check("pending entry cannot be asked about", r.s === 404, r);
  r = await call("POST", Q, asker, { ...ask, about: { type: "section", id: "constructor" } }); check("unknown section refused", r.s === 400, r);
  r = await call("POST", Q, asker, ask);
  check("viewer asks about one expense", r.s === 201 && r.data.payload.mine && r.data.payload.about.title === "প্রতিমা · পাল" && r.data.payload.about.amount === 5000, r);
  const id = r.data.payload._id;
  await settle();
  check("only the manager's phone is told, without a name", pushes.length === 1 && pushes[0].token === "mgr-phone" && !leaks(pushes), pushes);

  r = await call("GET", F, mgr); check("manager badge", r.data.payload.questions === 1 && !leaks(r.data), r.data.payload.questions);
  r = await call("GET", Q, other); check("another viewer sees nothing", r.s === 200 && r.data.payload.items.length === 0, r);
  r = await call("POST", `${Q}/${id}/messages`, other, { text: "আমি কে" }); check("another viewer cannot write", r.s === 404, r);
  for (const [name, token] of [["manager", mgr], ["assistant", asst], ["super admin", boss]]) {
    r = await call("GET", Q, token);
    check(`${name} sees the question and its entry, not the asker`, r.data.payload.items[0]?.about.title === "প্রতিমা · পাল" && r.data.payload.items[0].mine === false && !leaks(r.data), r.data);
  }
  pushes.length = 0;
  r = await call("PATCH", `${Q}/${id}`, mgr, { closed: true }); check("manager cannot close a claim", r.s === 403, r);
  r = await call("POST", `${Q}/${id}/messages`, mgr, { text: "রশিদ আছে, দেখাতে পারি।" });
  check("manager answers by name", r.s === 201 && r.data.payload.status === "answered" && r.data.payload.messages[1].by.role === "ম্যানেজার" && !leaks(r.data) && !JSON.stringify(r.data).includes("mgr@"), r.data);
  await settle();
  check("only the asker's verified phone is told", pushes.map((p) => p.token).join() === "asker-phone", pushes.map((p) => p.token));
  check("the answer push opens this question, and its text does not say what was asked",
    pushes[0].data.deepLink.endsWith(`/fund/${F.split("/").pop()}?question=${id}#questions`) && pushes[0].webpush.fcmOptions.link === pushes[0].data.deepLink
    && pushes[0].notification.title && pushes[0].android.notification.visibility === "private" && !/প্রতিমা|পাল|আপনার/.test(JSON.stringify(pushes[0])), pushes[0]);
  // লগআউটের পর ফোনটিতে আর কারো ব্যক্তিগত খবর যায় না; আবার লগইন করলে যায়
  pushes.length = 0;
  r = await call("POST", "/api/v1/notification/release", null, { token: "asker-phone" }); check("phone released at logout", r.s === 200, r);
  await call("POST", `${Q}/${id}/messages`, mgr, { text: "আরেকটা কথা" }); await settle();
  check("a released phone gets no answer", pushes.length === 0, pushes);
  await call("POST", "/api/v1/notification", asker, { token: "asker-phone", email: `${SECRET}@rbc.com` });
  await call("POST", `${Q}/${id}/messages`, mgr, { text: "শেষ কথা" }); await settle();
  check("signing in again brings them back", pushes.map((p) => p.token).join() === "asker-phone", pushes);
  // একই ফোনে অন্য কেউ লগইন করলে
  pushes.length = 0;
  await call("POST", "/api/v1/notification", other, { token: "asker-phone", email: "other@rbc.com" });
  await call("POST", `${Q}/${id}/messages`, mgr, { text: "আবার" }); await settle();
  check("the next person on the same phone gets nothing", pushes.length === 0, pushes);
  await call("POST", "/api/v1/notification", asker, { token: "asker-phone", email: `${SECRET}@rbc.com` });
  r = await call("GET", F, asker); check("asker badge", r.data.payload.questions === 1, r.data.payload.questions);
  r = await call("PATCH", `${Q}/${id}`, asker, { seen: true }); check("seen clears unread", r.data.payload.unread === false && r.data.payload.status === "answered", r);
  r = await call("GET", F, asker); check("asker badge cleared", r.data.payload.questions === 0, r.data.payload.questions);
  r = await call("POST", `${Q}/${id}/messages`, asker, { text: "রশিদটা দেখান" }); check("asker writes again, waiting", r.data.payload.status === "waiting" && !r.data.payload.messages.at(-1).by, r);

  // হিসাব পরে বদলালে বোঝা যায়
  await call("PATCH", `${F}/entries/${expense}`, mgr, { amount: 4500 });
  r = await call("GET", Q, asker); check("later change of the entry is shown", r.data.payload.items[0].about.amount === 5000 && r.data.payload.items[0].about.now.amount === 4500, r.data.payload.items[0].about);
  await call("DELETE", `${F}/entries/${expense}`, boss);
  r = await call("GET", Q, asker); check("removal of the entry is shown", r.data.payload.items[0].about.now.gone === true, r.data.payload.items[0].about);

  // অনুষ্ঠান শেষ ও হিসাব বন্ধের পরও জবাবদিহি চলে
  await call("PATCH", F, boss, { endDate: "2020-01-01", status: "closed" });
  r = await call("POST", `${Q}/${id}/messages`, asst, { text: "এই যে রশিদ" }); check("team answers after the event is over", r.s === 201 && r.data.payload.messages.at(-1).by.role === "সহকারী ম্যানেজার", r);
  r = await call("PATCH", `${Q}/${id}`, asker, { closed: true }); check("asker closes", r.data.payload.status === "closed", r);
  r = await call("POST", `${Q}/${id}/messages`, mgr, { text: "আরও" }); check("team cannot write after closing", r.s === 409, r);

  // টিমের কেউ নিজেও গোপনে প্রশ্ন করতে পারেন
  r = await call("POST", Q, asst, { kind: "question", about: { type: "section", id: "cash" }, text: "কার হাতে কত?" });
  check("assistant asks too", r.s === 201 && r.data.payload.mine, r);
  r = await call("GET", Q, mgr); check("manager cannot tell it was the assistant", !r.data.payload.items.find((q) => q.about.id === "cash").mine && !JSON.stringify(r.data.payload.items.find((q) => q.about.id === "cash")).includes("asst"), r.data);
  for (let i = 0; i < 9; i++) await call("POST", Q, asker, { ...ask, kind: "question", about: { type: "section", id: "all" } });
  r = await call("POST", Q, asker, { ...ask, about: { type: "section", id: "all" } }); check("daily limit", r.s === 429, r);

  // পরিচয় শুধু এক জায়গায়
  await settle(); await settle();
  const raw = db.client.db("rbcDatabase");
  check("identity is stored for the record", (await raw.collection("_fundQuestionAskers").findOne({ _id: new (require("mongodb").ObjectId)(id) }))?.email === `${SECRET}@rbc.com`);
  check("questions themselves hold no identity", !leaks(await raw.collection("fundQuestions").find().toArray()));
  r = await call("GET", "/api/v1/audit?limit=100", boss);
  check("activity log has the fund work but no question", r.data.items.some((a) => a.path.includes("/entries")) && !r.data.items.some((a) => /questions/i.test(a.path)), r.data.items.map((a) => a.path));
  check("sheet gets the questions but not who asked", tabs.has("rbcDatabase.fundQuestions") && ![...tabs].some((t) => t.includes("Asker")), [...tabs]);
  check("sheet journal says nothing of questions", journal.length > 0 && !journal.some((x) => JSON.stringify(x).includes("প্রশ্ন")), journal);

  server.close(); await db.client.close(); await rs.stop();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASS"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
