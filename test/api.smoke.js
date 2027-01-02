const path = require("path");
const crypto = require("crypto");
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
  Object.defineProperty(admin, "auth", { configurable: true, value: () => ({ verifyIdToken: async (t) => { if (!t.includes("@")) throw new Error("bad"); return { email: t, uid: t, name: t.split("@")[0] }; }, createCustomToken: async (uid) => `custom:${uid}` }) });
  // Safety: refuse to run against anything but the in-memory database.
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

  // Auth
  let r = await call("POST", "/api/auth/create", { email: "x@y.z", name: "h", role: "admin" });
  check("login without firebase token rejected", r.s === 401, r);
  r = await call("POST", "/api/auth/create", { role: "admin" }, "boss@rbc.com"); const userTok = r.data;
  check("login works", r.s === 200 && typeof userTok === "string", r);
  r = await call("GET", "/api/auth/single/user", null, userTok);
  check("role from body ignored", r.data.role === "user", r);
  r = await call("GET", "/api/auth/user", null, userTok); check("user cannot list users", r.s === 403, r);
  r = await call("POST", "/api/v1/earns/create-earns", { earnValue: 5 }, userTok); check("user cannot add income", r.s === 403, r);
  r = await call("POST", "/api/v1/earns/create-earns", { earnValue: 5 }); check("anonymous cannot add income", r.s === 401, r);
  r = await call("GET", "/api/v1/device/token"); check("device tokens private", r.s === 401, r);
  r = await call("GET", "/api/v1/daily/wish"); check("cron needs secret", r.s === 401, r);
  r = await call("GET", "/due/details/abc"); check("bad id -> 400", r.s === 400, r);
  r = await call("POST", "/api/auth/create", { email: { $ne: null } }, "nope"); check("bad firebase token rejected", r.s === 401, r);

  // The app's login carried into its web pages: same uid only, never one from the body
  r = await call("POST", "/api/auth/web-session", { uid: "other@rbc.com" }); check("web session needs a firebase token", r.s === 401, r);
  r = await call("POST", "/api/auth/web-session", {}, userTok.replace(/@/g, "")); check("web session refuses an API token", r.s === 401, r);
  r = await call("POST", "/api/auth/web-session", { uid: "other@rbc.com" }, "boss@rbc.com"); check("web session is for the signed-in uid", r.s === 200 && r.data.token === "custom:boss@rbc.com", r);
  await call("POST", "/api/auth/create", {}, "blocked@rbc.com"); await db.authUser.updateOne({ email: "blocked@rbc.com" }, { $set: { disabled: true } });
  r = await call("POST", "/api/auth/web-session", {}, "blocked@rbc.com"); check("disabled account gets no web session", r.s === 403, r);

  await db.authUser.updateOne({ email: "boss@rbc.com" }, { $set: { role: "admin" } });
  const adminTok = userTok; // same token: role is read from the DB on every request
  r = await call("GET", "/api/auth/user", null, adminTok); check("promoted admin works immediately", r.s === 200, r);
  const forged = require("jsonwebtoken").sign({ email: "boss@rbc.com", role: "admin" }, "wrong");
  r = await call("GET", "/api/auth/user", null, forged); check("forged token rejected", r.s === 401, r);

  // Dues ledger
  // Sensitive reads need the right role
  r = await call("GET", "/due/details"); check("dues list needs login", r.s === 401, r);
  r = await call("GET", "/api/v1/village-people"); check("villager list needs login", r.s === 401, r);
  r = await call("GET", "/api/v1/pdv-csv-generate/pdf"); check("accounts PDF needs login", r.s === 401, r);
  { const plain = (await call("POST", "/api/auth/create", {}, "plain@rbc.com")).data;
    r = await call("GET", "/api/v1/pdv-csv-generate/pdf", null, plain); check("accounts PDF admin only", r.s === 403, r);
    r = await call("GET", "/api/v1/village-people", null, plain); check("villager list members only", r.s === 403, r); }
  r = await call("GET", "/api/v1/village-people", null, adminTok); check("admin reads villagers", r.s === 200, r);
  { const plain = (await call("POST", "/api/auth/create", {}, "plain@rbc.com")).data;
    r = await call("GET", "/api/month/cada/admin", null, plain); check("everyone's dues admin only", r.s === 403, r); }
  r = await call("GET", "/api/month/cada/admin", null, adminTok); check("admin reads everyone's dues", r.s === 200, r);

  // Editing a post changes that post only (and keeps a new picture)
  await call("POST", "/api/news/create", { title: "প্রথম", details: "<p>১</p>", image: "https://i.ibb.co/a.jpg" }, adminTok);
  await call("POST", "/api/news/create", { title: "দ্বিতীয়", details: "<p>২</p>", image: "https://i.ibb.co/b.jpg" }, adminTok);
  { const list = (await call("GET", "/api/news/view")).data?.payload?.allNews || [];
    const first = list.find((n) => n.title === "প্রথম"); const second = list.find((n) => n.title === "দ্বিতীয়");
    r = await call("PUT", `/api/news/update/${second._id}`, { title: "দ্বিতীয় (আপডেট)", details: "<p>নতুন</p>", image: "https://i.ibb.co/c.jpg" }, adminTok);
    check("news update ok", r.s < 300, r);
    const s2 = (await call("GET", `/api/news/${second._id}`)).data?.payload?.newsDetails;
    const f2 = (await call("GET", `/api/news/${first._id}`)).data?.payload?.newsDetails;
    check("updated the chosen post (title, image, updatedAt)", s2.title === "দ্বিতীয় (আপডেট)" && s2.image === "https://i.ibb.co/c.jpg" && !!s2.updatedAt, s2);
    check("other post untouched", f2.title === "প্রথম" && f2.image === "https://i.ibb.co/a.jpg", f2); }
  // Light, paginated news list
  { const { NewsModel } = db;
    const docs = []; for (let i = 1; i <= 30; i++) docs.push({ title: `খবর ${i}`, details: `<p>পূজার <b>প্রস্তুতি</b> ${i} ${"লম্বা লেখা ".repeat(80)}</p>`, image: "https://i.ibb.co/x.jpg", date: new Date(Date.UTC(2024, 0, i)), createdBy: "a" });
    docs.push({ title: "পুরনো স্ট্রিং তারিখ", details: "x", date: "2023-05-01T00:00:00.000Z" });
    await NewsModel.insertMany(docs);
    r = await call("GET", "/api/news/list?limit=5");
    const p = r.data?.payload;
    check("news list: page of 5, newest first, no full details", r.s === 200 && p.items.length === 5 && p.items[0].title.startsWith("দ্বিতীয়") && !("details" in p.items[0]) && p.total === 33 && p.pages === 7 && p.hasMore, p && { t: p.items.map((x) => x.title), total: p.total });
    check("news list: excerpt is plain short text", p.items.every((x) => typeof x.excerpt === "string" && !/[<>]/.test(x.excerpt) && x.excerpt.length <= 301), p.items.map((x) => x.excerpt.length));
    r = await call("GET", "/api/news/list?skip=2&limit=3"); check("news list: skip (load more)", r.data.payload.items[0].title === "খবর 30" && r.data.payload.items.length === 3, r.data.payload.items.map((x) => x.title));
    r = await call("GET", "/api/news/list?page=7&limit=5"); check("news list: last page has the old string-dated post at the end", r.data.payload.items.at(-1).title === "পুরনো স্ট্রিং তারিখ" && !r.data.payload.hasMore, r.data.payload.items.map((x) => x.title));
    r = await call("GET", "/api/news/list?q=" + encodeURIComponent("খবর 1")); check("news list: search words (1, 10-19, 21)", r.data.payload.total === 12, r.data.payload.total);
    r = await call("GET", "/api/news/list?q=" + encodeURIComponent("(.*")); check("news list: regex chars are safe", r.s === 200 && r.data.payload.total === 0, r);
    r = await call("GET", "/api/news/list?limit=99999"); check("news list: limit capped at 48", r.data.payload.items.length === 33 && r.data.payload.limit === 48, r.data.payload.limit);
    r = await call("GET", "/api/news/list?fields=index&limit=1000"); check("news list: index mode (no details or excerpt)", r.data.payload.items.length === 33 && !("details" in r.data.payload.items[0]) && !("excerpt" in r.data.payload.items[0]) && r.data.payload.items[0].title, Object.keys(r.data.payload.items[0]));
    await NewsModel.deleteMany({ title: { $regex: "^(খবর|পুরনো)" } }); }

  // Puja and finance data are not public
  for (const url of ["/cada/details", "/puja/parbon", "/api/v1/earns", "/api/v1/spends"]) {
    r = await call("GET", url); check(`${url} needs login`, r.s === 401, r);
  }
  { const plain = (await call("POST", "/api/auth/create", {}, "plain@rbc.com")).data;
    r = await call("GET", "/api/v1/earns", null, plain); check("plain user cannot read income", r.s === 403, r);
    r = await call("GET", "/puja/parbon", null, plain); check("plain user cannot read puja accounts", r.s === 403, r); }
  r = await call("GET", "/puja/parbon", null, adminTok); check("admin reads puja accounts", r.s === 200, r);

  // Scheduled notification routes: the cron service must send CRON_SECRET
  { const plainGet = async (url, headers = {}) => (await fetch(base + url, { headers })).status;
    check("cron route without key -> 401", (await plainGet("/api/v1/month-due-message")) === 401, {});
    check("cron route with wrong key -> 401", (await plainGet("/api/v1/month-due-message?key=nope")) === 401, {});
    const viaQuery = await plainGet("/api/v1/month-due-message?key=cron123");
    check("cron route accepts ?key=CRON_SECRET", viaQuery !== 401 && viaQuery !== 503, { viaQuery });
    const viaHeader = await plainGet("/api/v1/events-message", { authorization: "Bearer cron123" });
    check("cron route accepts Bearer CRON_SECRET", viaHeader !== 401 && viaHeader !== 503, { viaHeader }); }

  // Generated documents (notices / receipts / reports, stored as text)
  r = await call("POST", "/api/v1/documents", { type: "notice", title: "x" }); check("documents need login", r.s === 401, r);
  r = await call("POST", "/api/v1/documents", { type: "virus", title: "x" }, adminTok); check("documents reject unknown type", r.s === 400, r);
  r = await call("POST", "/api/v1/documents", { type: "payslip", number: "123", title: "টাকার রশিদ — রহিম", summary: "মোট ৫০০", data: { rows: [{ label: "মাসিক চাঁদা", paid: 500 }], $where: "bad" } }, adminTok);
  const docId = r.data?.payload?._id;
  check("document saved with creator", r.s === 201 && r.data.payload.createdBy.email === "boss@rbc.com" && !("$where" in r.data.payload.data), r);
  r = await call("GET", "/api/v1/documents?type=payslip&q=রহিম", null, adminTok);
  check("document list + search + counts", r.s === 200 && r.data.payload.total === 1 && r.data.payload.counts.payslip === 1 && !("html" in r.data.payload.items[0]), r);
  r = await call("GET", `/api/v1/documents/${docId}`, null, adminTok); check("document detail", r.s === 200 && r.data.payload.number === "123", r);
  r = await call("GET", "/api/v1/documents/not-an-id", null, adminTok); check("document bad id -> 400", r.s === 400, r);
  r = await call("DELETE", `/api/v1/documents/${docId}`, null, adminTok); check("documents cannot be deleted", r.s === 404 || r.s === 405, r);
  r = await call("GET", `/api/v1/documents/${docId}`, null, adminTok); check("document still there after delete attempt", r.s === 200, r);
  // Monthly subscription for a member without a record must answer, not hang
  r = await call("GET", "/api/month/cada/", null, adminTok); check("month cada without record -> empty history", r.s === 200 && Array.isArray(r.data.payment) && r.data.payment.length === 0 && r.data.monthCount === 0, r);

  // Monthly subscription: the response says which months the payment covered
  r = await call("POST", "/api/month/cada/create", { email: "boss@rbc.com", pay: 0, discount: 0, perValue: 50 }, adminTok); check("month cada needs months", r.s === 400, r);
  r = await call("POST", "/api/month/cada/create", { email: "nobody@x.y", pay: 1, perValue: 50 }, adminTok); check("month cada unknown member -> 404", r.s === 404, r);
  r = await call("POST", "/api/month/cada/create", { email: "boss@rbc.com", pay: 3, perValue: 50 }, adminTok);
  const p1 = r.data?.period;
  check("month cada returns paid period", r.s === 200 && r.data.paidMonths === 3 && r.data.amount === 150 && p1 && p1.from.year >= 2015, r);
  r = await call("POST", "/api/month/cada/create", { email: "boss@rbc.com", pay: 2, perValue: 50 }, adminTok);
  const p2 = r.data?.period;
  const next = (m) => (m.month === 12 ? { year: m.year + 1, month: 1 } : { year: m.year, month: m.month + 1 });
  r = await call("GET", "/api/month/cada/", null, adminTok); check("own due count returned", r.s === 200 && Number.isInteger(r.data.monthCount), r);
  check("second payment continues after the first", r.s === 200 && JSON.stringify(p2.from) === JSON.stringify(next(p1.to)), { p1, p2 });

  r = await call("POST", "/due/details/create", { name: "রহিম", source: "ধার", fixedTk: "১০০০" }, adminTok);
  check("create due (bangla digits)", r.s === 201, r); const dueId = r.data.payload.insertedId;
  r = await call("POST", `/due/details/${dueId}/transactions`, { type: "deposit", amount: 300 }, adminTok); check("deposit", r.s === 201, r);
  const depId = r.data.payload._id;
  r = await call("POST", `/due/details/${dueId}/transactions`, { type: "give", amount: 200, note: "আবার নিলো" }, adminTok); check("give", r.s === 201, r);
  r = await call("POST", `/due/details/${dueId}/transactions`, { type: "withdraw", amount: 9999 }, adminTok); check("over-withdraw blocked", r.s === 400, r);
  r = await call("POST", `/due/details/${dueId}/transactions`, { type: "withdraw", amount: 100 }, adminTok); check("withdraw", r.s === 201, r);
  const wId = r.data.payload._id;
  r = await call("POST", `/due/details/${dueId}/transactions/${wId}/reverse`, {}, adminTok); check("reverse", r.s === 201, r);
  r = await call("POST", `/due/details/${dueId}/transactions/${wId}/reverse`, {}, adminTok); check("double reverse blocked", r.s === 409, r);
  r = await call("GET", `/due/details/${dueId}`, null, adminTok);
  const d = r.data.payload.dataValue; check("due balance 1200/300", d.fixedTk === 1200 && d.paidTk === 300 && d.remaining === 900, d);
  r = await call("GET", `/due/details/${dueId}/transactions`, null, adminTok);
  check("history kept", r.data.payload.history.length === 5, r.data.payload.history.map((h) => h.type));
  r = await call("PUT", `/due/details/update/${dueId}`, { paidTk: Number(d.paidTk) + 50 }, adminTok); check("legacy update -> ledger", r.s === 201, r);

  // Cada -> income
  r = await call("POST", "/cada/details/create", { name: "সুনীল দাস", fixedTk: 500, paidTk: 0 }, adminTok); check("create cada", r.s === 201, r);
  const cadaId = r.data.payload.insertedId;
  r = await call("POST", `/cada/details/${cadaId}/payments`, { amount: 200, note: "প্রথম কিস্তি" }, adminTok); check("pronami payment saved, not added to income", r.s === 201 && !r.data.payload.earnId, r);
  r = await call("PATCH", `/cada/details/update/${cadaId}`, { name: "সুনীল দাস", fixedTk: 500, payTk: 100 }, adminTok); check("legacy cada update", r.s === 201, r);
  r = await call("PATCH", `/cada/details/update/${cadaId}`, { payTk: 50, addToIncome: true }, adminTok); check("pronami never goes to income, even if asked", r.s === 201 && !r.data.payload.payment.earnId, r);
  const cada = await db.Cada.findOne({ _id: new (require("mongodb").ObjectId)(cadaId) });
  check("cada paid total 350", cada.paidTk === 350, cada);
  const earns = await db.earnsCollection.find({ source: "cada" }).toArray();
  check("no income rows from pronami", earns.length === 0, earns);
  r = await call("POST", `/cada/details/${cadaId}/payments`, { amount: "abc" }, adminTok); check("invalid amount rejected", r.s === 400, r);

  // Atomicity: make the earn insert fail and check the chanda total is unchanged.
  await db.client.db("rbcDatabase").command({ collMod: "earns", validator: { earnValue: { $type: "string" } }, validationAction: "error" });
  r = await call("POST", `/cada/details/${cadaId}/payments`, { amount: 10 }, adminTok); check("pronami payment independent of income table", r.s === 201, r);
  await db.Cada.updateOne({ _id: cada._id }, { $set: { paidTk: 350 } });

  // Mass assignment / operator injection
  await db.client.db("rbcDatabase").command({ collMod: "earns", validator: {} });

  // Puja pronami lists (one per puja + year)
  r = await call("GET", "/cada/campaigns", null, adminTok);
  const firstCamp = r.data.payload?.[0];
  check("old entries moved into a default list", r.s === 200 && firstCamp?.current && firstCamp.stats.count >= 1, r.data);
  r = await call("POST", "/cada/campaigns", { name: "কালী পূজা", year: "২০২৭", copyFrom: firstCamp._id, copyAmounts: true }, adminTok);
  check("new list copies names, paid starts at 0", r.s === 201 && r.data.payload.copied >= 1, r.data);
  const kali = r.data.payload.insertedId;
  r = await call("POST", "/cada/campaigns", { name: "কালী পূজা", year: 2027 }, adminTok); check("same puja+year twice -> 409", r.s === 409, r);
  r = await call("GET", "/cada/details?page=1", null, adminTok);
  check("list opens the current (new) list", r.data.payload?.campaign?._id === kali && r.data.payload.summary.paid === 0 && r.data.payload.summary.unpaid >= 1, r.data.payload);
  r = await call("GET", `/cada/details?page=1&campaign=${firstCamp._id}`, null, adminTok);
  check("old year still readable", r.s === 200 && r.data.payload.summary.paid === 350, r.data.payload?.summary);
  r = await call("POST", "/cada/details/create", { name: "সুনীল দাস", fixedTk: 1 }, adminTok); check("same name twice in one list -> 409", r.s === 409, r);
  r = await call("POST", "/cada/details/create", { name: "নতুন নাম", fixedTk: 300, campaignId: kali }, adminTok); check("add to chosen list", r.s === 201, r);
  r = await call("PATCH", `/cada/campaigns/${firstCamp._id}`, { status: "closed" }, adminTok); check("close old list", r.s === 200 && r.data.payload.status === "closed", r);
  r = await call("POST", `/cada/details/${cadaId}/payments`, { amount: 5 }, adminTok); check("closed list is read only", r.s === 409, r);
  r = await call("DELETE", `/cada/campaigns/${kali}`, null, adminTok); check("list with people can't be deleted", r.s === 409, r);
  r = await call("GET", `/cada/details?export=1&campaign=${firstCamp._id}`, null, adminTok); check("export a past year", r.s === 200 && r.data.payload.items.length >= 1, r.data);
  r = await call("PATCH", `/cada/campaigns/${firstCamp._id}`, { status: "active" }, adminTok);
  r = await call("POST", "/api/v1/earns/create-earns", { earnDate: "2026-01-01", senderName: "a", earnValue: 5, catagory: "rbc", type: "cada", isAdmin: true, $where: "1" }, adminTok);
  const e = await db.earnsCollection.findOne({ _id: new (require("mongodb").ObjectId)(r.data.insertedId) });
  check("extra fields dropped", r.s === 201 && e && !("isAdmin" in e), e);
  r = await call("POST", "/api/v1/spends/create-spends", { spendDate: "2026-01-01", spenderName: "a", spendDetails: "x", spendValue: 50, catagory: "bank", type: "bank" }, adminTok);
  check("spend bank category allowed", r.s === 201, r);
  r = await call("GET", "/api/v1/spends?search=bank", null, adminTok); check("spend bank filter", r.s === 200 && r.data.length === 1, r.data);
  r = await call("GET", "/api/v1/earns?search=rbc", null, adminTok); check("earn list", r.s === 200 && Array.isArray(r.data), r);
  r = await call("DELETE", `/api/v1/earns/${e._id}`, null, adminTok); check("earn delete /:id", r.s === 200, r);

  r = await call("POST", "/api/v1/push/broadcast", { title: "x" }); check("broadcast needs login", r.s === 401, r);
  r = await call("POST", "/api/v1/uploads/image", { image: "aGVsbG8=" }, adminTok); check("upload rejects non-image", r.s === 400, r);
  // Without a working imgbb key the image is kept in MongoDB and served by the API.
  { const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    r = await call("POST", "/api/v1/uploads/image", { image: `data:image/png;base64,${png}` }, adminTok);
    check("upload falls back to database", r.s === 201 && r.data.storage === "database" && /\/api\/v1\/uploads\/image\/[a-f0-9]{24}$/.test(r.data.url), r);
    const path = new URL(r.data.url).pathname;
    const img = await fetch(base + path);
    const bytes = Buffer.from(await img.arrayBuffer());
    check("stored image is served back", img.status === 200 && img.headers.get("content-type") === "image/png" && bytes.equals(Buffer.from(png, "base64")) && /immutable/.test(img.headers.get("cache-control")), { status: img.status });
    const again = await call("POST", "/api/v1/uploads/image", { image: `data:image/png;base64,${png}` }, adminTok);
    check("same picture is not stored twice", again.s === 200 && again.data.reused === true && again.data.url === r.data.url, again);
    const files = await db.client.db("rbcDatabase").collection("images.files").countDocuments();
    check("only one copy in the database", files === 1, { files });
    r = await call("POST", "/api/v1/uploads/image", { image: `data:image/png;base64,${png}` }); check("upload needs login", r.s === 401, r);
    { const plain = (await call("POST", "/api/auth/create", {}, "plain@rbc.com")).data;
      r = await call("POST", "/api/v1/uploads/image", { image: `data:image/png;base64,${png}` }, plain); check("any signed-in member can upload a post picture", r.s === 200 || r.s === 201, r); }
    const missing = await fetch(base + "/api/v1/uploads/image/aaaaaaaaaaaaaaaaaaaaaaaa"); check("unknown image -> 404", missing.status === 404, { s: missing.status }); }
  // প্রথম টাইটেল (প্রণামী পেজের শিরোনাম) মোছা যায় না, বাকিগুলো যায়
  { await call("POST", "/title/heading/create", { title: "প্রণামী শিরোনাম" }, adminTok);
    await call("POST", "/title/heading/create", { title: "স্ক্রল খবর" }, adminTok);
    const list = (await call("GET", "/title/heading")).data.payload;
    const [t1, t2] = list;
    r = await call("DELETE", `/title/heading/${t1._id}`, null, adminTok); check("first title cannot be deleted", r.s === 403, r);
    r = await call("DELETE", `/title/heading/${t2._id}`, null, adminTok); check("other title can be deleted", r.s === 200, r);
    const after = (await call("GET", "/title/heading")).data.payload;
    check("first title still there", after.length === list.length - 1 && after[0]._id === t1._id, after); }
  // হাতে লেখা নতুন ধরন সংরক্ষণ হয়
  r = await call("POST", "/api/v1/earns/create-earns", { earnDate: "2026-02-01", senderName: "দাতা", earnValue: 50, catagory: "rbc", type: "দান বাক্স" }, adminTok);
  { const saved = (await call("GET", "/api/v1/earns", null, adminTok)).data.find((e) => e.senderName === "দাতা");
    check("custom income type saved as typed", r.s === 201 && saved?.type === "দান বাক্স", saved); }
  // ---- রোল ও অনুমতি, কার্যক্রমের ইতিহাস ----
  { const memTok = (await call("POST", "/api/auth/create", {}, "member@rbc.com")).data;
    await db.authUser.updateOne({ email: "member@rbc.com" }, { $set: { role: "rbc" } });
    const member = await db.authUser.findOne({ email: "member@rbc.com" });
    r = await call("POST", "/api/v1/earns/create-earns", { earnDate: "2026-03-01", senderName: "m", earnValue: 10, catagory: "rbc", type: "cada" }, memTok);
    check("club member cannot add income by default", r.s === 403, r);
    r = await call("GET", "/api/v1/earns", null, memTok); check("club member still reads income list (default unchanged)", r.s === 200, r);

    r = await call("GET", "/api/v1/roles", null, memTok); check("roles list is super admin only", r.s === 403, r);
    r = await call("GET", "/api/v1/roles", null, adminTok);
    const manager = r.data.roles?.find((x) => x.slug === "manager");
    check("built-in manager role exists", r.s === 200 && !!manager && manager.permissions.includes("earns:create") && r.data.catalog.resources.length > 10, r.data);

    r = await call("PATCH", `/api/auth/user/update/${member._id}`, { extraRoles: [manager._id] }, adminTok); check("admin gives manager role", r.s === 200, r);
    r = await call("GET", "/api/auth/single/user", null, memTok);
    check("member sees club role + manager permissions", r.data.role === "rbc" && r.data.effectivePermissions.includes("monthly:create") && r.data.customRoleNames[0]?.name === "ম্যানেজার", r.data);
    r = await call("POST", "/api/v1/earns/create-earns", { earnDate: "2026-03-01", senderName: "ম্যানেজার জমা", earnValue: 10, catagory: "rbc", type: "cada" }, memTok);
    check("manager can add income", r.s === 201, r);
    const earnId = r.data.insertedId;
    r = await call("PATCH", `/api/v1/earns/update/${earnId}`, { earnValue: 20 }, memTok); check("manager can edit income", r.s === 200, r);
    r = await call("GET", "/api/month/cada/admin", null, memTok); check("manager reads everyone's monthly dues", r.s === 200, r);
    r = await call("GET", "/api/auth/user", null, memTok);
    check("manager sees only member names for the subscription form", r.s === 200 && r.data.every((u) => !("extraRoles" in u) && !("permissions" in u) && !("uid" in u)), r.data);
    r = await call("PATCH", `/api/auth/user/update/${member._id}`, { role: "admin" }, memTok); check("manager cannot change roles", r.s === 403, r);
    r = await call("POST", "/title/heading/create", { title: "x" }, memTok); check("manager has no title access", r.s === 403, r);

    // a single permission given directly
    r = await call("PATCH", `/api/auth/user/update/${member._id}`, { permissions: ["titles:create", "bogus.key"] }, adminTok);
    check("direct permission saved (unknown keys dropped)", r.s === 200 && (await db.authUser.findOne({ email: "member@rbc.com" })).permissions.join() === "titles:create", {});
    r = await call("POST", "/title/heading/create", { title: "সদস্যের টাইটেল" }, memTok); check("direct permission works", r.s === 200, r);

    // custom role
    r = await call("POST", "/api/v1/roles", { name: "ব্যানার দেখাশোনা", permissions: ["banners:create", "nope"] }, adminTok); check("admin creates custom role", r.s === 201, r);
    const customId = r.data._id;
    r = await call("PUT", `/api/v1/roles/${customId}`, { name: "ব্যানার দেখাশোনা", permissions: ["banners:create", "meet:update"] }, adminTok); check("admin edits custom role", r.s === 200, r);
    r = await call("PATCH", `/api/auth/user/update/${member._id}`, { extraRoles: [] }, adminTok);
    r = await call("POST", "/api/v1/earns/create-earns", { earnDate: "2026-03-01", senderName: "m", earnValue: 10, catagory: "rbc", type: "cada" }, memTok);
    check("removing the role removes the access at once", r.s === 403, r);
    r = await call("DELETE", `/api/v1/roles/${customId}`, null, adminTok); check("admin deletes custom role", r.s === 200, r);

    // প্রতিটি কাজের আলাদা অনুমতি: শুধু দেখা দিলে যোগ/এডিট/মোছা করা যায় না
    r = await call("PATCH", `/api/auth/user/update/${member._id}`, { extraRoles: [], permissions: ["titles:read", "titles:create"] }, adminTok);
    const tl = (await call("GET", "/title/heading")).data.payload;
    const last = tl[tl.length - 1];
    r = await call("GET", `/title/heading/${last._id}`, null, memTok); check("read permission opens reading", r.s === 200, r);
    r = await call("PUT", `/title/heading/update/${last._id}`, { title: "y" }, memTok); check("without update permission edit is refused", r.s === 403, r);
    r = await call("DELETE", `/title/heading/${last._id}`, null, memTok); check("without delete permission delete is refused", r.s === 403, r);
    r = await call("PATCH", `/api/auth/user/update/${member._id}`, { permissions: ["titles:read", "titles:update"] }, adminTok);
    r = await call("PUT", `/title/heading/update/${last._id}`, { title: "y" }, memTok); check("update permission allows edit", r.s < 300, r);
    r = await call("PATCH", `/api/auth/user/update/${member._id}`, { permissions: ["finance.add-earn"] }, adminTok);
    check("old-style keys are converted", (await db.authUser.findOne({ email: "member@rbc.com" })).permissions.includes("earns:delete"), {});

    // An ordinary user given the notice tool gets notices only
    await call("POST", "/api/auth/create", {}, "plain@rbc.com");
    const plainTok = (await call("POST", "/api/auth/create", {}, "plain@rbc.com")).data;
    const plainId = (await db.authUser.findOne({ email: "plain@rbc.com" }))._id;
    const grant = (permissions) => call("PATCH", `/api/auth/user/update/${plainId}`, { permissions }, adminTok);
    const docs = {};
    for (const type of ["notice", "payslip", "report"]) docs[type] = (await call("POST", "/api/v1/documents", { type, title: `t ${type}` }, adminTok)).data.payload._id;
    const get = (p) => call("GET", `/api/v1/documents${p}`, null, plainTok), save = (type) => call("POST", "/api/v1/documents", { type, title: "x" }, plainTok);
    r = await get(""); check("plain user: no documents", r.s === 403, r);
    await grant(["documents:read", "documents:create"]);
    r = await get(""); check("notice user: list has only notices", r.s === 200 && r.data.payload.items.length > 0 && r.data.payload.items.every((d) => d.type === "notice") && Object.keys(r.data.payload.counts).join() === "notice", r);
    r = await get("?export=1&type=payslip"); check("notice user: asking for receipts gives none", r.s === 200 && r.data.payload.items.length === 0, r);
    r = await get("?type=report&page=1"); check("notice user: asking for reports gives none", r.s === 200 && r.data.payload.total === 0, r);
    r = await get(`/${docs.notice}`); check("notice user: opens a notice", r.s === 200, r);
    for (const type of ["payslip", "report"]) { r = await get(`/${docs[type]}`); check(`notice user: cannot open a ${type} by address`, r.s === 403, r); }
    r = await save("notice"); check("notice user: saves a notice", r.s === 201, r);
    r = await save("payslip"); check("notice user: cannot make a receipt", r.s === 403, r);
    r = await call("GET", "/api/auth/user", null, plainTok); check("notice user: no member list with phones", r.s === 403, r);
    await grant(["receipts:read", "receipts:create"]);
    r = await get(""); check("receipt user: only receipts", r.s === 200 && r.data.payload.items.length > 0 && r.data.payload.items.every((d) => d.type === "payslip"), r);
    r = await save("payslip"); check("receipt user: saves a receipt", r.s === 201, r);
    r = await save("notice"); check("receipt user: no notice", r.s === 403, r);
    await grant(["monthly:create"]);
    r = await save("payslip"); check("subscription collector: receipt copy is kept", r.s === 201, r);
    r = await get(""); check("subscription collector: cannot read documents", r.s === 403, r);
    r = await get.call(null, `/${docs.payslip}`); check("subscription collector: cannot open a receipt", r.s === 403, r);
    await grant([]);
    r = await call("PATCH", `/api/auth/user/update/${member._id}`, { permissions: [] }, adminTok);

    // activity log
    await new Promise((ok) => setTimeout(ok, 200));
    r = await call("GET", "/api/v1/audit", null, memTok); check("activity log is super admin only", r.s === 403, r);
    r = await call("GET", "/api/v1/audit?finance=1&actor=member@rbc.com", null, adminTok);
    const edit = r.data.items?.find((i) => i.action === "এডিট" && i.area === "আয়");
    check("log shows who edited income, with old and new value", r.s === 200 && edit && edit.actor.email === "member@rbc.com" && edit.before.earnValue === 10 && edit.after.earnValue === 20, r.data.items?.slice(0, 3));
    check("refused attempts are logged too", r.data.items.some((i) => i.status === 403 && i.area === "আয়"), {});
    r = await call("GET", "/api/v1/audit?area=" + encodeURIComponent("ব্যবহারকারী ও রোল"), null, adminTok);
    check("role changes logged with before/after", r.data.items.some((i) => i.path.includes("/api/auth/user/update") && Array.isArray(i.before?.extraRoles)) && r.data.items.some((i) => i.note?.includes("নতুন রোল")), r.data.items?.slice(0, 2));
  }
  // pagination
  for (const [d, v] of [["2026-03-01", 30], ["2026-04-01", 40], ["2026-05-01", 50]]) await call("POST", "/api/v1/earns/create-earns", { earnDate: d, senderName: "পেজ", earnValue: v, catagory: "rbc", type: "cada" }, adminTok);
  r = await call("GET", "/api/v1/earns?page=1&limit=2&q=" + encodeURIComponent("পেজ"), null, adminTok);
  check("earns paged newest first", r.s === 200 && r.data.items.length === 2 && r.data.total === 3 && r.data.pages === 2 && r.data.items[0].earnDate === "2026-05-01" && r.data.summary.total === 120, r.data);
  r = await call("GET", "/api/v1/earns?page=1&sort=value&order=asc&from=2026-04-01&to=2026-05-01&q=" + encodeURIComponent("পেজ"), null, adminTok);
  check("earns date range + sort", r.data.total === 2 && r.data.items[0].earnValue === 40, r.data);
  r = await call("GET", "/api/v1/earns", null, adminTok); check("earns without page still full array", Array.isArray(r.data), {});
  r = await call("GET", "/due/details?page=1&limit=5", null, adminTok);
  check("dues paged with summary", r.s === 200 && Array.isArray(r.data.payload?.items) && typeof r.data.payload.summary.remaining === "number", r.data);
  r = await call("GET", "/cada/details?page=1", null, adminTok); check("pronami paged", r.s === 200 && Array.isArray(r.data.payload?.items), r.data);
  r = await call("GET", "/api/auth/user?page=1&limit=1", null, adminTok); check("users paged", r.s === 200 && r.data.items.length === 1 && r.data.total >= 2 && r.data.counts, r.data);
  // Accounts PDF: club / village / both
  for (const cat of ["rbc", "village", "all"]) {
    const res = await fetch(`${base}/api/v1/pdv-csv-generate/pdf?cat=${cat}`, { headers: { authorization: `Bearer ${adminTok}` } });
    const buf = Buffer.from(await res.arrayBuffer());
    check(`accounts PDF (${cat}) is a real PDF`, res.status === 200 && /application\/pdf/.test(res.headers.get("content-type") || "") && buf.slice(0, 5).toString() === "%PDF-" && buf.length > 3000, { s: res.status, len: buf.length });
  }

  // Presentation (TV / slides)
  { const pTok = (await call("POST", "/api/auth/create", {}, "presenter@rbc.com")).data;
    const presenterUser = await db.authUser.findOne({ email: "presenter@rbc.com" });
    r = await call("GET", "/api/v1/present/data", null, pTok); check("presentation needs permission", r.s === 403, r);
    r = await call("GET", "/api/v1/present/data", null, adminTok);
    check("admin gets presentation data", r.s === 200 && Array.isArray(r.data.income) && Array.isArray(r.data.expense) && r.data.income.every((x) => x.y && x.m && "s" in x) && Array.isArray(r.data.pronami) && r.data.dues && r.data.site, Object.keys(r.data || {}));
    r = await call("PUT", "/api/v1/present/config", { sections: { puja: false, dues: false }, interval: 10 }, adminTok); check("admin limits sections", r.s === 200 && r.data.sections.puja === false && r.data.sections.income === true, r);
    r = await call("PUT", "/api/v1/present/config", { sections: {} }, pTok); check("presenter cannot change config", r.s === 403, r);
    await call("PATCH", `/api/auth/user/update/${presenterUser._id}`, { permissions: ["present:read"] }, adminTok);
    r = await call("GET", "/api/v1/present/data", null, pTok);
    check("presenter gets only allowed sections", r.s === 200 && !r.data.dues && !r.data.puja && Array.isArray(r.data.income) && !r.data.allowed.includes("dues"), Object.keys(r.data || {}));
    r = await call("GET", "/api/v1/present/data", null, adminTok); check("super admin still sees everything", r.s === 200 && r.data.dues && r.data.allowed.includes("puja"), r.data.allowed);
    // TV pairing
    r = await call("POST", "/api/v1/present/tv", {}); check("tv gets a 6-digit code without login", r.s === 201 && /^\d{6}$/.test(r.data.code) && r.data.key, r);
    const { code, key } = r.data;
    r = await call("GET", `/api/v1/present/tv/${code}?key=${key}&v=-1`); check("tv waits for a phone", r.s === 200 && r.data.status === "waiting" && !r.data.deck, r.data);
    r = await call("GET", `/api/v1/present/tv/${code}?key=wrong`); check("tv code needs its secret key", r.s === 404, r);
    r = await call("POST", "/api/v1/present/pair", { code }, userTok.replace(/./, "x")); check("pairing needs login", r.s === 401, r);
    r = await call("POST", "/api/v1/present/pair", { code: "000000" }, pTok); check("wrong code -> 404", r.s === 404, r);
    r = await call("POST", "/api/v1/present/pair", { code }, pTok); check("presenter pairs the tv", r.s === 200, r);
    r = await call("PUT", `/api/v1/present/session/${code}`, { state: { slide: 3, playing: true, interval: 10 }, deck: { slides: [{ k: "cover" }] } }, pTok); check("phone sends slides", r.s === 200 && r.data.v >= 2, r);
    r = await call("GET", `/api/v1/present/tv/${code}?key=${key}&v=0`); check("tv receives slide + deck", r.data.status === "active" && r.data.state.slide === 3 && r.data.deck?.slides?.length === 1, r.data);
    const v = r.data.v;
    r = await call("GET", `/api/v1/present/tv/${code}?key=${key}&v=${v}`); check("no change -> tiny reply", r.data.v === v && !("state" in r.data), r.data);
    r = await call("PUT", `/api/v1/present/session/${code}`, { state: { slide: 4 } }, pTok);
    r = await call("GET", `/api/v1/present/tv/${code}?key=${key}&v=${v}`); check("slide change without resending deck", r.data.state.slide === 4 && r.data.deck === undefined, r.data);
    const other = (await call("POST", "/api/auth/create", {}, "other@rbc.com")).data;
    const otherUser = await db.authUser.findOne({ email: "other@rbc.com" });
    await call("PATCH", `/api/auth/user/update/${otherUser._id}`, { permissions: ["present:read"] }, adminTok);
    r = await call("PUT", `/api/v1/present/session/${code}`, { state: { slide: 0 } }, other); check("someone else cannot take over", r.s === 403, r);
    r = await call("DELETE", `/api/v1/present/session/${code}`, null, pTok); check("presenter ends", r.s === 200, r);
    r = await call("GET", `/api/v1/present/tv/${code}?key=${key}&v=0`); check("tv back to its code screen (same code), slides cleared", r.data.status === "waiting" && !r.data.deck && !r.data.state, r.data);
    r = await call("GET", "/api/v1/audit?area=" + encodeURIComponent("প্রেজেন্টেশন"), null, adminTok);
    check("pairing logged, slide changes not", r.data.items.some((i) => i.path === "/api/v1/present/pair") && !r.data.items.some((i) => i.path.includes("/session/")), r.data.items?.map((i) => i.path));
    await call("PUT", "/api/v1/present/config", { sections: {} }, adminTok);
    // Website cast: anyone, no login
    const wcall = async (method, url, body, tok) => { const rr = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(tok ? { "x-cast-token": tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await rr.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { s: rr.status, data: d }; };
    r = await call("POST", "/api/v1/present/tv", {}); const w = r.data;
    r = await wcall("POST", `/api/v1/present/tv/000000/web`, {}); check("cast: wrong code -> 404", r.s === 404, r);
    r = await wcall("POST", `/api/v1/present/tv/${w.code}/web`, { name: "ফোন", path: "/upcomming" }); check("cast: anyone pairs without login", r.s === 201 && r.data.token.length === 48 && r.data.path === "/upcomming", r);
    const ct = r.data.token;
    r = await call("GET", `/api/v1/present/tv/${w.code}?key=${w.key}&v=-1`); check("cast: tv gets web state", r.data.status === "active" && r.data.state.mode === "web" && r.data.state.path === "/upcomming" && !r.data.deck, r.data);
    r = await wcall("POST", `/api/v1/present/tv/${w.code}/web`, {}); check("cast: second phone blocked", r.s === 409, r);
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { cmd: { t: "by", dy: 600 } }, "x".repeat(48)); check("cast: wrong token rejected", r.s === 403, r);
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { cmd: { t: "by", dy: 600 } }); check("cast: no token rejected", r.s === 403, r);
    for (const bad of ["/dashboard", "/earn-view", "//evil.com", "https://evil.com", "/pujacalculation/details/1", "/present?pair=1", "javascript:alert(1)"]) {
      r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { path: bad }, ct); check(`cast: blocked path ${bad}`, r.s === 400, r);
    }
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { path: "/posts/all", zoom: 1.5 }, ct); check("cast: change page + zoom", r.s === 200 && r.data.path === "/posts/all" && r.data.zoom === 1.5, r);
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { cmd: { t: "by", dy: 99999 } }, ct);
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { cmd: { t: "rm -rf" } }, ct); check("cast: unknown command rejected", r.s === 400, r);
    r = await call("GET", `/api/v1/present/tv/${w.code}?key=${w.key}&v=0&at=${encodeURIComponent("/posts/all")}&pos=42`);
    check("cast: tv receives scroll command (clamped)", r.data.state.path === "/posts/all" && r.data.state.cmds.some((c) => c.t === "by" && c.dy === 5000), r.data.state);
    await new Promise((ok) => setTimeout(ok, 150));
    r = await wcall("GET", `/api/v1/present/tv/${w.code}/web`, null, ct); check("cast: phone sees tv online + position", r.s === 200 && r.data.tvOnline && r.data.tvAt === "/posts/all" && r.data.tvPos === 42, r.data);
    r = await call("POST", "/api/v1/present/pair", { code: w.code }, pTok); check("cast: presenter cannot grab an active cast", r.s === 409, r);
    r = await wcall("DELETE", `/api/v1/present/tv/${w.code}/web`, null, ct); check("cast: phone stops", r.s === 200, r);
    r = await call("GET", `/api/v1/present/tv/${w.code}?key=${w.key}&v=0`); check("cast: tv back to code screen", r.data.status === "waiting" && !r.data.state, r.data);
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { cmd: { t: "top" } }, ct); check("cast: old token dead after stop", r.s === 403, r);
    // One pairing for everything
    r = await wcall("POST", `/api/v1/present/tv/${w.code}/web`, { name: "রিমা" }); const t1 = r.data.token;
    await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { path: "/posts/all" }, t1);
    r = await wcall("POST", `/api/v1/present/tv/${w.code}/web`, {}, t1); check("cast: same phone reopens -> same token, page kept, no 409", r.s === 201 && r.data.token === t1 && r.data.resumed && r.data.path === "/posts/all", r.data);
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { scroll: 0.5, auto: 2 }, t1); check("cast: absolute scroll", r.s === 200 && r.data.auto === 2, r);
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { scroll: 0.7 }, t1); check("cast: manual scroll stops auto-scroll", r.data.auto === 0, r.data);
    r = await call("GET", `/api/v1/present/tv/${w.code}?key=${w.key}&v=0`); check("cast: tv gets scroll target", r.data.state.scroll?.pos === 0.7, r.data.state);
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { scroll: 2 }, t1); check("cast: bad scroll rejected", r.s === 400, r);
    r = await fetch(base + "/api/v1/present/pair", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${pTok}`, "x-cast-token": t1 }, body: JSON.stringify({ code: w.code }) }).then(async (x) => ({ s: x.status, data: await x.json() }));
    check("cast: same phone switches to slides without a new code", r.s === 200 && r.data.token === t1, r);
    r = await fetch(base + `/api/v1/present/session/${w.code}`, { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${pTok}`, "x-cast-token": t1 }, body: JSON.stringify({ state: { slide: 2 }, deck: { slides: [{ k: "cover" }] } }) });
    check("cast: slides sent with the same pairing", r.status === 200, r.status);
    r = await call("GET", `/api/v1/present/tv/${w.code}?key=${w.key}&v=-1`); check("cast: tv now shows slides", r.data.state.slide === 2 && !r.data.state.mode && r.data.deck?.slides?.length === 1, r.data.state);
    r = await wcall("PUT", `/api/v1/present/tv/${w.code}/web`, { path: "/upcomming" }, t1); check("cast: and back to the website, same pairing", r.s === 200 && r.data.mode === "web" && r.data.path === "/upcomming", r);
    r = await wcall("POST", `/api/v1/present/tv/${w.code}/web`, {}); check("cast: another phone still blocked while this phone is alive", r.s === 409, r);
    await db.client.db("rbcDatabase").collection("presentSessions").updateOne({ code: w.code }, { $set: { ctlSeenAt: new Date(Date.now() - 120000), ctlAt: new Date(Date.now() - 120000) } });
    r = await wcall("POST", `/api/v1/present/tv/${w.code}/web`, {}); check("cast: phone gone for 2 minutes -> someone else can connect", r.s === 201 && r.data.token !== t1, r);
    const t2 = r.data.token;
    r = await wcall("GET", `/api/v1/present/tv/${w.code}/web`, null, t1); check("cast: the old phone is now out", r.s === 403, r);
    r = await call("POST", `/api/v1/present/tv/${w.code}/release`, { key: "x".repeat(36) }); check("tv release needs the tv key", r.s === 404, r);
    r = await call("POST", `/api/v1/present/tv/${w.code}/release`, { key: w.key }); check("tv remote: disconnect from the tv itself", r.s === 200, r);
    r = await call("GET", `/api/v1/present/tv/${w.code}?key=${w.key}&v=0`); check("tv remote: back to code screen", r.data.status === "waiting" && !r.data.state, r.data);
    r = await wcall("GET", `/api/v1/present/tv/${w.code}/web`, null, t2); check("tv remote: phone token cancelled", r.s === 403, r);
  }
  r = await call("GET", "/api/v1/daily/wish?key=wrong"); check("wrong cron key", r.s === 401, r);
  r = await call("GET", "/nope"); check("404 json", r.s === 404, r);
  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  server.close(); await db.client.close(); await rs.stop(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
