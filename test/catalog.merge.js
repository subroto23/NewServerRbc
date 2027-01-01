// তৈরি ফর্দ এক করার পরীক্ষা: লাইভের মতো পুরনো অবস্থা (দুর্গাপূজা তালিকা + টেমপ্লেটের তালিকা) in-memory ডাটাবেজে বসিয়ে
// এক করার ধাপ চালানো হয়। production ডাটাবেজ ছোঁয় না।
const path = require("path");
const crypto = require("crypto");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const ROOT = path.join(__dirname, "..");
const F = path.join(ROOT, "src/modules/funds/");
(async () => {
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  Object.assign(process.env, {
    MONGODB_ATLAS_URL: rs.getUri(), AUTH_ACCESS_KEY_TOKEN: "k".repeat(48), NODE_ENV: "test", CRON_SECRET: "cron123",
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ type: "service_account", project_id: "p", client_email: "a@p.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
  });
  const admin = require(path.join(ROOT, "src/lib/firebaseAdmin"));
  Object.defineProperty(admin, "auth", { configurable: true, value: () => ({ verifyIdToken: async (t) => ({ email: t, uid: t, name: t.split("@")[0] }) }) });
  const { mongodbUrl } = require(path.join(ROOT, "src/secret"));
  if (mongodbUrl !== rs.getUri() || !/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(mongodbUrl)) { console.error("ABORT"); await rs.stop(); process.exit(1); }
  const db = require(path.join(ROOT, "src/Dbconfig/DatabaseConfig"));
  await db.mongodbConnection();
  const mongo = db.client.db("rbcDatabase");
  const Catalog = mongo.collection("fundCatalog"), Meta = mongo.collection("fundMeta");

  // লাইভের মতো পুরনো অবস্থা: শুরুর তালিকা "দুর্গাপূজা" নামে, আগের দুই হালনাগাদ হয়ে গেছে
  const seed = require(F + "catalogSeed"), m1 = require(F + "catalogMore"), m2 = require(F + "catalogMore2");
  let rows = seed.rows.map(([g, n]) => ({ g, n }));
  for (const m of [m1, m2]) {
    for (const [a, b] of Object.entries(m.rename || {})) rows.forEach((x) => { if (x.n === a) x.n = b; });
    for (const [a, b] of Object.entries(m.groupRename || {})) rows.forEach((x) => { if (x.g === a) x.g = b; });
    const names = new Set(rows.map((x) => x.n)); const add = []; const gone = [];
    for (const [a, parts] of Object.entries(m.split || {})) { const r = rows.find((x) => x.n === a); if (!r) continue; parts.forEach((p) => { if (!names.has(p)) { names.add(p); add.push({ g: r.g, n: p }); } }); gone.push(r); }
    (m.rows || []).forEach(([g, n]) => { if (!names.has(n)) { names.add(n); add.push({ g, n }); } });
    rows = rows.filter((x) => !gone.includes(x)).concat(add);
  }
  const now = new Date();
  // LIVE=<ফাইল>: লাইভ ডাটাবেজের কপি (শুধু পড়ে নামানো) থেকে শুরু, যেখানে আগের "one" আংশিক রূপে চলে গেছে
  if (process.env.LIVE) {
    const { ObjectId } = require(path.join(ROOT, "node_modules/mongodb"));
    const live = JSON.parse(require("fs").readFileSync(process.env.LIVE, "utf8"));
    await Catalog.insertMany(live.rows.map((r) => ({ ...r, _id: new ObjectId(r._id) })));
    await Meta.insertMany(live.meta);
  } else {
  await Catalog.insertMany(rows.map((x, i) => ({ list: "দুর্গাপূজা", group: x.g, name: x.n, unit: "", order: i, createdAt: now })));
  await Catalog.insertMany([
    { list: "লক্ষ্মী পূজা (কোজাগরী)", group: "লক্ষ্মী পূজার বিশেষ উপকরণ", name: "চাঁদের আলোয় খই", order: 1 },
    { list: "লক্ষ্মী পূজা (কোজাগরী)", group: "ভোগ", name: "আতপ চাল (পায়েস)", order: 2 },
    { list: "বার্ষিক ক্রীড়া প্রতিযোগিতা", group: "খেলা", name: "নিজে লেখা বিশেষ জিনিস", order: 3 },
  ]);
  await Meta.insertMany([{ _id: m1.version }, { _id: m2.version }]);
  }
  const before = await Catalog.countDocuments();
  const beforeIds = new Set((await Catalog.find({}, { projection: { _id: 1 } }).toArray()).map((x) => String(x._id)));

  const app = require(path.join(ROOT, "src/app"));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => { const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; } return { s: r.status, data }; };
  let fails = 0; const check = (name, cond, extra) => { console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(extra)); if (!cond) fails++; };
  const boss = (await call("POST", "/api/auth/create", {}, "boss@rbc.com")).data;
  await db.authUser.updateOne({ email: "boss@rbc.com" }, { $set: { role: "admin" } });

  const r = await call("GET", "/api/v1/funds/catalog", null, boss);
  if (!r.data?.payload) console.log(r, typeof boss, String(JSON.stringify(boss)).slice(0, 200));
  const items = r.data.payload.items;
  if (process.env.DUMP) require("fs").writeFileSync(process.env.DUMP, JSON.stringify(items.map((i) => [i.group, i.name])));
  const n = (x) => items.filter((i) => i.name === x).length;
  const g = (x) => items.find((i) => i.name === x)?.group;
  const key = (x) => String(x).toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const keys = items.map((i) => key(i.name));
  const meta = await Meta.findOne({ _id: "catalog-2027-01-two" });
  console.log("before", before, "after", items.length, meta);
  check("one list only", r.data.payload.lists.join() === "ফর্দ" && [...new Set((await Catalog.find({}, { projection: { list: 1 } }).toArray()).map((x) => x.list))].join() === "ফর্দ");
  check("no two items with the same name", new Set(keys).size === keys.length, keys.filter((k, i) => keys.indexOf(k) !== i).slice(0, 10));
  check("user's own items kept", process.env.LIVE || n("নিজে লেখা বিশেষ জিনিস") === 1);
  check("আতপ চাল once", n("আতপ চাল") === 1 && n("আতপ চাল (পায়েস)") === 0 && n("আতপ চাল (ভোগ)") === 0);
  check("বাতাসা, খই once", n("বাতাসা") === 1 && n("হরির লুটের বাতাসা") === 0 && n("খই") === 1 && n("চাঁদের আলোয় খই") === 0);
  check("মুগ ডাল, ঘি, সরিষার তেল once", n("মুগ ডাল") === 1 && n("মুগ ডাল (ভোগ)") === 0 && n("ঘি") === 1 && n("ঘি (কৌটা)") === 0 && n("সরিষার তেল") === 1);
  check("নাড়ু, মুড়ি present", n("নাড়ু") === 1 && n("মুড়ি") === 1);
  check("vegetables in কাঁচা বাজার", ["গাজর", "টমেটো", "শিম", "ফুলকপি", "বাঁধাকপি", "আদা", "আলু", "করলা", "বরবটি"].every((x) => g(x) === "কাঁচা বাজার"), ["গাজর", "আদা", "আলু"].map(g));
  check("fruits and grocery grouped", g("আপেল") === "ফলমূল" && g("জিরা") === "মুদি বাজার" && g("মুগ ডাল") === "মুদি বাজার" && g("খই") === "মুদি বাজার" && g("নাড়ু") === "মিষ্টি ও প্রসাদ" && g("মিষ্টি") === "মিষ্টি ও প্রসাদ");
  check("ready-list names present", ["প্রতিমার খড়", "সুতলি", "পেরেক", "সরস্বতী প্রতিমা", "খাগের কলম", "কুল (বরই)", "মুড়কি"].every((x) => n(x) === 1), ["সুতলি", "পেরেক", "মুড়কি"].map(n));
  check("big unified list", items.length > 1900, items.length);
  const again = await call("GET", "/api/v1/funds/catalog", null, boss);
  check("runs once", again.data.payload.items.length === items.length);
  const add = await call("POST", "/api/v1/funds/catalog", { group: "বৈষ্ণব", name: "হরির লুটের বাতাসা" }, boss);
  check("alias name cannot be added again", add.s === 409, add.data);
  const afterIds = new Set(items.map((i) => String(i._id)));
  console.log("kept", [...beforeIds].filter((x) => afterIds.has(x)).length, "of", beforeIds.size, "old docs; removed", [...beforeIds].filter((x) => !afterIds.has(x)).length);
  check("no group named সবজি বাজার / মুদি দোকান left", !items.some((i) => i.group === "সবজি বাজার" || i.group === "মুদি দোকান"));
  console.log(fails ? `${fails} FAILED` : "ALL PASS");
  server.close(); await rs.stop(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
