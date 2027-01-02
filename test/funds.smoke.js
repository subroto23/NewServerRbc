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
  // প্রতি ৫০টি অনুরোধে আলাদা ঠিকানা, যাতে অনুরোধের সীমায় আটকে পরীক্ষা মিনিটের পর মিনিট অপেক্ষা না করে
  let sent = 0;
  const call = async (method, url, body, token) => {
    let r = await fetch(base + url, { method, headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${1 + Math.floor(sent++ / 50)}`, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    // প্রতি মিনিটে লেখার সীমা (৬০টি) পেরোলে সীমা খোলা পর্যন্ত অপেক্ষা করে আবার পাঠানো
    if (r.status === 429) {
      const wait = Number(/reset=(\d+)/.exec(r.headers.get("ratelimit") || "")?.[1] || 60);
      await new Promise((ok) => setTimeout(ok, (wait + 1) * 1000));
      return call(method, url, body, token);
    }
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; } return { s: r.status, data };
  };
  let fails = 0; const check = (name, cond, extra) => { console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(extra)); if (!cond) fails++; };
  const login = async (email) => (await call("POST", "/api/auth/create", {}, email)).data;

  const boss = await login("boss@rbc.com");
  await db.authUser.updateOne({ email: "boss@rbc.com" }, { $set: { role: "admin" } });
  const mgr = await login("mgr@rbc.com");
  const asst = await login("asst@rbc.com");
  const stranger = await login("x@rbc.com");
  // রোল অনুযায়ী একজন করে (টিমের কেউ নন): "কারা দেখবেন" স্তর যাচাইয়ের জন্য
  const byRole = { user: stranger };
  for (const role of ["villagers", "rbc", "moderator"]) {
    byRole[role] = await login(`${role}@rbc.com`);
    await db.authUser.updateOne({ email: `${role}@rbc.com` }, { $set: { role } });
  }
  const viewer = byRole.villagers;

  let r = await call("POST", "/api/v1/funds", { title: "দুর্গাপূজা" }, mgr); check("only site admin creates events", r.s === 403, r);
  r = await call("POST", "/api/v1/funds", { title: "দুর্গাপূজা ২০২৬", openingBalance: 1000, managers: ["mgr@rbc.com"], assistants: [{ email: "asst@rbc.com", name: "সহকারী" }], committee: [{ name: "রহিম", post: "সভাপতি" }] }, boss);
  check("admin creates event", r.s === 201, r); const id = r.data.payload._id; const F = `/api/v1/funds/${id}`;

  r = await call("GET", F); check("guest cannot read accounts of a public fund", r.s === 401, r);
  r = await call("GET", F, null, viewer); check("villager sees public fund", r.s === 200 && r.data.payload.totals.cash === 1000, r);
  check("outsider cannot see emails", !JSON.stringify(r.data.payload.event).includes("@"), r.data.payload.event);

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
  r = await call("GET", F, null, viewer); check("pending not counted", r.data.payload.totals.income === 0, r.data.payload.totals);
  r = await call("GET", `${F}/entries`, null, viewer); check("outsider sees no pending", r.data.payload.total === 0, r);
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

  r = await call("GET", F, null, viewer); const o = r.data.payload; const t = o.totals;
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
  r = await call("GET", `${F}/entries?kind=income&status=approved`, null, viewer);
  { const g = r.data.payload.items.find((x) => x._id === guest); const h = g.history.find((x) => x.action === "update");
    check("history keeps before/after", h && h.changes.some((c) => c.field === "amount" && c.from === 5000 && c.to === 5500), g.history);
    check("public history has no emails", !JSON.stringify(g).includes("@"), g); }
  r = await call("DELETE", `${F}/entries/${guest}`, null, mgr); check("only super admin deletes entries", r.s === 403, r);
  r = await call("DELETE", `${F}/entries/${guest}`, null, boss); check("super admin deletes entry", r.s === 200, r);
  r = await call("GET", F, null, viewer); check("deleted entry leaves totals", r.data.payload.totals.income === 0, r.data.payload.totals);
  r = await call("GET", `${F}/entries`, null, mgr); check("deleted entry not listed", !r.data.payload.items.some((x) => x._id === guest), r.data);
  r = await call("PATCH", `${F}/entries/${guest}`, { note: "x" }, mgr); check("deleted entry cannot be edited", r.s === 404, r);
  r = await call("GET", `${F}/trash`, null, mgr); check("trash is super admin only", r.s === 403, r);
  r = await call("GET", `${F}/trash`, null, boss); check("trash lists entry", r.data.payload.some((x) => x.kind === "entry" && x._id === guest && x.amount === 5500), r.data);
  r = await call("POST", `${F}/restore`, { kind: "entry", rid: guest }, boss); check("restore entry", r.s === 200, r);
  r = await call("GET", F, null, viewer); check("rejected removed from totals", r.data.payload.totals.income === 5500, r.data.payload.totals);

  // টাকা কার হাতে, হস্তান্তর, আর একই জিনিস কয়েকবারে কেনা
  r = await call("POST", `${F}/items`, { name: "কাঁচা মরিচ" }, mgr); const morich = r.data.payload[0]._id;
  await call("POST", `${F}/entries`, { kind: "income", amount: 10000, source: "guest", holder: "বাদল", date: "2026-10-09" }, mgr);
  await call("POST", `${F}/entries`, { kind: "handover", amount: 3000, holder: "বাদল", toHolder: "সুব্রত", date: "2026-10-09" }, mgr);
  await call("POST", `${F}/entries`, { kind: "expense", amount: 100, itemId: morich, qtyNum: 1, qtyUnit: "কেজি", holder: "সুব্রত", date: "2026-10-10" }, mgr);
  await call("POST", `${F}/entries`, { kind: "expense", amount: 89, itemId: morich, qtyNum: 500, qtyUnit: "গ্রাম", holder: "সুব্রত", date: "2026-10-12" }, mgr);
  r = await call("POST", `${F}/entries`, { kind: "handover", amount: 5, holder: "বাদল" }, mgr); check("handover needs both names", r.s === 400, r);
  r = await call("GET", F, null, viewer); { const o2 = r.data.payload; const m = o2.items.find((i) => i.name === "কাঁচা মরিচ");
    check("quantities add up across units", m.spent === 189 && m.bought.mass === 1500 && m.payments === 2, m);
    const h = Object.fromEntries(o2.holders.map((x) => [x.name, x.balance]));
    check("money in each hand", h["বাদল"] === 7000 && h["সুব্রত"] === 2811, o2.holders);
    check("handover does not change fund total", o2.totals.income === 15500, o2.totals); }
  r = await call("GET", `${F}/entries?holder=${encodeURIComponent("সুব্রত")}`, null, viewer); check("filter by holder", r.data.payload.total === 3, r.data.payload.total);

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
  r = await call("GET", F, null, viewer); const before = r.data.payload.totals.income;
  r = await call("GET", "/api/v1/funds/campaigns", null, mgr); check("campaign options", r.data.payload.length === 1, r);
  const old24 = (await db.pronamiCampaigns.insertOne({ name: "দুর্গা পূজা", year: 2024, status: "active" })).insertedId;
  r = await call("PATCH", F, { campaignId: String(old24) }, mgr); check("old year list cannot be linked from settings", r.s === 409, r.data);
  r = await call("POST", `${F}/pronami`, { campaignId: String(old24) }, mgr); check("old year list cannot be linked from pledges", r.s === 409, r.data);
  r = await call("PATCH", F, { campaignId: String(camp) }, mgr); check("link pronami list", r.s === 200, r);
  r = await call("GET", "/api/v1/funds/campaigns", null, mgr); { const o = r.data.payload.find((x) => x._id === String(camp)); check("options say year and linked fund", o?.year === 2026 && o?.fund?._id === F.split("/").pop(), o); }
  r = await call("PATCH", F, { campaignId: null }, mgr); check("manager cannot unlink", r.s === 403, r.data);
  r = await call("GET", F, null, viewer); { const o3 = r.data.payload;
    const p = o3.pledges.find((x) => x.name === "রাম");
    check("pronami pledges appear", p && p.linked && p.amount === 1000 && p.paid === 600 && p.due === 400, o3.pledges);
    check("pronami payments counted as income", o3.totals.income === before + 600 && o3.bySource.some((s) => s.key === "chada"), o3.totals);
    check("pronami money in collector's hand", o3.holders.some((h) => h.name === "মানিক" && h.received === 600), o3.holders);
    check("linked campaign shown", o3.event.campaign?.title === "দুর্গা পূজা ২০২৬", o3.event); }
  r = await call("GET", `${F}/entries?kind=income`, null, viewer); check("pronami payments listed", r.data.payload.items.some((x) => x.linked && x.party === "রাম"), r.data.payload.total);
  r = await call("POST", `${F}/entries`, { kind: "income", amount: 100, pledgeId: String(ram) }, mgr); check("pronami chada must be entered in pronami list", r.s === 400, r);
  for (const source of ["chada", "pronami"]) {
    r = await call("POST", `${F}/entries`, { kind: "income", amount: 100, source, party: "রাম" }, asst); check(`free-typed ${source} refused when a list is linked`, r.s === 400, r);
  }
  { // তালিকা যুক্ত হওয়ার আগের এন্ট্রি থাকে ও বদলানো যায়; অন্য উৎসকে চাঁদায় বদলানো যায় না
    const fid = new (require("mongodb").ObjectId)(F.split("/").pop()); const col = db.client.db("rbcDatabase").collection("fundEntries");
    const old = (await col.insertOne({ eventId: fid, kind: "income", source: "pronami", amount: 70, party: "পুরনো", date: "2026-10-01", holder: "mgr", status: "approved", createdBy: { email: "mgr@rbc.com", name: "mgr" }, createdAt: new Date(), history: [] })).insertedId;
    r = await call("PATCH", `${F}/entries/${old}`, { amount: 80 }, mgr); check("old free-typed pronami still editable", r.s === 200 && r.data.payload.amount === 80, r);
    { // তালিকার নামে নেওয়া: মোট ও হাতের টাকা একই, নামের জমা বাড়ে, দুবার নেওয়া যায় না
      r = await call("GET", F, null, mgr); const was = r.data.payload; const hand = (o) => o.holders.find((h) => h.name === "mgr")?.balance;
      r = await call("GET", `${F}/unlisted`, null, mgr); check("old entry listed as unlisted", r.data.payload.length === 1 && r.data.payload[0]._id === String(old), r.data);
      r = await call("GET", `${F}/unlisted`, null, asst); check("assistant cannot list unlisted", r.s === 403, r);
      r = await call("POST", `${F}/entries/${old}/to-pronami`, { pledgeId: String(ram) }, asst); check("assistant cannot move to list", r.s === 403, r);
      r = await call("POST", `${F}/entries/${old}/to-pronami`, { pledgeId: String(fid) }, mgr); check("move needs a listed name", r.s === 404, r);
      r = await call("POST", `${F}/entries/${guest}/to-pronami`, { pledgeId: String(ram) }, mgr); check("other income cannot move to list", r.s === 404, r);
      const two = await Promise.all([1, 2].map(() => call("POST", `${F}/entries/${old}/to-pronami`, { pledgeId: String(ram) }, mgr)));
      check("moved exactly once when pressed twice", two.filter((x) => x.s === 201).length === 1, two);
      r = await call("GET", F, null, mgr); const now = r.data.payload;
      check("income and hand unchanged by the move", now.totals.income === was.totals.income && hand(now) === hand(was), [was.totals, now.totals]);
      check("name's paid grew by the amount", now.pledges.find((p) => p.name === "রাম").paid === 680, now.pledges);
      r = await call("GET", `${F}/unlisted`, null, mgr); check("nothing left unlisted", r.data.payload.length === 0, r.data);
      r = await call("POST", `${F}/restore`, { kind: "entry", rid: String(old) }, boss); check("moved entry cannot be restored (double count)", r.s === 409, r);
      await db.cadaPayments.deleteOne({ cadaId: ram, movedFrom: old }); await db.Cada.updateOne({ _id: ram }, { $set: { paidTk: 600 } });
    }
    await col.deleteOne({ _id: old });
    r = await call("PATCH", `${F}/entries/${guest}`, { source: "chada" }, mgr); check("other income cannot become free-typed chada", r.s === 400, r);
  }
  r = await call("PATCH", F, { campaignId: null }, boss); r = await call("GET", F, null, viewer); check("unlink pronami list", r.data.payload.totals.income === before, r.data.payload.totals);


  // ইউজারনেম: লগইনে নিজে থেকে তৈরি, অনন্য, বদলানো যায়, আগে থেকে থাকলে জানায়
  r = await call("GET", "/api/auth/single/user", null, mgr); check("username created on login", r.data.username === "mgr", r.data);
  const dup = await login("mgr@other.org");
  r = await call("GET", "/api/auth/single/user", null, dup); check("username stays unique", r.data.username === "mgr2", r.data);
  r = await call("GET", "/api/auth/username/check?u=MGR", null, dup); check("check says taken", r.data.payload.available === false && /আগে থেকেই আছে/.test(r.data.payload.message), r.data);
  r = await call("GET", "/api/auth/username/check?u=a!", null, dup); check("check says invalid", r.data.payload.valid === false, r.data);
  r = await call("PATCH", "/api/auth/username", { username: "mgr" }, dup); check("cannot take someone's username", r.s === 409, r);
  r = await call("PATCH", "/api/auth/username", { username: "@Shyamal.Das" }, dup); check("set own username", r.s === 200 && r.data.payload.username === "shyamal.das", r);
  r = await call("GET", "/api/auth/username/check?u=shyamal.das", null, dup); check("own username shown as mine", r.data.payload.mine === true && r.data.payload.available, r.data);
  { const n = await db.authUser.countDocuments({ username: { $exists: false } }); check("every account has a username", n === 0, n); }

  // টিমে ইউজারনেম দিয়ে যোগ; ভুল ইউজারনেম জানায়; ইমেইল কাউকে দেখানো হয় না
  r = await call("GET", "/api/v1/funds/people?q=shy", null, mgr); check("manager finds people by username", r.data.payload[0]?.username === "shyamal.das" && !JSON.stringify(r.data).includes("@"), r.data);
  r = await call("GET", "/api/v1/funds/people?q=shy", null, stranger); check("others cannot search people", r.s === 403, r);
  r = await call("PATCH", F, { assistants: ["asst", "@nobody99"] }, mgr); check("unknown username rejected", r.s === 400 && /@nobody99/.test(r.data.message), r.data);
  r = await call("PATCH", F, { assistants: ["asst", "@shyamal.das"] }, mgr); check("team by username", r.s === 200, r.data);
  r = await call("GET", F, null, mgr); { const ev = r.data.payload.event;
    check("team shows usernames", ev.assistants.some((p) => p.username === "shyamal.das") && ev.managers.some((p) => p.username === "mgr"), ev);
    check("team shows no emails", !JSON.stringify({ m: ev.managers, a: ev.assistants }).includes("@rbc.com") && !JSON.stringify(ev.assistants).includes("other.org"), ev); }
  r = await call("POST", `${F}/items`, { name: "চা পাতা" }, dup); check("new assistant can write", r.s === 201, r);
  // অ্যাকাউন্ট ছাড়া পুরনো সদস্য: ইমেইল না দেখিয়ে ref দিয়ে রাখা যায়
  await db.client.db("rbcDatabase").collection("fundEvents").updateOne({ _id: new (require("mongodb").ObjectId)(id) }, { $push: { assistants: { email: "old@gone.com", name: "" } } });
  r = await call("GET", F, null, mgr); { const old = r.data.payload.event.assistants.find((p) => p.noAccount);
    check("legacy member has ref, no email", old && old.ref && !JSON.stringify(old).includes("gone.com"), r.data.payload.event.assistants);
    r = await call("PATCH", F, { assistants: [{ username: "asst" }, { username: "shyamal.das" }, { ref: old.ref }] }, mgr);
    const ev = await db.client.db("rbcDatabase").collection("fundEvents").findOne({ _id: new (require("mongodb").ObjectId)(id) });
    check("legacy member kept via ref", r.s === 200 && ev.assistants.length === 3 && ev.assistants.some((p) => p.email === "old@gone.com"), r.data); }

  // ফর্দ: একই নাম আবার যোগ হয় না; সরানো যায় (খরচ না থাকলে); দলের নাম বদল
  r = await call("POST", `${F}/items`, { name: "প্রতিমা " }, mgr); check("duplicate item refused", r.s === 409 && /আগে থেকেই আছে/.test(r.data.message), r.data);
  r = await call("POST", `${F}/items`, { items: [{ name: "ঢাক" }, { name: "কাঁসর", group: "বাজনা" }, { name: "কাঁসর" }] }, mgr);
  check("bulk skips duplicates", r.s === 201 && r.data.payload.length === 1 && r.data.skipped.length === 2, r.data);
  const kasor = r.data.payload[0]._id;
  r = await call("DELETE", `${F}/items/${dhak}`, null, mgr); check("item with spending cannot be removed", r.s === 409, r.data);
  r = await call("DELETE", `${F}/items/${kasor}`, null, asst); check("assistant cannot remove others' item", r.s === 403, r.data);
  r = await call("PATCH", `${F}/groups`, { from: "বাজনা", to: "ঢাক-বাজনা" }, mgr); check("rename group", r.data.payload?.changed === 1, r.data);
  r = await call("DELETE", `${F}/items/${kasor}`, null, mgr); check("remove unused item", r.s === 200, r.data);
  r = await call("GET", F, null, mgr); check("removed item hidden", !r.data.payload.items.some((i) => i.name === "কাঁসর"), r.data.payload.items.map((i) => i.name));
  r = await call("POST", `${F}/items`, { name: "কাঁসর" }, mgr); check("removed name can be added again", r.s === 201, r.data);

  // তৈরি ফর্দ: প্রথমবার দুর্গাপূজার তালিকা বসে; টিমের যে কেউ যোগ করতে পারেন; ম্যানেজার বদলাতে/সরাতে পারেন
  r = await call("GET", "/api/v1/funds/catalog", null, asst); const cat = r.data.payload;
  check("catalog seeded and learns new names", cat.items.length > 118 && cat.items.some((i) => i.name === "কাঁচা মরিচ") && cat.lists[0] === "দুর্গাপূজা" && cat.can.add && !cat.can.edit, { n: cat.items?.length, can: cat.can });
  r = await call("POST", "/api/v1/funds/catalog", { group: "পূজার সামগ্রী", name: "নতুন ধূপ", unit: "প্যাকেট", price: 50 }, asst); check("member adds to catalog", r.s === 201, r.data);
  const dhup = r.data.payload[0]._id;
  r = await call("POST", "/api/v1/funds/catalog", { group: "বস্ত্র", name: "নতুন ধূপ" }, asst); check("catalog duplicate refused", r.s === 409, r.data);
  r = await call("POST", "/api/v1/funds/catalog", { name: "x" }, stranger); check("outsider cannot add to catalog", r.s === 403, r.data);
  r = await call("PATCH", `/api/v1/funds/catalog/${dhup}`, { price: 60 }, asst); check("assistant cannot edit catalog", r.s === 403, r.data);
  r = await call("PATCH", `/api/v1/funds/catalog/${dhup}`, { price: 60 }, mgr); check("manager edits catalog", r.s === 200 && r.data.payload.price === 60, r.data);
  r = await call("POST", "/api/v1/funds/catalog", { list: "কালীপূজা", group: "প্রতিমা", name: "প্রতিমা" }, mgr); check("new list for another puja", r.s === 201, r.data);
  r = await call("GET", "/api/v1/funds/catalog", null, mgr); check("lists include new puja", r.data.payload.lists.join() === "দুর্গাপূজা,কালীপূজা", r.data.payload.lists);
  r = await call("PATCH", "/api/v1/funds/catalog-group", { list: "কালীপূজা", from: "প্রতিমা", to: "মূর্তি" }, mgr); check("rename catalog group", r.data.payload?.changed === 1, r.data);
  r = await call("DELETE", `/api/v1/funds/catalog/${dhup}`, null, mgr); check("manager removes from catalog", r.s === 200, r.data);
  r = await call("POST", `${F}/items`, { name: "বিশেষ ফুল", group: "পূজার সামগ্রী", budget: 300, saveToCatalog: true }, asst); check("item saved to catalog too", r.s === 201, r.data);
  r = await call("GET", "/api/v1/funds/catalog", null, asst); check("catalog got the item", r.data.payload.items.some((i) => i.name === "বিশেষ ফুল" && i.price === 300 && i.group === "পূজার সামগ্রী"), r.data.payload.items.length);

  r = await call("PATCH", F, { visibility: "team" }, asst); check("assistant cannot change event", r.s === 403, r);
  r = await call("PATCH", F, { visibility: "team" }, mgr); check("manager can change event", r.s === 200, r);
  r = await call("GET", F); check("team-only hidden from public", r.s === 401, r);
  r = await call("GET", F, null, stranger); check("team-only hidden from others", r.s === 403, r);
  r = await call("GET", "/api/v1/funds", null, asst); check("list shows my event", r.data.payload.length === 1 && r.data.payload[0].me.assistant, r);
  r = await call("GET", F, null, mgr); check("event history recorded", r.data.payload.event.history.length === 5 && r.data.payload.event.history[4].changes[0].field === "visibility", r.data.payload.event.history);

  // সুপার অ্যাডমিন: খরচ লেখা খাত ও ধার্য নাম মুছে ফেলা, ইভেন্ট লুকানো ও মুছে ফেলা, আবার ফিরিয়ে আনা
  r = await call("DELETE", `${F}/items/${dhak}`, null, boss); check("super admin removes item even with spending", r.s === 200, r.data);
  r = await call("GET", `${F}/trash`, null, boss); check("trash lists item", r.data.payload.some((x) => x.kind === "item" && x._id === dhak), r.data);
  r = await call("POST", `${F}/restore`, { kind: "item", rid: dhak }, boss); check("restore item", r.s === 200, r.data);
  r = await call("GET", F, null, mgr); check("item back in list", r.data.payload.items.some((i) => i._id === dhak), r.data.payload.items.length);
  { const pl = r.data.payload.pledges[0];
    r = await call("DELETE", `${F}/pledges/${pl._id}`, null, mgr); check("only super admin deletes pledge", r.s === 403, r);
    r = await call("DELETE", `${F}/pledges/${pl._id}`, null, boss); check("super admin deletes pledge", r.s === 200, r);
    r = await call("GET", F, null, mgr); check("deleted pledge gone", !r.data.payload.pledges.some((p) => p._id === pl._id), r.data.payload.pledges);
    r = await call("POST", `${F}/restore`, { kind: "pledge", rid: pl._id }, boss); check("restore pledge", r.s === 200, r); }
  r = await call("PATCH", `${F}/hidden`, { hidden: true }, mgr); check("only super admin hides", r.s === 403, r);
  r = await call("PATCH", `${F}/hidden`, { hidden: true }, boss); check("super admin hides event", r.s === 200 && r.data.payload.hidden === true, r);
  r = await call("GET", "/api/v1/funds", null, mgr); check("hidden event not listed for team", r.data.payload.length === 0, r.data);
  r = await call("GET", F, null, mgr); check("hidden event closed for team", r.s === 404, r);
  r = await call("GET", "/api/v1/funds", null, boss); check("super admin still sees hidden", r.data.payload.some((e) => e._id === id && e.hidden), r.data);
  r = await call("PATCH", `${F}/hidden`, { hidden: false }, boss); r = await call("GET", F, null, mgr); check("unhide shows again", r.s === 200, r);
  r = await call("DELETE", F, null, mgr); check("only super admin deletes events", r.s === 403, r);
  r = await call("DELETE", F, null, boss); check("super admin deletes event", r.s === 200, r);
  r = await call("GET", "/api/v1/funds", null, boss); check("deleted event leaves list", !r.data.payload.some((e) => e._id === id), r.data);
  r = await call("GET", "/api/v1/funds/trash", null, boss); check("event in trash", r.data.payload.some((e) => e._id === id), r.data);
  r = await call("POST", `${F}/restore`, { kind: "event" }, boss); check("restore event", r.s === 200, r);
  r = await call("GET", F, null, mgr); check("restored event works", r.s === 200 && r.data.payload.event.history.some((h) => h.action === "delete") && r.data.payload.event.history.some((h) => h.action === "restore"), r.data);

  // ফর্দের স্বাভাবিক একক
  r = await call("POST", `${F}/items`, { items: [{ name: "ডাব নারকেল" }, { name: "ময়দা (লুচি)" }, { name: "নিজের একক", unit: "জোড়া" }] }, mgr);
  check("default units guessed", r.data.payload.find((i) => i.name === "ডাব নারকেল")?.unit === "টি" && r.data.payload.find((i) => i.name === "ময়দা (লুচি)")?.unit === "কেজি" && r.data.payload.find((i) => i.name === "নিজের একক")?.unit === "জোড়া", r.data.payload);
  r = await call("GET", "/api/v1/funds/catalog", null, mgr);
  check("catalog gives units and rules", Array.isArray(r.data.payload.unitRules) && r.data.payload.items.find((i) => i.name === "ডাব নারকেল")?.unit === "টি", r.data.payload.unitRules?.length);

  // প্রণামী: তহবিল থেকে তালিকা খোলা, ধার্য, বারবার জমা, বিয়োগ; প্রণামী পাতায় একই তথ্য
  r = await call("POST", "/api/v1/funds", { title: "কালী পূজা ২০২৭", managers: ["mgr@rbc.com"], assistants: ["asst@rbc.com"] }, boss);
  const id2 = r.data.payload._id; const F2 = `/api/v1/funds/${id2}`;
  r = await call("POST", `${F2}/pledges`, { pledges: [{ name: "পুরনো নাম", amount: 700 }] }, mgr); check("own pledge before linking", r.s === 201, r);
  r = await call("POST", `${F2}/pronami`, { names: ["সুনীল দাস", "রতন দাস", "পুরনো নাম"] }, asst); check("assistant cannot open pronami list", r.s === 403, r);
  r = await call("POST", `${F2}/pronami`, { names: ["সুনীল দাস", "রতন দাস", "পুরনো নাম"] }, mgr); check("manager opens pronami list", r.s === 201 && r.data.payload.title === "কালী পূজা ২০২৭", r);
  const camp2 = r.data.payload._id;
  r = await call("GET", F2, null, mgr);
  { const ps = r.data.payload.pledges;
    check("names from village + own pledge moved", ps.length === 3 && ps.every((p) => p.linked) && ps.find((p) => p.name === "পুরনো নাম")?.amount === 700, ps);
    check("new list not public until super admin says", r.data.payload.event.campaign.published === false, r.data.payload.event.campaign); }
  const sunil = r.data.payload.pledges.find((p) => p.name === "সুনীল দাস")._id;
  r = await call("PATCH", `${F2}/pledges/${sunil}`, { amount: 1000 }, mgr); check("set dhorjo in pronami list", r.s === 200 && (await db.Cada.findOne({ _id: new (require("mongodb").ObjectId)(sunil) })).fixedTk === 1000, r);
  r = await call("POST", `${F2}/pledges`, { pledges: [{ name: "নতুন দাতা", amount: 200 }, { name: "রতন দাস", amount: 1 }] }, asst); check("add names into pronami list, dup skipped", r.s === 201 && r.data.skipped.length === 1, r.data);
  r = await call("POST", `${F2}/pledges/${sunil}/pay`, { amount: 500, method: "bkash" }, asst); check("assistant collects", r.s === 201 && r.data.payload.method === "bkash", r);
  r = await call("GET", `${F2}/entries?pledgeId=${sunil}`, null, mgr); check("payment method kept in the fund", r.data.payload.items[0]?.method === "bkash", r.data.payload.items);
  r = await call("POST", `${F2}/pledges/${sunil}/pay`, { amount: "300", note: "দ্বিতীয় কিস্তি" }, mgr); check("pay again", r.s === 201, r);
  r = await call("POST", `${F2}/pledges/${sunil}/pay`, { amount: 100, minus: true }, asst); check("assistant cannot subtract", r.s === 403, r);
  r = await call("POST", `${F2}/pledges/${sunil}/pay`, { amount: 5000, minus: true }, mgr); check("cannot subtract below zero", r.s === 400, r);
  r = await call("POST", `${F2}/pledges/${sunil}/pay`, { amount: 200, minus: true }, mgr); check("manager subtracts", r.s === 201, r);
  r = await call("GET", F2, null, mgr);
  { const p = r.data.payload.pledges.find((x) => x.name === "সুনীল দাস");
    check("paid = 500 + 300 - 200", p.paid === 600 && p.due === 400, p);
    check("fund income follows pronami", r.data.payload.totals.income === 600, r.data.payload.totals); }
  r = await call("GET", `${F2}/entries?pledgeId=${sunil}`, null, mgr); check("payment history (3 rows)", r.data.payload.items.length === 3 && r.data.payload.items.some((x) => x.amount === -200), r.data.payload.items.map((x) => x.amount));
  r = await call("GET", `/cada/details/${sunil}/payments`, null, boss); check("pronami page sees same payments", r.data.payload.cada.paidTk === 600 && r.data.payload.history.length === 3, r.data.payload?.cada);
  r = await call("PATCH", `${F2}/pronami`, { published: true, current: true }, mgr); check("only super admin publishes on pronami page", r.s === 403, r);
  r = await call("PATCH", `${F2}/pronami`, { published: true, current: true }, boss); check("super admin publishes", r.s === 200 && r.data.payload.current, r);
  r = await call("GET", "/cada/campaigns", null, boss); { const c = r.data.payload.find((x) => x._id === camp2); check("pronami page links the fund", c?.current && c.fund?._id === id2, c); }
  r = await call("DELETE", `${F2}/pledges/${sunil}`, null, boss); check("cannot delete name with money", r.s === 409, r);
  // কার হাতে জমা: আগে-পরে কত, রশিদ, হাত বদল
  r = await call("GET", F2, null, mgr); const badolBefore = r.data.payload.holders.find((h) => h.name === "বাদল")?.balance || 0;
  r = await call("POST", `${F2}/pledges/${sunil}/pay`, { amount: 150, holder: "বাদল", note: "রশিদ পরীক্ষা" }, mgr);
  const payB = r.data.payload;
  check("manager names the holder + snapshot", payB.holder === "বাদল" && payB.holderBefore === badolBefore && payB.holderAfter === badolBefore + 150, payB);
  r = await call("POST", `${F2}/pledges/${sunil}/pay`, { amount: 10, holder: "বাদল" }, asst); check("assistant always holds himself", r.data.payload.holder === "asst", r.data.payload);
  r = await call("GET", F2, null, mgr); check("holder balance follows pronami", (r.data.payload.holders.find((h) => h.name === "বাদল")?.balance || 0) === badolBefore + 150, r.data.payload.holders);
  r = await call("GET", `${F2}/pledges/${sunil}/receipt?pay=${payB._id}`, null, asst);
  { const rc = r.data.payload; check("receipt has event, dhorjo, history up to this payment, holder (no hand balance)", r.s === 200 && rc.event === "কালী পূজা ২০২৭" && rc.fixed === 1000 && rc.payment.amount === 150 && rc.payment.holder === "বাদল" && rc.payment.paidBefore === 600 && rc.payment.paidAfter === 750 && rc.history.length === 4 && rc.payment.holderAfter === undefined && rc.payment.holderBefore === undefined, rc); }
  r = await call("PATCH", `${F2}/pledges/${sunil}/payments/${payB._id}`, { holder: "রতন" }, asst); check("assistant cannot move holder", r.s === 403, r.data);
  r = await call("PATCH", `${F2}/pledges/${sunil}/payments/${payB._id}`, { holder: "রতন" }, mgr); check("manager moves holder", r.s === 200 && r.data.payload.holder === "রতন", r.data);
  r = await call("GET", F2, null, mgr); check("money moved to new holder", r.data.payload.holders.find((h) => h.name === "রতন")?.balance === 150, r.data.payload.holders);
  r = await call("GET", `/cada/details/${sunil}/receipt`, null, boss); check("pronami page receipt (latest)", r.s === 200 && r.data.payload.payment.amount === 10 && r.data.payload.event === "কালী পূজা ২০২৭", r.data.payload?.payment);
  r = await call("GET", `/cada/campaigns/${camp2}/card`); check("public share card: totals only", r.s === 200 && r.data.payload.count >= 3 && r.data.payload.paid === 760 && !JSON.stringify(r.data.payload).includes("সুনীল"), r.data);
  r = await call("POST", `${F}/pronami`, { campaignId: camp2 }, mgr); check("list cannot join two funds", r.s === 409, r);
  r = await call("POST", "/api/v1/funds", { title: "কালী পূজা ২০২৮", managers: ["mgr@rbc.com"] }, boss);
  { const F3 = `/api/v1/funds/${r.data.payload._id}`;
    const snap = JSON.stringify(await db.Cada.find({ campaignId: new (require("mongodb").ObjectId)(camp2) }).sort({ name: 1 }).toArray());
    r = await call("POST", `${F3}/pronami`, { copyFrom: camp2, copyAmounts: true }, mgr); check("new year list copied", r.s === 201, r.data);
    r = await call("GET", F3, null, mgr);
    const s3 = r.data.payload.pledges.find((p) => p.name === "সুনীল দাস");
    check("copy brings name + dhorjo, paid starts at 0", s3?.amount === 1000 && s3?.paid === 0, s3);
    r = await call("POST", `${F3}/pledges/${s3._id}/pay`, { amount: 250 }, mgr);
    const after = JSON.stringify(await db.Cada.find({ campaignId: new (require("mongodb").ObjectId)(camp2) }).sort({ name: 1 }).toArray());
    check("old year list untouched", snap === after); }
  r = await call("GET", `/api/v1/funds/campaigns/${camp2}/names`, null, asst);
  { const sn = r.data.payload?.find((x) => x.name === "সুনীল দাস"); check("team reads old names + dhorjo only", r.s === 200 && sn?.amount === 1000 && sn.paidTk === undefined && sn.paid === undefined, r.data); }

  // প্রণামীর পাতা (এক পাতায় সব): একসাথে নাম, একই নাম আরেক বছরের তালিকায়, বিয়োগ, জমা থাকলে মোছা যায় না
  await db.Cada.createIndex({ name: 1 }, { unique: true }).catch(() => {});
  await db.Cada.dropIndex("name_1").catch(() => {}); // প্রোডাকশনের পুরনো ভুল index: সার্ভার চালু হলে সরে যায় (ensureIndexes)
  r = await call("POST", "/cada/details/bulk", { campaignId: camp2, rows: [{ name: "সুনীল দাস", fixedTk: 1 }, { name: "নতুন মানুষ", fixedTk: "৫০০" }, { name: "নতুন মানুষ" }] }, boss);
  check("bulk add skips names already in list", r.s === 201 && r.data.payload.added === 1 && r.data.payload.skipped.length === 2, r.data);
  const camp3 = (await db.pronamiCampaigns.insertOne({ name: "সরস্বতী পূজা", year: 2027, status: "active", published: true })).insertedId;
  r = await call("POST", "/cada/details/bulk", { campaignId: String(camp3), rows: [{ name: "সুনীল দাস", fixedTk: 300 }] }, boss);
  check("same person in another year's list", r.s === 201 && r.data.payload.added === 1, r.data);
  const nm = await db.Cada.findOne({ campaignId: new (require("mongodb").ObjectId)(camp2), name: "নতুন মানুষ" });
  check("bangla digits in dues", nm?.fixedTk === 500, nm);
  r = await call("POST", `/cada/details/${nm._id}/payments`, { amount: 300 }, boss);
  r = await call("POST", `/cada/details/${nm._id}/payments`, { amount: 100, minus: true }, boss);
  check("pronami page subtract", r.s === 201 && (await db.Cada.findOne({ _id: nm._id })).paidTk === 200, r.data);
  r = await call("DELETE", `/cada/details/${nm._id}`, null, boss); check("cannot delete a name holding money", r.s === 409, r.data);
  r = await call("POST", "/cada/details/create", { campaignId: camp2, name: "নতুন মানুষ", fixedTk: 1 }, boss); check("duplicate name is a clear 409", r.s === 409, r.data);

  // দোকানে বাকি: বাকিতে কেনা (খরচ, কিন্তু কারো হাত থেকে টাকা যায় না), শোধ (হাত থেকে যায়), কোন দোকানে কত বাকি, কে কত পাবে
  r = await call("POST", "/api/v1/funds", { title: "দোকান পরীক্ষা ২০২৭", openingBalance: 2000, openingHolder: "mgr", visibility: "public", managers: ["mgr@rbc.com"], assistants: ["asst@rbc.com"] }, boss);
  { const F4 = `/api/v1/funds/${r.data.payload._id}`;
    r = await call("POST", `${F4}/entries`, { kind: "credit", amount: 1200, party: "  রহমান   স্টোর ", category: "ডেকোরেশন", via: "রাজু" }, asst);
    check("assistant records shop credit (pending)", r.s === 201 && r.data.payload.status === "pending" && r.data.payload.party === "রহমান স্টোর" && r.data.payload.via === "রাজু" && r.data.payload.holder === "asst", r.data);
    const cr = r.data.payload._id;
    r = await call("POST", `${F4}/entries`, { kind: "settle", amount: 100, party: "রহমান স্টোর" }, mgr); check("cannot settle unapproved credit", r.s === 400, r.data);
    r = await call("POST", `${F4}/entries`, { kind: "credit", amount: 50 }, mgr); check("credit needs shop name", r.s === 400, r.data);
    await call("POST", `${F4}/review`, { ids: [cr], action: "approve" }, mgr);
    r = await call("GET", F4, null, mgr); let o4 = r.data.payload;
    check("credit is expense, cash untouched", o4.totals.expense === 1200 && o4.totals.cash === 2000 && o4.totals.shopDue === 1200 && o4.totals.net === 800, o4.totals);
    check("shop list + who brought it", o4.shops[0]?.name === "রহমান স্টোর" && o4.shops[0].due === 1200 && o4.shops[0].by.includes("রাজু"), o4.shops);
    check("payables list shop", o4.payables.some((p) => p.type === "shop" && p.amount === 1200), o4.payables);
    check("by category", o4.byCategory.find((c) => c.label === "ডেকোরেশন")?.amount === 1200, o4.byCategory);
    check("credit not in anyone's hand", !o4.holders.some((h) => h.name === "asst") && o4.holders.find((h) => h.name === "mgr")?.balance === 2000, o4.holders);
    r = await call("POST", `${F4}/entries`, { kind: "settle", amount: 1500, party: "রহমান স্টোর" }, mgr); check("cannot settle more than due", r.s === 400, r.data);
    r = await call("POST", `${F4}/entries`, { kind: "settle", amount: 700, party: "রহমান স্টোর", holder: "mgr" }, mgr); check("manager settles part", r.s === 201 && r.data.payload.status === "approved", r.data);
    r = await call("POST", `${F4}/entries`, { kind: "settle", amount: 500, party: "রহমান  স্টোর" }, asst); check("assistant settle pending", r.s === 201 && r.data.payload.status === "pending", r.data);
    r = await call("POST", `${F4}/entries`, { kind: "settle", amount: 1, party: "রহমান স্টোর" }, mgr); check("pending settle counts (no double pay)", r.s === 400, r.data);
    r = await call("GET", F4, null, mgr); o4 = r.data.payload;
    check("settle: cash out, not a new expense", o4.totals.expense === 1200 && o4.totals.cash === 1300 && o4.totals.shopDue === 500 && o4.holders.find((h) => h.name === "mgr")?.balance === 1300, o4.totals);
    r = await call("GET", "/api/v1/funds", null, mgr); { const e4 = r.data.payload.find((x) => x.title === "দোকান পরীক্ষা ২০২৭"); check("fund list totals know credit/settle", e4?.totals.expense === 1200 && e4.totals.cash === 1300, e4?.totals); }
    // একজনের হাতের টাকার বিবরণী
    r = await call("GET", `${F4}/statement?holder=mgr`, null, mgr);
    { const st = r.data.payload; check("statement: opening, settle, running balance = hand", r.s === 200 && st.rows.length === 2 && st.rows[0].in === 2000 && st.rows[1].out === 700 && st.summary.balance === 1300, st); }
    r = await call("GET", `${F4}/statement?holder=mgr`, null, asst); check("assistant cannot read others' statement", r.s === 403, r.data);
    r = await call("GET", `${F4}/statement?holder=asst`, null, asst); check("assistant reads own (credit shown as info)", r.s === 200 && r.data.payload.rows.some((x) => x.kind === "credit" && x.in === 0 && x.out === 0) && r.data.payload.summary.balance === 0, r.data);
    r = await call("GET", `${F4}/statement?holder=mgr`, null, stranger); check("outsider cannot read statement", r.s === 403, r.data);
    r = await call("GET", `${F4}/statement?holder=mgr`); check("anonymous cannot read statement", r.s === 401, r.data);
    // ক্যাশ মেলানো
    r = await call("POST", `${F4}/cash-checks`, { holder: "mgr", counted: 1250 }, asst); check("assistant cannot record cash check", r.s === 403, r.data);
    r = await call("POST", `${F4}/cash-checks`, { holder: "mgr", counted: "abc" }, mgr); check("bad counted amount refused", r.s === 400, r.data);
    r = await call("POST", `${F4}/cash-checks`, { holder: "mgr", counted: 1250, note: "গুনে কম" }, mgr);
    check("cash check stores expected/counted/diff", r.s === 201 && r.data.payload.expected === 1300 && r.data.payload.diff === -50, r.data);
    r = await call("GET", F4, null, mgr); check("team sees cash checks; money unchanged", r.data.payload.cashChecks?.[0]?.diff === -50 && r.data.payload.totals.cash === 1300, r.data.payload.cashChecks);
    r = await call("GET", F4, null, viewer); check("outsider does not see cash checks", r.s === 200 && r.data.payload.cashChecks === undefined, r.data.payload.cashChecks);
    r = await call("GET", `${F4}/statement?holder=mgr`, null, mgr); check("statement shows its checks", r.data.payload.checks?.[0]?.counted === 1250, r.data.payload.checks); }

  // "কারা দেখবেন": প্রতিটি স্তর, প্রতিটি রোল, টাকার হিসাব দেখার প্রতিটি রুট
  { const Ev = db.client.db("rbcDatabase").collection("fundEvents"); const { ObjectId } = require("mongodb");
    const LEVELS = { public: ["villagers", "rbc", "moderator"], members: ["villagers", "rbc", "moderator"], club: ["rbc", "moderator"], leaders: ["moderator"], team: [] };
    const camp = (await db.client.db("rbcDatabase").collection("pronamiCampaigns").insertOne({ name: "স্তর পরীক্ষা", year: 2027, status: "active", published: true, createdAt: new Date() })).insertedId;
    r = await call("POST", "/api/v1/funds", { title: "গোপন তহবিল ২০২৭", visibility: "club", managers: ["mgr@rbc.com"], assistants: ["asst@rbc.com"] }, boss);
    check("create keeps the chosen level", r.s === 201 && r.data.payload.visibility === "club", r.data); const vid = r.data.payload._id; const V = `/api/v1/funds/${vid}`;
    await Ev.updateOne({ _id: new ObjectId(vid) }, { $set: { campaignId: camp } });
    const sees = async (who) => {
      const a = await call("GET", V, null, who); const b = await call("GET", `${V}/entries`, null, who); const l = await call("GET", "/api/v1/funds", null, who); const p = await call("GET", `${V}/plan`, null, who);
      const c = who ? await call("GET", "/cada/campaigns", null, who) : null; const o = who ? await call("GET", "/api/v1/funds/campaigns", null, who) : null;
      const row = (x) => x?.data?.payload?.find?.((y) => String(y._id) === String(camp));
      return { overview: a.s === 200, entries: b.s === 200, plan: p.s === 200, list: l.data.payload.some((e) => e._id === vid), ...(c && c.s === 200 ? { link: Boolean(row(c)?.fund) } : {}), ...(o ? { option: row(o)?.fund?.title === "গোপন তহবিল ২০২৭", taken: Boolean(row(o)?.fund) } : {}) };
    };
    const only = (x, want) => Object.entries(x).every(([k, v]) => v === (k === "taken" ? true : want));
    const matrix = async (label, allowed) => {
      let x = await sees(); check(`${label}: guest blocked everywhere`, only(x, false), x);
      for (const [role, token] of Object.entries(byRole)) { x = await sees(token); check(`${label}: ${role} ${allowed.includes(role) ? "sees" : "blocked"}`, only(x, allowed.includes(role)), x); }
      for (const [n, token] of [["manager", mgr], ["assistant", asst], ["site admin", boss]]) { x = await sees(token); check(`${label}: ${n} sees`, only(x, true), x); }
    };
    for (const [level, allowed] of Object.entries(LEVELS)) {
      r = await call("PATCH", V, { visibility: level }, mgr); const d = await Ev.findOne({ _id: new ObjectId(vid) });
      check(`${level} saved as chosen`, r.s === 200 && d.visibility === level, { r: r.data, v: d.visibility });
      await matrix(level, allowed);
      r = await call("GET", `${V}/public`); check(`${level}: open programme page ${level === "public" ? "on" : "off"}`, r.s === (level === "public" ? 200 : 404), r);
    }
    for (const bad of ["xyz", "", null, ["public"], "constructor"]) { r = await call("PATCH", V, { visibility: bad }, mgr); check(`unknown level ${JSON.stringify(bad)} refused`, r.s === 400, r); }
    r = await call("POST", "/api/v1/funds", { title: "x", visibility: "xyz" }, boss); check("unknown level refused on create", r.s === 400, r);
    for (const [n, op] of [["unknown stored level", { $set: { visibility: "xyz" } }], ["missing stored level", { $unset: { visibility: "" } }]]) { await Ev.updateOne({ _id: new ObjectId(vid) }, op); await matrix(n, []); } }

  // জিনিস ফেরত: খরচ ও কেনা পরিমাণ কমে, টাকা হাতে (বা অগ্রিমে) ফেরে
  r = await call("POST", "/api/v1/funds", { title: "ফেরত পরীক্ষা ২০২৭", openingBalance: 1000, openingHolder: "mgr", managers: ["mgr@rbc.com"], assistants: ["asst@rbc.com"] }, boss);
  { const F5 = `/api/v1/funds/${r.data.payload._id}`;
    r = await call("POST", `${F5}/items`, { name: "ময়দা", budget: 500 }, mgr); const moyda = r.data.payload[0]._id;
    await call("POST", `${F5}/entries`, { kind: "expense", amount: 500, itemId: moyda, qtyNum: 10, qtyUnit: "কেজি" }, mgr);
    r = await call("POST", `${F5}/entries`, { kind: "return", amount: 100 }, mgr); check("return needs an item", r.s === 400, r);
    r = await call("POST", `${F5}/entries`, { kind: "return", amount: 100, itemId: moyda, qtyNum: 2000, qtyUnit: "গ্রাম" }, mgr); check("return entry saved", r.s === 201 && r.data.payload.category === "ময়দা", r);
    r = await call("POST", `${F5}/entries`, { kind: "return", amount: 30, itemId: moyda }, asst); check("assistant return waits for approval", r.data.payload.status === "pending", r);
    r = await call("GET", F5, null, mgr); { const o = r.data.payload; const i = o.items.find((x) => x._id === moyda);
      check("return lowers expense, raises cash", o.totals.expense === 400 && o.totals.returned === 100 && o.totals.cash === 600, o.totals);
      check("item shows gross, returned, net", i.spent === 400 && i.payments === 1 && i.returns === 1 && i.returnedTk === 100 && i.boughtGross.mass === 10000 && i.returned.mass === 2000 && i.bought.mass === 8000, i);
      check("return money in hand", o.holders.find((h) => h.name === "mgr")?.balance === 600, o.holders); }
    r = await call("GET", `${F5}/statement?holder=mgr`, null, mgr); check("statement counts return", r.data.payload.summary.balance === 600, r.data.payload);
    r = await call("GET", "/api/v1/funds", null, mgr); { const e = r.data.payload.find((x) => x.title === "ফেরত পরীক্ষা ২০২৭"); check("list totals match with return", e.totals.expense === 400 && e.totals.cash === 600, e.totals); }
    r = await call("POST", `${F5}/entries`, { kind: "advance", amount: 300, party: "শ্যাম" }, mgr); const a5 = r.data.payload._id;
    await call("POST", `${F5}/entries`, { kind: "expense", amount: 300, itemId: moyda, advanceId: a5 }, mgr);
    await call("POST", `${F5}/entries`, { kind: "return", amount: 50, itemId: moyda, advanceId: a5 }, mgr);
    r = await call("GET", F5, null, mgr); { const o = r.data.payload; check("return into advance", o.totals.cash === 300 && o.totals.expense === 650 && o.advances[0].left === 50, { t: o.totals, a: o.advances }); }
    r = await call("GET", "/api/v1/funds", null, mgr); { const e = r.data.payload.find((x) => x.title === "ফেরত পরীক্ষা ২০২৭"); check("list cash ignores advance return", e.totals.cash === 300 && e.totals.expense === 650, e.totals); } }

  // আয়োজন: টিম লেখে, সবার জন্য শুধু খোলা লেখা, ফোন/টাকা/নোট ছাড়া
  r = await call("POST", "/api/v1/funds", { title: "আয়োজন পরীক্ষা ২০২৭", startDate: "2027-10-10", endDate: "2027-10-12", place: "মণ্ডপ", managers: ["mgr@rbc.com"], assistants: ["asst@rbc.com"] }, boss);
  { const pid = r.data.payload._id; const P = `/api/v1/funds/${pid}`; const listed = async () => (await call("GET", "/api/v1/funds/public-list")).data.payload.some((e) => e._id === pid);
    check("empty event not in public list", !(await listed()));
    r = await call("POST", `${P}/plan`, { type: "program", title: "বোধন", date: "2027-10-10", from: "18:00", to: "19:00" }); check("anonymous cannot add plan", r.s === 401, r);
    r = await call("POST", `${P}/plan`, { type: "program", title: "x" }, stranger); check("outsider cannot add plan", r.s === 403, r);
    r = await call("POST", `${P}/plan`, { type: "zzz", title: "x" }, mgr); check("bad plan type refused", r.s === 400, r);
    r = await call("POST", `${P}/plan`, { type: "program", title: "x", from: "25:00" }, mgr); check("bad time refused", r.s === 400, r);
    r = await call("POST", `${P}/plan`, { type: "program", title: "বোধন", date: "2027-10-10", from: "18:00", to: "19:00" }, asst); const prog = r.data.payload;
    check("assistant adds program, private by default", r.s === 201 && prog.shown === false && prog.status === "planned" && prog.createdBy.email === "asst@rbc.com", r);
    r = await call("POST", `${P}/plan`, { type: "mandap", title: "ঘণ্টা", person: "রহিম", phone: "01700000000", amount: 5000, note: "গোপন নোট", visibility: "public" }, mgr); const gift = r.data.payload;
    r = await call("POST", `${P}/plan`, { type: "duty", title: "পাহারা", people: "রবি, শ্যামল, রবি" }, mgr); check("people parsed", r.data.payload.people.join() === "রবি,শ্যামল", r.data);
    r = await call("GET", `${P}/plan`, null, asst); check("team sees all plan rows and can write", r.data.payload.items.length === 3 && r.data.payload.can.task === true && r.data.payload.publicCount === 1 && r.data.payload.items.find((x) => x._id === gift._id).phone === "01700000000", r.data);
    for (const [who, tok] of [["outsider", viewer], ["page", null]]) {
      r = await call("GET", tok ? `${P}/plan` : `${P}/public`, null, tok); const text = JSON.stringify(r.data);
      check(`${who} sees only open rows, no phone/amount/note`, r.s === 200 && r.data.payload.items.length === 1 && !/01700000000|5000|গোপন|createdBy|history/.test(text), r.data);
      if (tok) check("outsider cannot write", Object.values(r.data.payload.can).every((x) => x === false), r.data.payload.can); }
    check("event with open row is listed", await listed());
    r = await call("PATCH", `${P}/plan/${gift._id}`, { title: "x" }, asst); check("assistant cannot edit others' row", r.s === 403, r);
    r = await call("PATCH", `${P}/plan/${prog._id}`, { visibility: "public" }, asst); check("owner opens own row, rest kept", r.s === 200 && r.data.payload.shown && r.data.payload.from === "18:00" && r.data.payload.history.length === 2, r);
    r = await call("PATCH", `${P}/plan/${prog._id}`, { visibility: "everyone" }, asst); check("unknown row visibility refused", r.s === 400, r);
    r = await call("PATCH", `${P}/plan/${gift._id}`, { cancelled: true }, mgr); r = await call("GET", `${P}/public`); check("cancelled row leaves public page", r.data.payload.items.length === 1 && r.data.payload.items[0].title === "বোধন", r.data);
    r = await call("PATCH", `${P}/plan/${gift._id}`, { title: "x" }, mgr); check("cancelled row is not editable", r.s === 409, r);
    r = await call("PATCH", `${P}/plan/${gift._id}`, { cancelled: false }, mgr); check("cancelled row restored", r.s === 200 && !r.data.payload.cancelled, r);
    r = await call("POST", `${P}/plan`, { type: "borrow", title: "চেয়ার", qty: 20 }, mgr); const chair = r.data.payload; check("borrow starts as out", chair.status === "out", chair);
    r = await call("PATCH", `${P}/plan/${chair._id}`, { returnedQty: 21 }, mgr); check("cannot return more than borrowed", r.s === 400, r);
    r = await call("PATCH", `${P}/plan/${chair._id}`, { returnedQty: 20 }, mgr); check("borrow returned", r.data.payload.status === "returned", r);
    r = await call("PATCH", P, { committee: [{ name: "রহিম", post: "সভাপতি", phone: "01800000000" }] }, mgr);
    r = await call("GET", `${P}/public`); check("public committee has no phone", r.data.payload.committee[0].post === "সভাপতি" && !JSON.stringify(r.data).includes("01800000000"), r.data);
    r = await call("PATCH", `${P}/plan-public`, { on: false }, asst); check("only manager closes public page", r.s === 403, r);
    r = await call("PATCH", `${P}/plan-public`, { on: false }, mgr); r = await call("GET", `${P}/public`); check("closed page is gone", r.s === 404 && !(await listed()), r);
    await call("PATCH", `${P}/plan-public`, { on: true }, mgr); check("page opens again", await listed());
    await call("PATCH", P, { visibility: "team" }, mgr); r = await call("GET", `${P}/public`, null, mgr); check("team-only event has no public page", r.s === 404 && !(await listed()), r);
    r = await call("GET", `${P}/plan`, null, stranger); check("team-only plan closed to outsiders", r.s === 403, r); }

  // শেষ তারিখের পর: টিম শুধু দেখে, সুপার অ্যাডমিন লেখেন
  { const dhaka = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date(Date.now() + d * 864e5));
    r = await call("POST", "/api/v1/funds", { title: "শেষ হওয়া অনুষ্ঠান ২০২৭", endDate: dhaka(0), managers: ["mgr@rbc.com"], assistants: ["asst@rbc.com"] }, boss);
    const L = `/api/v1/funds/${r.data.payload._id}`; const spend = { kind: "expense", amount: 10, category: "চা" };
    r = await call("POST", `${L}/entries`, spend, mgr); check("last day is still open", r.s === 201, r); const eid = r.data.payload._id;
    r = await call("POST", `${L}/plan`, { type: "task", title: "গোছানো" }, mgr); const row = r.data.payload._id;
    r = await call("PATCH", L, { endDate: dhaka(-1) }, boss); check("super admin sets past end date", r.s === 200, r);
    for (const [m, u, b] of [["POST", "/entries", spend], ["PATCH", `/entries/${eid}`, { amount: 99 }], ["POST", "/review", { ids: [eid], action: "reject", reason: "x" }], ["POST", "/items", { name: "x" }], ["POST", "/pledges", { name: "x" }], ["POST", "/cash-checks", { holder: "mgr", counted: 1 }], ["PATCH", "", { endDate: dhaka(5) }], ["POST", "/plan", { type: "task", title: "x" }], ["PATCH", `/plan/${row}`, { status: "done" }], ["PATCH", "/plan-public", { on: false }]]) {
      r = await call(m, L + u, b, mgr); check(`locked for manager: ${m} ${u.split("/")[1] || "event"}`, r.s === 409, r); }
    r = await call("POST", `${L}/entries`, spend, asst); check("locked for assistant", r.s === 409, r);
    r = await call("GET", L, null, mgr); check("team still reads, told it is locked", r.s === 200 && r.data.payload.me.locked === true && r.data.payload.totals.expense === 10, r.data.payload?.me);
    r = await call("GET", `${L}/statement?holder=mgr`, null, mgr); check("team still reads statement", r.s === 200, r);
    r = await call("GET", `${L}/plan`, null, mgr); check("locked plan offers no add", r.s === 200 && !Object.values(r.data.payload.can).some(Boolean), r.data.payload?.can);
    r = await call("GET", L, null, boss); check("super admin is not locked", r.data.payload.me.locked === false, r.data.payload.me);
    r = await call("POST", `${L}/entries`, spend, boss); check("super admin can still write", r.s === 201, r);
    await call("PATCH", L, { endDate: dhaka(1) }, boss); r = await call("POST", `${L}/entries`, spend, mgr); check("later end date unlocks", r.s === 201, r); }

  // চিরতরে মুছে ফেলা: কোথাও দেখা যায় না, ফেরানোও যায় না
  r = await call("POST", `${F2}/purge`, {}, mgr); check("only super admin purges", r.s === 403, r);
  r = await call("POST", `${F2}/purge`, {}, boss); check("super admin purges event", r.s === 200, r);
  r = await call("GET", F2, null, boss); check("purged invisible even to super admin", r.s === 404, r);
  r = await call("GET", "/api/v1/funds/trash", null, boss); check("purged not in trash", !r.data.payload.some((e) => e._id === id2), r.data);
  r = await call("POST", `${F2}/restore`, {}, boss); check("purged cannot be restored", r.s === 404, r);
  check("data kept in database", Boolean(await db.client.db("rbcDatabase").collection("fundEvents").findOne({ _id: new (require("mongodb").ObjectId)(id2), purged: true })));
  r = await call("GET", "/cada/campaigns", null, boss); check("purged fund link gone from pronami page", !r.data.payload.find((x) => x._id === camp2)?.fund, r.data.payload);

  server.close(); await db.client.close(); await rs.stop();
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASS"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
