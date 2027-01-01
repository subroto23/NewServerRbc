// সার্ভারের ঠিকানা বদলের পরীক্ষা: in-memory ডাটাবেজ, বাইরের কোনো সার্ভারে যায় না।
const path = require("path");
const http = require("http");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const ROOT = path.join(__dirname, "..");
(async () => {
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  Object.assign(process.env, { MONGODB_ATLAS_URL: rs.getUri(), AUTH_ACCESS_KEY_TOKEN: "k".repeat(48), NODE_ENV: "test", CRON_SECRET: "cron123" });
  const admin = require(path.join(ROOT, "src/lib/firebaseAdmin"));
  Object.defineProperty(admin, "auth", { configurable: true, value: () => ({ verifyIdToken: async (email) => ({ email, uid: email, email_verified: true, name: email }) }) });
  const { mongodbUrl } = require(path.join(ROOT, "src/secret"));
  if (mongodbUrl !== rs.getUri()) { console.error("ABORT: test is not using the in-memory database"); await rs.stop(); process.exit(1); }
  const db = require(path.join(ROOT, "src/Dbconfig/DatabaseConfig"));
  await db.mongodbConnection();
  const app = require(path.join(ROOT, "src/app"));
  const { cleanAddress } = require(path.join(ROOT, "src/modules/serverAddress/address"));
  const listen = (h) => new Promise((ok) => { const s = http.createServer(h).listen(0, "127.0.0.1", () => ok([s, `http://127.0.0.1:${s.address().port}`])); });
  // একই ডাটাবেজ ও কী নিয়ে দুটি ঠিকানা, আর দুটি প্রতারক
  const [a, oldUrl] = await listen(app);
  const [b, newUrl] = await listen(app);
  const [c, liar] = await listen((q, s) => s.end(JSON.stringify({ proof: "0".repeat(64) })));
  const [d, relay] = await listen(async (q, s) => s.end(await (await fetch(newUrl + q.url)).text())); // আসল সার্ভারের সই এনে দেয়
  const call = async (method, url, body, token) => {
    const r = await fetch(url, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { s: r.status, data };
  };
  let fails = 0;
  const check = (name, cond, extra) => { console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(extra)); if (!cond) fails++; };
  const login = async (email, set) => {
    const r = await call("POST", `${oldUrl}/api/auth/create`, {}, email);
    if (set) await db.authUser.updateOne({ email }, { $set: set });
    return r.data;
  };
  const boss = await login("boss@rbc.com", { role: "admin" });
  const mod = await login("mod@rbc.com", { role: "moderator" });
  const save = (address, t = boss) => call("PUT", `${oldUrl}/api/v1/server/address`, { address }, t);
  const next = async (base = oldUrl) => (await call("GET", `${base}/api/v1/server`)).data?.next;
  let r;

  check("nothing set: apps stay", (await next()) === null, await next());
  r = await save(newUrl, null); check("guest cannot change it", r.s === 401, r);
  r = await save(newUrl, mod); check("moderator cannot change it", r.s === 403, r);
  r = await call("GET", `${oldUrl}/api/v1/server/address`, null, mod); check("moderator cannot read the setting", r.s === 403, r);
  r = await save(liar); check("a stranger's server is refused", r.s === 400, r);
  r = await save(relay); check("a server relaying our proof is refused", r.s === 400, r);
  check("refused addresses are not saved", (await db.appSettings.countDocuments({})) === 0, {});
  r = await save(`${newUrl}/`); check("our own server is accepted", r.s === 200 && r.data.address === newUrl && r.data.verified, r);
  check("old address sends apps to the new one", (await next()) === newUrl, await next());
  check("new address keeps them", (await next(newUrl)) === null, await next(newUrl));
  r = await call("GET", `${oldUrl}/api/v1/server/address`, null, boss); check("super admin sees it", r.data.address === newUrl && r.data.updatedBy === "boss@rbc.com", r);
  await new Promise((ok) => setTimeout(ok, 300));
  check("change is in the activity log", (await db.auditLogs.findOne({ area: "সার্ভারের ঠিকানা", ok: true })) !== null, await db.auditLogs.find({}).toArray());
  await db.appSettings.updateOne({}, { $set: { address: relay } });
  check("an address typed into the database is checked too", (await next()) === null, await next());
  r = await save(""); check("cleared", r.s === 200 && (await next()) === null, r);
  r = await call("GET", `${oldUrl}/api/v1/server/proof?nonce=x`); check("malformed proof request refused", r.s === 400, r);

  const bad = ["http://api.rbcweb.site", "https://1.2.3.4", "https://[::1]", "https://localhost", "https://db.internal", "https://a@b.com", "https://api.rbcweb.site:8443", "https://api.rbcweb.site/x", "javascript:alert(1)", "api.rbcweb.site", ""];
  check("unsafe addresses refused", bad.every((x) => cleanAddress(x) === null), bad.filter((x) => cleanAddress(x)));
  check("normal address tidied", cleanAddress(" https://API.rbcweb.site/ ") === "https://api.rbcweb.site", {});

  console.log(fails ? `${fails} FAILED` : "ALL PASSED");
  [a, b, c, d].forEach((s) => s.close()); await db.client.close(); await rs.stop(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
