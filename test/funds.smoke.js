// ইভেন্ট তহবিলের পরীক্ষা: শুধু in-memory ডাটাবেজে চলে (production ডাটাবেজ ছোঁয় না)।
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
  Object.defineProperty(admin, "auth", { configurable: true, value: () => ({ verifyIdToken: async (t) => { if (!t.includes("@")) throw new Error("bad"); return { email: t, uid: t, name: t.split("@")[0] }; } }) });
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
  const login = async (email) => (await call("POST", "/api/auth/create", {}, email)).data;

  const boss = await login("boss@rbc.com");
  await db.authUser.updateOne({ email: "boss@rbc.com" }, { $set: { role: "admin" } });
  const mgr = await login("mgr@rbc.com");
  const asst = await login("asst@rbc.com");
  const stranger = await login("x@rbc.com");

  let r = await call("POST", "/api/v1/funds", { title: "দুর্গাপূজা" }, mgr); check("only site admin creates events", r.s === 403, r);
  r = await call("POST", "/api/v1/funds", { title: "দুর্গাপূজা ২০২৬", openingBalance: 1000, managers: ["mgr@rbc.com"], assistants: [{ email: "asst@rbc.com", name: "সহকারী" }], committee: [{ name: "রহিম", post: "সভাপতি" }] }, boss);
  check("admin creates event", r.s === 201, r); const id = r.data.payload._id; const F = `/api/v1/funds/${id}`;

  r = await call("GET", F); check("public sees event without login", r.s === 200 && r.data.payload.totals.cash === 1000, r);
  check("public cannot see emails", !JSON.stringify(r.data.payload.event).includes("@"), r.data.payload.event);

  // ফর্দ ও ধার্য চাঁদা
  r = await call("POST", `${F}/items`, { items: [{ name: "প্রতিমা", budget: 20000 }, { name: "ঢাক", qty: 4, unit: "দিন", unitPrice: 1500 }] }, asst);
  check("assistant adds list items", r.s === 201 && r.data.payload[1].budget === 6000, r);
  const [protima, dhak] = r.data.payload.map((x) => x._id);
  r = await call("POST", `${F}/pledges`, { pledges: [{ name: "করিম", amount: 500 }, { name: "যদু", amount: 300 }] }, asst);
  const karim = r.data.payload[0]._id; check("pledges added", r.s === 201, r);
  r = await call("POST", `${F}/items`, { name: "x" }, stranger); check("non-member blocked", r.s === 403, r);
  r = await call("POST", `${F}/items`, { name: "x" }); check("anonymous blocked", r.s === 401, r);

  // সহকারীর এন্ট্রি অপেক্ষমাণ
  r = await call("POST", `${F}/entries`, { kind: "income", amount: 400, pledgeId: karim }, asst);
  check("assistant entry pending", r.s === 201 && r.data.payload.status === "pending" && r.data.payload.party === "করিম", r); const inc = r.data.payload._id;
  r = await call("POST", `${F}/entries`, { kind: "income", amount: 5000, source: "guest", party: "অতিথি" }, asst); const guest = r.data.payload._id;
  r = await call("GET", F); check("pending not counted", r.data.payload.totals.income === 0, r.data.payload.totals);
  r = await call("GET", `${F}/entries`); check("public sees no pending", r.data.payload.total === 0, r);
  r = await call("POST", `${F}/review`, { ids: [inc, guest] }, asst); check("assistant cannot approve", r.s === 403, r);
  r = await call("POST", `${F}/review`, { ids: [inc, guest], action: "approve" }, mgr); check("manager bulk approves", r.data.payload?.changed === 2, r);
  r = await call("PATCH", `${F}/entries/${inc}`, { amount: 1 }, asst); check("assistant cannot edit approved", r.s === 403, r);

  // অগ্রিম, অগ্রিম থেকে খরচ, ফেরত; একই খাতে বারবার ও বাজেটের বেশি খরচ
  r = await call("POST", `${F}/entries`, { kind: "advance", amount: 3000, party: "শ্যাম", itemId: dhak }, mgr);
  check("manager entry auto-approved", r.data.payload.status === "approved", r); const adv = r.data.payload._id;
  await call("POST", `${F}/entries`, { kind: "expense", amount: 2500, itemId: dhak, advanceId: adv }, mgr);
  await call("POST", `${F}/entries`, { kind: "refund", amount: 500, advanceId: adv }, mgr);
  await call("POST", `${F}/entries`, { kind: "expense", amount: 4000, itemId: dhak }, mgr);
  await call("POST", `${F}/entries`, { kind: "expense", amount: 21000, itemId: protima }, mgr);
  r = await call("POST", `${F}/entries`, { kind: "refund", amount: 10 }, mgr); check("refund needs advance", r.s === 400, r);

  r = await call("GET", F); const o = r.data.payload; const t = o.totals;
  check("income", t.income === 5400, t);
  check("expense", t.expense === 27500, t);
  // 1000 + 5400 + 500 - (3000 + 4000 + 21000)
  check("cash in hand", t.cash === -21100, t);
  check("advance settled", t.advanceOpen === 0 && o.advances[0].left === 0, o.advances);
  const dk = o.items.find((i) => i.name === "ঢাক"); const pr = o.items.find((i) => i.name === "প্রতিমা");
  check("repeat payments on one item", dk.spent === 6500 && dk.payments === 2 && dk.over === true, dk);
  check("over budget flagged", pr.over === true && pr.left === -1000, pr);
  const k = o.pledges.find((p) => p.name === "করিম"); check("pledge due", k.paid === 400 && k.due === 100 && t.pledgeDue === 400, { k, t });

  r = await call("POST", `${F}/review`, { ids: [inc], action: "reject" }, mgr); check("reject needs reason", r.s === 400, r);
  r = await call("POST", `${F}/review`, { ids: [inc], action: "reject", reason: "ভুল" }, mgr); check("reject", r.data.payload.changed === 1, r);
  r = await call("PATCH", `${F}/entries/${guest}`, { amount: 5500, note: "ঠিক করা হলো" }, mgr); check("manager edits approved", r.s === 200, r);
  r = await call("GET", `${F}/entries?kind=income&status=approved`);
  { const g = r.data.payload.items.find((x) => x._id === guest); const h = g.history.find((x) => x.action === "update");
    check("history keeps before/after", h && h.changes.some((c) => c.field === "amount" && c.from === 5000 && c.to === 5500), g.history);
    check("public history has no emails", !JSON.stringify(g).includes("@"), g); }
  r = await call("DELETE", `${F}/entries/${guest}`, null, boss); check("entries can never be deleted", r.s === 404, r);
  r = await call("GET", F); check("rejected removed from totals", r.data.payload.totals.income === 5500, r.data.payload.totals);

  // টাকা কার হাতে, হস্তান্তর, আর একই জিনিস কয়েকবারে কেনা
  r = await call("POST", `${F}/items`, { name: "কাঁচা মরিচ" }, mgr); const morich = r.data.payload[0]._id;
  await call("POST", `${F}/entries`, { kind: "income", amount: 10000, source: "guest", holder: "বাদল", date: "2026-10-09" }, mgr);
  await call("POST", `${F}/entries`, { kind: "handover", amount: 3000, holder: "বাদল", toHolder: "সুব্রত", date: "2026-10-09" }, mgr);
  await call("POST", `${F}/entries`, { kind: "expense", amount: 100, itemId: morich, qtyNum: 1, qtyUnit: "কেজি", holder: "সুব্রত", date: "2026-10-10" }, mgr);
  await call("POST", `${F}/entries`, { kind: "expense", amount: 89, itemId: morich, qtyNum: 500, qtyUnit: "গ্রাম", holder: "সুব্রত", date: "2026-10-12" }, mgr);
  r = await call("POST", `${F}/entries`, { kind: "handover", amount: 5, holder: "বাদল" }, mgr); check("handover needs both names", r.s === 400, r);
  r = await call("GET", F); { const o2 = r.data.payload; const m = o2.items.find((i) => i.name === "কাঁচা মরিচ");
    check("quantities add up across units", m.spent === 189 && m.bought.mass === 1500 && m.payments === 2, m);
    const h = Object.fromEntries(o2.holders.map((x) => [x.name, x.balance]));
    check("money in each hand", h["বাদল"] === 7000 && h["সুব্রত"] === 2811, o2.holders);
    check("handover does not change fund total", o2.totals.income === 15500, o2.totals); }
  r = await call("GET", `${F}/entries?holder=${encodeURIComponent("সুব্রত")}`); check("filter by holder", r.data.payload.total === 3, r.data.payload.total);

  // কে খরচ করলেন: সহকারীর ক্ষেত্রে নিজের নাম নিজে থেকে বসে, অন্যের নাম লেখা যায় না; ম্যানেজার লিখতে পারেন
  r = await call("POST", `${F}/entries`, { kind: "expense", amount: 50, category: "কাঁচা মরিচ", holder: "অন্য কেউ" }, asst);
  check("assistant holder is always self", r.data.payload.holder === "asst", r.data.payload);
  check("category name links to list item", String(r.data.payload.itemId) === String(morich), r.data.payload);
  const asstExp = r.data.payload._id;
  r = await call("PATCH", `${F}/entries/${asstExp}`, { holder: "বাদল" }, asst); check("assistant cannot change holder", r.data.payload.holder === "asst", r.data.payload);
  r = await call("POST", `${F}/entries`, { kind: "expense", amount: 20, category: "চা" }, mgr); check("holder defaults to manager", r.data.payload.holder === "mgr", r.data.payload);

  // প্রণামীর তালিকার সাথে যুক্ত: ধার্য ও জমা সেখান থেকেই আসে
  const camp = (await db.pronamiCampaigns.insertOne({ name: "দুর্গা পূজা", year: 2026, status: "active", published: true, current: true })).insertedId;
  const ram = (await db.Cada.insertOne({ campaignId: camp, name: "রাম", fixedTk: 1000, paidTk: 600 })).insertedId;
  await db.cadaPayments.insertOne({ cadaId: ram, name: "রাম", amount: 600, date: "2026-10-05", createdBy: { email: "mgr@rbc.com", name: "মানিক" }, createdAt: new Date() });
  r = await call("GET", F); const before = r.data.payload.totals.income;
  r = await call("GET", "/api/v1/funds/campaigns", null, mgr); check("campaign options", r.data.payload.length === 1, r);
  r = await call("PATCH", F, { campaignId: String(camp) }, mgr); check("link pronami list", r.s === 200, r);
  r = await call("GET", F); { const o3 = r.data.payload;
    const p = o3.pledges.find((x) => x.name === "রাম");
    check("pronami pledges appear", p && p.linked && p.amount === 1000 && p.paid === 600 && p.due === 400, o3.pledges);
    check("pronami payments counted as income", o3.totals.income === before + 600 && o3.bySource.some((s) => s.key === "chada"), o3.totals);
    check("pronami money in collector's hand", o3.holders.some((h) => h.name === "মানিক" && h.received === 600), o3.holders);
    check("linked campaign shown", o3.event.campaign?.title === "দুর্গা পূজা ২০২৬", o3.event); }
  r = await call("GET", `${F}/entries?kind=income`); check("pronami payments listed", r.data.payload.items.some((x) => x.linked && x.party === "রাম"), r.data.payload.total);
  r = await call("POST", `${F}/entries`, { kind: "income", amount: 100, pledgeId: String(ram) }, mgr); check("pronami chada must be entered in pronami list", r.s === 400, r);
  r = await call("PATCH", F, { campaignId: null }, mgr); r = await call("GET", F); check("unlink pronami list", r.data.payload.totals.income === before, r.data.payload.totals);

  r = await call("PATCH", F, { visibility: "team" }, asst); check("assistant cannot change event", r.s === 403, r);
  r = await call("PATCH", F, { visibility: "team" }, mgr); check("manager can change event", r.s === 200, r);
  r = await call("GET", F); check("team-only hidden from public", r.s === 401, r);
  r = await call("GET", F, null, stranger); check("team-only hidden from others", r.s === 403, r);
  r = await call("GET", "/api/v1/funds", null, asst); check("list shows my event", r.data.payload.length === 1 && r.data.payload[0].me.assistant, r);
  r = await call("DELETE", F, null, boss); check("events can never be deleted", r.s === 404, r);
  r = await call("GET", F, null, mgr); check("event history recorded", r.data.payload.event.history.length === 4 && r.data.payload.event.history[3].changes[0].field === "visibility", r.data.payload.event.history);

  server.close(); await db.client.close(); await rs.stop();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASS"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
