// Google Sheet-এ লেখা: নকল Google সার্ভার আর in-memory ডাটাবেজে চলে (আসল শিট বা ডাটাবেজ ছোঁয় না)।
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const ROOT = path.join(__dirname, "..");

// ---- নকল Google ----
const sheet = new Map(); // title -> rows[][]
let ids = 1;
const tabIds = new Map();
const gridOf = new Map(); // title -> { rows, cols }: আসল Google-এর মতো সীমার বাইরে লিখলে/মুছলে 400
let fullWrites = 0;
const colNum = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
let failing = false;
let calls = 0;
const parseRange = (r) => {
  const m = decodeURIComponent(r).match(/^'(.+)'!([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/);
  return m ? { title: m[1], row: Number(m[3] || 1), col: colNum(m[2]), endCol: m[4] ? colNum(m[4]) : null, endRow: m[5] ? Number(m[5]) : null } : null;
};
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    calls++;
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.url === "/token") return send(200, { access_token: "tok", expires_in: 3600 });
    if (failing) return send(500, { error: { message: "backend down" } });
    const u = new URL(req.url, "http://x");
    const p = decodeURIComponent(u.pathname);
    const j = body ? JSON.parse(body) : {};
    if (req.method === "GET" && /^\/S$/.test(p)) return send(200, { sheets: [...tabIds].map(([title, sheetId]) => ({ properties: { title, sheetId, gridProperties: { rowCount: gridOf.get(title).rows, columnCount: gridOf.get(title).cols } } })) });
    if (p === "/S:batchUpdate") {
      const replies = (j.requests || []).map((r) => {
        const gp = r.updateSheetProperties?.properties?.gridProperties;
        if (gp?.rowCount) { const t = [...tabIds].find(([, id]) => id === r.updateSheetProperties.properties.sheetId)[0]; gridOf.set(t, { rows: gp.rowCount, cols: gp.columnCount }); }
        if (!r.addSheet) return {};
        const t = r.addSheet.properties.title; const id = ids++; tabIds.set(t, id); sheet.set(t, []); gridOf.set(t, { rows: 1000, cols: 26 });
        return { addSheet: { properties: { title: t, sheetId: id, gridProperties: { rowCount: 1000, columnCount: 26 } } } };
      });
      return send(200, { replies });
    }
    if (p === "/S/values:batchGet" && req.method === "GET") {
      // আসল Google-এর মতো: পুরো ট্যাব ('নাম') বা এক ঘর ('নাম'!A2)
      const valueRanges = u.searchParams.getAll("ranges").map((r) => {
        const m = r.match(/^'(.+)'(?:!([A-Z]+)(\d+))?$/);
        if (!m || !sheet.has(m[1])) return { range: r };
        const rows = sheet.get(m[1]);
        if (!m[2]) return { range: r, values: rows };
        const v = rows[Number(m[3]) - 1]?.[colNum(m[2]) - 1];
        return { range: r, values: v === undefined ? undefined : [[v]] };
      });
      return send(200, { valueRanges });
    }
    if (p === "/S/values:batchUpdate") {
      for (const d of j.data) { const { title } = parseRange(d.range); const g = gridOf.get(title); if (d.values.length > g.rows || Math.max(...d.values.map((r) => r.length)) > g.cols) return send(400, { error: { message: `Range ('${title}') exceeds grid limits` } }); }
      if (j.data.length > 6) fullWrites++;
      for (const d of j.data) { const { title } = parseRange(d.range); sheet.set(title, d.values.map((r) => [...r])); }
      return send(200, {});
    }
    if (p === "/S/values:batchClear") {
      for (const r of j.ranges) { const x = parseRange(r); const g = gridOf.get(x.title); if ((x.endCol || x.col) > g.cols || (x.endRow || x.row) > g.rows) return send(400, { error: { message: `Invalid range: Range (${decodeURIComponent(r)}) exceeds grid limits. Max rows: ${g.rows}, max columns: ${g.cols}` } }); }
      for (const r of j.ranges) { const x = parseRange(r); if (x.col === 1) sheet.set(x.title, (sheet.get(x.title) || []).slice(0, x.row - 1)); }
      return send(200, {});
    }
    let m = p.match(/^\/S\/values\/(.+):append$/);
    if (m) { const { title } = parseRange(m[1]); sheet.set(title, [...(sheet.get(title) || []), ...j.values]); return send(200, {}); }
    m = p.match(/^\/S\/values\/(.+)$/);
    if (m && req.method === "GET") { const { title } = parseRange(m[1]); const rows = sheet.get(title) || []; return send(200, rows.length ? { values: rows.slice(0, 1) } : {}); }
    if (m && req.method === "PUT") { const { title } = parseRange(m[1]); const rows = sheet.get(title) || []; rows[0] = j.values[0]; sheet.set(title, rows); return send(200, {}); }
    send(404, { error: { message: `no route ${req.method} ${p}` } });
  });
});

(async () => {
  await new Promise((r) => fake.listen(0, r));
  const g = `http://127.0.0.1:${fake.address().port}`;
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  Object.assign(process.env, {
    MONGODB_ATLAS_URL: rs.getUri(), AUTH_ACCESS_KEY_TOKEN: "k".repeat(48), NODE_ENV: "test", CRON_SECRET: "cron123",
    SHEETS_API_BASE: g, GOOGLE_TOKEN_URL: `${g}/token`, GOOGLE_SHEET_ID: "S", SHEETS_DELAY_MS: "150",
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ type: "service_account", project_id: "p", client_email: "backup@p.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
  });
  const admin = require(path.join(ROOT, "src/lib/firebaseAdmin"));
  Object.defineProperty(admin, "auth", { configurable: true, value: () => ({ verifyIdToken: async (t) => ({ email: t, uid: t, name: t.split("@")[0] }) }) });
  const { mongodbUrl } = require(path.join(ROOT, "src/secret"));
  if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(mongodbUrl)) { console.error("ABORT: not in-memory"); process.exit(1); }
  const db = require(path.join(ROOT, "src/Dbconfig/DatabaseConfig"));
  await db.mongodbConnection();
  const app = require(path.join(ROOT, "src/app"));
  const mirror = require(path.join(ROOT, "src/modules/backup/mirror"));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, token) => {
    const r = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; } return { s: r.status, data };
  };
  let fails = 0; const check = (name, cond, extra) => { console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(extra)); if (!cond) fails++; };
  const settle = async () => { for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 150)); const s = await mirror.info(); if (!s.waiting && !s.journalWaiting) return s; } return mirror.info(); };
  const tab = (name) => [...sheet.keys()].find((t) => t.endsWith(`(${name})`));
  const rowsOf = (name) => sheet.get(tab(name)) || [];
  const journal = () => sheet.get("পরিবর্তনের খাতা") || [];

  const boss = (await call("POST", "/api/auth/create", {}, "boss@rbc.com")).data;
  await db.authUser.updateOne({ email: "boss@rbc.com" }, { $set: { role: "admin" } });
  // পুরনো তথ্য (mirror চালুর আগের) — পুরো ব্যাকআপে আসবে
  await db.earnsCollection.insertOne({ title: "পুরনো আয়", amount: 500, password: "x" });
  let st = await settle();
  check("first change triggers a full backup", Boolean(st.fullAt) && rowsOf("earns").length === 2 && rowsOf("auth").length >= 2, { st, tabs: [...sheet.keys()] });
  check("secrets never written", !JSON.stringify([...sheet.values()]).includes('"password"') && !rowsOf("earns")[0].includes("password"), rowsOf("earns")[0]);
  check("index tab lists collections", (sheet.get("সূচি") || []).some((r) => r[1] === "earns"), sheet.get("সূচি"));

  let r = await call("POST", "/api/v1/funds", { title: "দুর্গাপূজা ২০২৭" }, boss); const F = `/api/v1/funds/${r.data.payload._id}`;
  await call("POST", `${F}/items`, { items: [{ name: "প্রতিমা", budget: 1000 }, { name: "ঢাক" }] }, boss);
  await call("POST", `${F}/entries`, { kind: "income", amount: 700, source: "guest", party: "অতিথি" }, boss);
  st = await settle();
  check("new fund appears in its tab", rowsOf("fundEvents").some((row) => row.includes("দুর্গাপূজা ২০২৭")), rowsOf("fundEvents"));
  check("items and entries appear", rowsOf("fundItems").length === 3 && rowsOf("fundEntries").length === 2, { i: rowsOf("fundItems").length, e: rowsOf("fundEntries").length });
  const j = journal();
  check("journal has header", j[0]?.[0] === "সময় (ঢাকা)", j[0]);
  check("journal records who and what", j.some((x) => x[1] === "boss" && x[3].includes("fundItems") && x[4] === "যোগ" && x[5] === 2), j);
  check("tv sessions and audit noise skipped", !j.some((x) => /presentSessions|auditLogs/.test(x[3])), j.map((x) => x[3]));

  // Google বন্ধ থাকলে কিছু হারায় না; চালু হলে পাঠানো হয়
  failing = true;
  await call("PATCH", F, { place: "কাদিরদী" }, boss);
  await new Promise((r2) => setTimeout(r2, 700));
  st = await mirror.info();
  check("failure kept for retry", st.error && st.waiting >= 1 && st.journalWaiting >= 1, st);
  failing = false;
  await call("POST", `${F}/items`, { name: "ধূপ" }, boss);
  st = await settle();
  check("recovers after Google is back", !st.error && rowsOf("fundEvents").some((row) => row.includes("কাদিরদী")) && journal().some((x) => x[4] === "বদল" && x[3].includes("fundEvents")), { st, ev: rowsOf("fundEvents") });

  // মুছলে শিট থেকেও সরে
  await db.earnsCollection.deleteMany({});
  st = await settle();
  check("deletes are mirrored", rowsOf("earns").length <= 1 && journal().some((x) => x[4] === "মুছে ফেলা"), rowsOf("earns"));

  // অ্যাডমিন: অবস্থা দেখা ও এখনই পুরো ব্যাকআপ
  r = await call("GET", "/api/v1/backup/status", null, boss); check("status for admin", r.data.payload?.enabled && r.data.payload.serviceEmail === "backup@p.iam.gserviceaccount.com", r.data);
  const user = (await call("POST", "/api/auth/create", {}, "u@rbc.com")).data;
  r = await call("GET", "/api/v1/backup/status", null, user); check("status hidden from others", r.s === 403, r.s);
  r = await call("POST", "/api/v1/backup/sheets", null, boss); check("manual full backup", r.s === 200 && r.data.payload.tabs.length >= 5, r.data);
  r = await call("GET", "/api/v1/backup/sheets?key=cron123"); check("cron full backup", r.s === 200, r.s);
  // প্রথমবারের পর আর পুরো ব্যাকআপ নয়: শুধু বদলানো ট্যাব হালনাগাদ (একই ট্যাবে)
  const fullsBefore = fullWrites;
  // অনেক কলামের কালেকশন (২৬-এর বেশি) — আগে "exceeds grid limits" ত্রুটি দিত
  await db.earnsCollection.insertOne(Object.fromEntries(Array.from({ length: 35 }, (_, i) => [`field${i}`, i])));
  st = await settle();
  check("wide collection fits (grid grows)", !st.error && rowsOf("earns")[0]?.length >= 35, { err: st.error, cols: rowsOf("earns")[0]?.length });
  await db.earnsCollection.deleteMany({});
  st = await settle();
  check("narrowing back clears extra columns without error", !st.error && rowsOf("earns").length <= 1, st.error);
  check("no repeated full backups on normal writes", fullWrites === fullsBefore, { fullWrites, fullsBefore });
  const before = calls;
  for (let i = 0; i < 6; i++) await call("POST", `${F}/items`, { name: `জিনিস ${i}` }, boss);
  await settle();
  check("burst of writes batched", calls - before < 40, calls - before);

  // ---- ডাটাবেজ বন্ধ: Google Sheet থেকে শুধু দেখা, লেখা বন্ধ, অঙ্ক হুবহু এক ----
  r = await call("POST", `${F}/pronami`, { names: [{ name: "সুনীল দাস", amount: 500 }, { name: "রতন দাস", amount: 300 }] }, boss);
  const camp = r.data.payload._id;
  r = await call("GET", F, null, boss); const sunil = r.data.payload.pledges.find((p) => p.name === "সুনীল দাস")._id;
  await call("POST", `${F}/pledges/${sunil}/pay`, { amount: 200, holder: "বাদল" }, boss);
  await call("POST", `${F}/entries`, { kind: "expense", amount: 150, category: "ধূপ", holder: "বাদল" }, boss);
  await call("POST", `${F}/entries`, { kind: "credit", amount: 900, party: "মা স্টোর", category: "ফুল", via: "রাজু" }, boss);
  await call("POST", `${F}/entries`, { kind: "settle", amount: 400, party: "মা স্টোর", holder: "বাদল" }, boss);
  await call("POST", `${F}/cash-checks`, { holder: "বাদল", counted: 0, note: "পরীক্ষা" }, boss);
  await call("PATCH", "/cada/campaigns/" + camp, { published: true }, boss);
  // "শুধু ক্লাবের সদস্য" তহবিল: ব্যাকআপ থেকে পড়ার সময়ও একই নিয়ম
  const clubFund = (await call("POST", "/api/v1/funds", { title: "ক্লাবের গোপন তহবিল", visibility: "club" }, boss)).data.payload._id;
  const byRole = {};
  for (const role of ["villagers", "rbc"]) {
    byRole[role] = (await call("POST", "/api/auth/create", {}, `${role}@rbc.com`)).data;
    await db.authUser.updateOne({ email: `${role}@rbc.com` }, { $set: { role } });
  }
  st = await settle();
  const live = (await call("GET", F, null, boss)).data.payload;
  const liveList = (await call("GET", "/api/v1/funds", null, boss)).data.payload;
  const liveCadas = (await call("GET", `/cada/details?campaign=${camp}`, null, boss)).data.payload;
  const liveSt = (await call("GET", `${F}/statement?holder=${encodeURIComponent("বাদল")}`, null, boss)).data.payload;
  await rs.stop();
  db.markDown();
  r = await call("GET", F, null, boss);
  const fb = r.data.payload;
  check("db down: fund read from sheet", r.s === 200 && r.data.fromBackup === true && Boolean(r.data.backupAt), { s: r.s, m: r.data.message });
  check("db down: same totals", JSON.stringify(fb?.totals) === JSON.stringify(live.totals), { fb: fb?.totals, live: live.totals });
  check("db down: same holders", JSON.stringify(fb?.holders) === JSON.stringify(live.holders), { fb: fb?.holders, live: live.holders });
  check("db down: same pledges paid/due", JSON.stringify(fb?.pledges.map((p) => [p.name, p.amount, p.paid, p.due])) === JSON.stringify(live.pledges.map((p) => [p.name, p.amount, p.paid, p.due])), fb?.pledges);
  check("db down: same shop dues, payables, categories", JSON.stringify([fb?.shops, fb?.payables, fb?.byCategory]) === JSON.stringify([live.shops, live.payables, live.byCategory]) && live.shops[0]?.due === 500, { fb: fb?.shops, live: live.shops });
  check("db down: cash checks kept", JSON.stringify(fb?.cashChecks?.map((c) => [c.holder, c.expected, c.counted, c.diff])) === JSON.stringify(live.cashChecks.map((c) => [c.holder, c.expected, c.counted, c.diff])) && live.cashChecks.length === 1, fb?.cashChecks);
  r = await call("GET", `${F}/statement?holder=${encodeURIComponent("বাদল")}`, null, boss);
  check("db down: same statement", r.s === 200 && r.data.fromBackup && JSON.stringify(r.data.payload.rows.map((x) => [x.kind, x.in, x.out, x.balance])) === JSON.stringify(liveSt.rows.map((x) => [x.kind, x.in, x.out, x.balance])) && r.data.payload.summary.balance === liveSt.summary.balance, { fb: r.data.payload?.rows, live: liveSt.rows });
  r = await call("GET", `${F}/statement?holder=${encodeURIComponent("বাদল")}`, null, user); check("db down: statement permission still applies", r.s === 403, r.s);
  r = await call("GET", "/api/v1/funds", null, boss);
  check("db down: fund list same", r.s === 200 && JSON.stringify(r.data.payload.map((e) => [e._id, e.totals])) === JSON.stringify(liveList.map((e) => [e._id, e.totals])), r.data);
  for (const [name, token, ok] of [["guest", undefined, false], ["villager", byRole.villagers, false], ["club member", byRole.rbc, true]]) {
    const one = await call("GET", `/api/v1/funds/${clubFund}`, null, token); const all = await call("GET", "/api/v1/funds", null, token);
    check(`db down: club-only fund ${ok ? "open to" : "closed to"} ${name}`, (one.s === 200) === ok && all.s === 200 && all.data.payload.some((e) => e._id === clubFund) === ok, { one: one.s, all: all.data });
  }
  r = await call("GET", `/cada/details?campaign=${camp}`, null, boss);
  check("db down: pronami list same", r.s === 200 && JSON.stringify(r.data.payload.map((x) => [x.name, x.fixedTk, x.paidTk])) === JSON.stringify(liveCadas.map((x) => [x.name, x.fixedTk, x.paidTk])), r.data);
  r = await call("GET", `/cada/details?campaign=${camp}`, null, user); check("db down: permissions still apply", r.s === 403, r.s);
  r = await call("POST", `${F}/entries`, { kind: "income", amount: 1 }, boss); check("db down: writes refused clearly (no double/lost money)", r.s === 503 && /লেখা যাবে না/.test(r.data.message), r.data);

  server.close(); fake.close(); await db.client.close().catch(() => {});
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASS"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
