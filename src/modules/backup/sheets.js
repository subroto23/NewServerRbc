/**
 * Google Sheet-এ পুরো ডাটাবেজের কপি।
 *
 * - প্রতিটি কালেকশন একটি আলাদা ট্যাব; প্রথম ট্যাব "সূচি"-তে কোন ট্যাবে কত সারি, শেষ কবে লেখা হলো।
 * - "পরিবর্তনের খাতা" ট্যাবে প্রতিটি যোগ/বদল/মোছার এক লাইন: কখন, কে, কোথায়, কী।
 * - কেউ কিছু লিখলে সেই কালেকশনের ট্যাব কয়েক সেকেন্ডের মধ্যে নতুন করে লেখা হয় (mirror.js দেখুন)।
 * - পাসওয়ার্ড, টোকেন বা গোপন কী শিটে যায় না। এখান থেকে ডাটাবেজে কিছু বদলানো হয় না।
 *
 * চাবি (যেকোনো একটি):
 *   GOOGLE_SHEETS_KEY          আলাদা service account-এর JSON (পুরো JSON বা base64)
 *   FIREBASE_SERVICE_ACCOUNT   না থাকলে Firebase-এর service account দিয়েই চলে
 *   firebase-adminsdk.json     (লোকাল কম্পিউটারে)
 * GOOGLE_SHEET_ID না দিলে ক্লাবের ব্যাকআপ শিট। শিটটি service account-এর ইমেইলের সাথে Editor হিসেবে শেয়ার করা থাকতে হবে,
 * আর Google Cloud-এ সেই প্রজেক্টে "Google Sheets API" চালু থাকতে হবে।
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { client } = require("../../Dbconfig/DatabaseConfig");

const DEFAULT_SHEET = "1YzzvljlsTAgptTt1bqBP2BM-pwai-I0AEmEAmhKGlCU";
const API = () => process.env.SHEETS_API_BASE || "https://sheets.googleapis.com/v4/spreadsheets";
const TOKEN_URL = () => process.env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const SECRET_FIELD = /pass(word)?|token|secret|otp|hash|salt|fcm|apikey|api_key/i;
const MAX_ROWS = 20000;
const MAX_COLS = 80;
const MAX_CELL = 45000; // Google-এর সীমা ৫০,০০০ অক্ষর

// যে ডাটাবেজগুলোর কপি রাখা হয়
const DATABASES = ["rbcDatabase", "villagePeople", "googleMeetLink"];
// "_" দিয়ে শুরু = ব্যাকআপের নিজের হিসাব; presentSessions = টিভির ক্ষণস্থায়ী সংযোগ (প্রতি সেকেন্ডে বদলায়)
const SKIP = (name) => name.startsWith("_") || name.startsWith("system.") || name === "presentSessions";

// ট্যাবের সহজ নাম; তালিকায় না থাকলে কালেকশনের নামই থাকে
const TITLES = {
  users: "সদস্য",
  auth: "লগইন একাউন্ট",
  earns: "আয়",
  spend: "ব্যয়",
  dues: "বকেয়া",
  dueTransactions: "বকেয়া আদায়",
  cadas: "প্রণামী তালিকা",
  cadaPayments: "প্রণামী জমা",
  pronamiCampaigns: "প্রণামী পূজাসমূহ",
  monthcada: "মাসিক চাঁদা",
  pujaparbon: "পূজা পার্বণ",
  events: "অনুষ্ঠান",
  news: "সংবাদ",
  appsPost: "পোস্ট",
  notification: "নোটিফিকেশন",
  fundEvents: "তহবিল - ইভেন্ট",
  fundEntries: "তহবিল - লেনদেন",
  fundItems: "তহবিল - ফর্দ",
  fundPledges: "তহবিল - ধার্য চাঁদা",
  fundPlans: "তহবিল - আয়োজন",
  fundQuestions: "তহবিল - প্রশ্ন ও জবাব",
  fundCatalog: "তৈরি ফর্দের তালিকা",
  generatedDocuments: "তৈরি করা নথি",
  auditLogs: "কার্যক্রমের লগ",
  customRoles: "রোল",
  titles: "শিরোনাম",
  banner: "ব্যানার",
  topbanner: "উপরের ব্যানার",
  bottombanner: "নিচের ব্যানার",
  villagePeople: "গ্রামবাসী",
  googleMeetLink: "গুগল মিট",
};
// সূচিতে আগে আসবে হিসাবের কালেকশন
const ORDER = ["earns", "spend", "dues", "dueTransactions", "cadas", "cadaPayments", "pronamiCampaigns", "monthcada", "fundEvents", "fundEntries", "fundItems", "fundPledges", "fundPlans", "fundQuestions", "fundCatalog", "users", "auth", "villagePeople"];
const INDEX = "সূচি";
const JOURNAL = "পরিবর্তনের খাতা";
const JOURNAL_HEAD = ["সময় (ঢাকা)", "কে", "ইমেইল", "কোথায়", "কী হলো", "কয়টি", "আইডি"];

// ---------- চাবি ও লগইন ----------
const parseKey = (raw) => {
  const text = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  const key = JSON.parse(text);
  if (!key.client_email || !key.private_key) throw new Error("service account-এর JSON-এ client_email / private_key নেই");
  return { email: key.client_email, privateKey: key.private_key.replace(/\\n/g, "\n") };
};
let keyCache;
const readKey = () => {
  if (keyCache !== undefined) return keyCache;
  const env = (process.env.GOOGLE_SHEETS_KEY || process.env.FIREBASE_SERVICE_ACCOUNT || "").trim();
  try {
    if (env) keyCache = parseKey(env);
    else {
      const file = path.join(__dirname, "..", "..", "..", "firebase-adminsdk.json");
      keyCache = fs.existsSync(file) ? parseKey(fs.readFileSync(file, "utf8")) : null;
    }
  } catch (e) {
    console.error("Sheets key:", e.message);
    keyCache = null;
  }
  return keyCache;
};

/** শিটে লেখা চালু কিনা। পরীক্ষার সময় (NODE_ENV=test) আসল Google-এ কিছু যায় না। */
const enabled = () => Boolean(readKey()) && (process.env.NODE_ENV !== "test" || Boolean(process.env.SHEETS_API_BASE)) && process.env.SHEETS_BACKUP !== "off";
const sheetIdOf = () => process.env.GOOGLE_SHEET_ID || DEFAULT_SHEET;
const sheetUrl = () => `https://docs.google.com/spreadsheets/d/${sheetIdOf()}/edit`;

let tokenCache = { value: "", until: 0 };
/** service account দিয়ে এক ঘণ্টার access token (৫৫ মিনিট পর্যন্ত আবার ব্যবহার হয়)। */
const accessToken = async () => {
  if (tokenCache.value && Date.now() < tokenCache.until) return tokenCache.value;
  const { email, privateKey } = readKey();
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "RS256", typ: "JWT" });
  const body = b64({ iss: email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKey).toString("base64url");
  const r = await fetch(TOKEN_URL(), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${body}.${sig}` }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google লগইন হয়নি: ${j.error_description || j.error || r.status}`);
  tokenCache = { value: j.access_token, until: Date.now() + 55 * 60 * 1000 };
  return j.access_token;
};

/** Google-এর ত্রুটিকে সহজ বাংলা নির্দেশনায়। */
const explain = (status, msg = "") => {
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) return "Google Cloud-এ \"Google Sheets API\" চালু করা নেই। চালু করে কয়েক মিনিট পর আবার চেষ্টা করুন।";
  if (status === 403 || /permission/i.test(msg)) return `শিটটি ${readKey()?.email || "service account"}-এর সাথে Editor হিসেবে শেয়ার করা নেই।`;
  if (status === 404) return "শিটটি পাওয়া যায়নি (GOOGLE_SHEET_ID ঠিক আছে কিনা দেখুন)।";
  if (status === 429) return "Google অল্প সময়ে অনেক অনুরোধ পেয়েছে, একটু পরে নিজে থেকে আবার চেষ্টা হবে।";
  return `Google Sheets ${status}: ${msg || "error"}`;
};

const call = async (p, method = "GET", body) => {
  const token = await accessToken();
  const r = await fetch(`${API()}${p}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401) tokenCache = { value: "", until: 0 };
    throw Object.assign(new Error(explain(r.status, j.error?.message)), { status: r.status === 403 ? 503 : 502 });
  }
  return j;
};

// ---------- লেখা সাজানো ----------
const dhaka = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const when = (d) => dhaka.format(d).replace(",", "");

const clean = (v) => {
  if (Array.isArray(v)) return v.map(clean);
  if (v instanceof Date) return when(v);
  if (v?._bsontype) return String(v);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET_FIELD.test(k)).map(([k, x]) => [k, clean(x)]));
  }
  return v;
};
/** যেকোনো মান শিটের এক ঘরের লেখায়। */
const cell = (v) => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : when(v);
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (v?._bsontype === "ObjectId" || v?._bsontype === "ObjectID") return String(v);
  if (v?._bsontype === "Decimal128") return Number(String(v));
  if (typeof v === "object") return JSON.stringify(clean(v)).slice(0, MAX_CELL);
  return String(v).slice(0, MAX_CELL);
};

/** কালেকশনের নথিগুলো সারি-কলামে: _id প্রথমে, তারপর যে ঘর বেশি নথিতে আছে। */
const toTable = (docs) => {
  const seen = new Map();
  for (const d of docs) for (const k of Object.keys(d)) if (!SECRET_FIELD.test(k)) seen.set(k, (seen.get(k) || 0) + 1);
  const cols = [...seen.entries()]
    .sort((a, b) => (a[0] === "_id" ? -1 : b[0] === "_id" ? 1 : b[1] - a[1]))
    .slice(0, MAX_COLS)
    .map(([k]) => k);
  return [cols, ...docs.map((d) => cols.map((k) => cell(d[k])))];
};

const tabTitle = (name) => (TITLES[name] ? `${TITLES[name]} (${name})` : name).slice(0, 95);
const titleOf = (key) => tabTitle(key.split(".").slice(1).join("."));
const rank = (key) => {
  const i = ORDER.indexOf(key.split(".")[1]);
  return i < 0 ? 99 : i;
};

/** সব ডাটাবেজের কালেকশন: ["rbcDatabase.earns", ...] */
const allKeys = async () => {
  const out = [];
  for (const dbName of DATABASES) {
    const cols = await client.db(dbName).listCollections({}, { nameOnly: true }).toArray();
    for (const c of cols) if (!SKIP(c.name)) out.push(`${dbName}.${c.name}`);
  }
  return out.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
};
const colOf = (key) => {
  const [dbName, ...rest] = key.split(".");
  return client.db(dbName).collection(rest.join("."));
};
const tableOf = async (key) => {
  const col = colOf(key);
  const [docs, count] = await Promise.all([col.find({}).sort({ _id: -1 }).limit(MAX_ROWS).toArray(), col.estimatedDocumentCount()]);
  return { key, title: titleOf(key), values: toTable(docs), rows: docs.length, truncated: count > docs.length };
};

// ---------- শিটের ট্যাব ----------
let tabs = null; // title -> sheetId
let grid = new Map(); // title -> { rows, cols } (শিটের বর্তমান মাপ; এর বাইরে লিখলে/মুছলে Google ত্রুটি দেয়)
const formatted = new Set();
const loadTabs = async (force) => {
  if (tabs && !force) return tabs;
  const meta = await call(`/${sheetIdOf()}?fields=sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`);
  tabs = new Map(meta.sheets.map((s) => [s.properties.title, s.properties.sheetId]));
  grid = new Map(meta.sheets.map((s) => [s.properties.title, { rows: s.properties.gridProperties?.rowCount || 1000, cols: s.properties.gridProperties?.columnCount || 26 }]));
  return tabs;
};
const ensureTabs = async (titles) => {
  await loadTabs();
  const add = titles.filter((t) => !tabs.has(t));
  if (!add.length) return;
  try {
    const r = await call(`/${sheetIdOf()}:batchUpdate`, "POST", { requests: add.map((title) => ({ addSheet: { properties: { title } } })) });
    for (const rep of r.replies) {
      if (!rep.addSheet) continue;
      const pr = rep.addSheet.properties;
      tabs.set(pr.title, pr.sheetId);
      grid.set(pr.title, { rows: pr.gridProperties?.rowCount || 1000, cols: pr.gridProperties?.columnCount || 26 });
    }
  } catch (e) {
    // অন্য কেউ একই সময়ে ট্যাব বানিয়ে ফেললে: নতুন করে পড়ে নেওয়া
    await loadTabs(true);
    if (titles.some((t) => !tabs.has(t))) throw e;
  }
};

const HEADER = { userEnteredFormat: { textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } }, backgroundColor: { red: 0.13, green: 0.36, blue: 0.27 } } };
const formatTab = (id, cols, rows) => [
  { updateSheetProperties: { properties: { sheetId: id, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount" } },
  { repeatCell: { range: { sheetId: id, startRowIndex: 0, endRowIndex: 1 }, cell: HEADER, fields: "userEnteredFormat(textFormat,backgroundColor)" } },
  { setBasicFilter: { filter: { range: { sheetId: id, startRowIndex: 0, endRowIndex: Math.max(rows, 1), startColumnIndex: 0, endColumnIndex: cols } } } },
  { updateDimensionProperties: { range: { sheetId: id, dimension: "COLUMNS", startIndex: 0, endIndex: cols }, properties: { pixelSize: 160 }, fields: "pixelSize" } },
];

const colName = (n) => {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

/** সূচির লেখা: প্রতিটি ট্যাবে কত সারি। */
const indexValues = async (at) => {
  const keys = await allKeys();
  const counts = await Promise.all(keys.map((k) => colOf(k).estimatedDocumentCount()));
  return [
    ["রূপসী বাংলা ক্লাব — ডাটাবেজের ব্যাকআপ"],
    [`সর্বশেষ হালনাগাদ: ${when(at)} (ঢাকা সময়)`],
    ["কেউ ওয়েবসাইটে কিছু যোগ, বদল বা মুছলে সেই ট্যাব কয়েক সেকেন্ডের মধ্যে নতুন করে লেখা হয়। প্রতিটি কাজ \"পরিবর্তনের খাতা\" ট্যাবে থাকে। পাসওয়ার্ড ও গোপন কী রাখা হয় না।"],
    [],
    ["ট্যাব", "কালেকশন", "সারি", "মন্তব্য"],
    ...keys.map((k, i) => [titleOf(k), k.replace(/^rbcDatabase\./, ""), counts[i], counts[i] > MAX_ROWS ? `সর্বশেষ ${MAX_ROWS}টি সারি` : ""]),
  ];
};

/**
 * কিছু কালেকশনের ট্যাব নতুন করে লেখে (সূচিসহ)। keys না দিলে সবগুলো।
 * ফেরত: { at, tabs: [{ collection, title, rows, truncated }] }
 */
async function writeCollections(keys, { full = false } = {}) {
  const list = keys || (await allKeys());
  const tables = [];
  for (const k of list) tables.push(await tableOf(k));
  const at = new Date();
  const all = [{ title: INDEX, values: await indexValues(at) }, ...tables];
  // প্রতিবার শিটের আসল মাপ পড়ে নেওয়া (কেউ হাতে সারি/কলাম বদলালেও ভুল জায়গায় লেখা বা মোছা হয় না)
  await loadTabs(true);
  await ensureTabs([INDEX, JOURNAL, ...tables.map((t) => t.title)]);

  // ট্যাব ছোট হলে আগে বড় করা (নইলে Google "exceeds grid limits" ত্রুটি দেয়)
  const size = all.map((t) => ({ t, rows: Math.max(t.values.length, 1), cols: Math.max(1, ...t.values.map((r) => r.length)) }));
  const grow = size
    .filter(({ t, rows, cols }) => rows > grid.get(t.title).rows || cols > grid.get(t.title).cols)
    .map(({ t, rows, cols }) => {
      const g = grid.get(t.title);
      const next = { rows: Math.max(g.rows, rows), cols: Math.max(g.cols, cols) };
      grid.set(t.title, next);
      return { updateSheetProperties: { properties: { sheetId: tabs.get(t.title), gridProperties: { rowCount: next.rows, columnCount: next.cols } }, fields: "gridProperties(rowCount,columnCount)" } };
    });
  if (grow.length) await call(`/${sheetIdOf()}:batchUpdate`, "POST", { requests: grow });

  // একই ট্যাবে শুধু হালনাগাদ: নতুন মান ওপরে লেখা, তারপর আগের বাড়তি সারি/কলাম খালি করা (নতুন শিট বা ট্যাব খোলা হয় না)
  await call(`/${sheetIdOf()}/values:batchUpdate`, "POST", {
    valueInputOption: "RAW",
    data: all.map((t) => ({ range: `'${t.title}'!A1`, values: t.values.length ? t.values : [["(খালি)"]] })),
  });
  const ranges = size.flatMap(({ t, rows, cols }) => {
    const g = grid.get(t.title);
    const out = [];
    if (g.rows > rows) out.push(`'${t.title}'!A${rows + 1}:${colName(g.cols)}${g.rows}`);
    if (g.cols > cols) out.push(`'${t.title}'!${colName(cols + 1)}1:${colName(g.cols)}${rows}`);
    return out;
  });
  if (ranges.length) await call(`/${sheetIdOf()}/values:batchClear`, "POST", { ranges });

  const requests = [];
  for (const t of tables) {
    const cols = t.values[0]?.length || 1;
    const sig = `${t.title}:${cols}:${t.values.length}`;
    if (full || !formatted.has(sig)) {
      requests.push(...formatTab(tabs.get(t.title), cols, t.values.length));
      formatted.add(sig);
    }
  }
  if (full || !formatted.has(INDEX)) {
    const ix = tabs.get(INDEX);
    requests.push(
      { updateSheetProperties: { properties: { sheetId: ix, index: 0 }, fields: "index" } },
      { updateSheetProperties: { properties: { sheetId: tabs.get(JOURNAL), index: 1 }, fields: "index" } },
      { repeatCell: { range: { sheetId: ix, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 14 } } }, fields: "userEnteredFormat.textFormat" } },
      { repeatCell: { range: { sheetId: ix, startRowIndex: 4, endRowIndex: 5, startColumnIndex: 0, endColumnIndex: 4 }, cell: HEADER, fields: "userEnteredFormat(textFormat,backgroundColor)" } },
      { updateDimensionProperties: { range: { sheetId: ix, dimension: "COLUMNS", startIndex: 0, endIndex: 1 }, properties: { pixelSize: 260 }, fields: "pixelSize" } },
      { updateDimensionProperties: { range: { sheetId: ix, dimension: "COLUMNS", startIndex: 1, endIndex: 4 }, properties: { pixelSize: 160 }, fields: "pixelSize" } },
    );
    // পুরনো খালি "Sheet1" থাকলে লুকানো হয় (মোছা হয় না)
    for (const old of ["Sheet1", "শীট1"]) if (tabs.has(old)) requests.push({ updateSheetProperties: { properties: { sheetId: tabs.get(old), hidden: true }, fields: "hidden" } });
    formatted.add(INDEX);
  }
  if (requests.length) await call(`/${sheetIdOf()}:batchUpdate`, "POST", { requests });
  return { at, tabs: tables.map(({ key, title, rows, truncated }) => ({ collection: key.replace(/^rbcDatabase\./, ""), title, rows, truncated })) };
}

// ---------- শিট থেকে পড়া (ডাটাবেজ বন্ধ থাকলে শুধু দেখার জন্য) ----------
const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
/** শিটের এক ঘর থেকে আবার মান: JSON লেখা হলে বস্তু/তালিকা, ঢাকা-সময়ের তারিখ-সময় হলে Date, বাকিগুলো যেমন আছে। */
const uncell = (v) => {
  if (typeof v !== "string") return v;
  if (v === "") return undefined;
  if ((v[0] === "{" && v.endsWith("}")) || (v[0] === "[" && v.endsWith("]"))) {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  if (STAMP.test(v)) {
    const d = new Date(`${v.replace(" ", "T")}+06:00`);
    return Number.isNaN(d.getTime()) ? v : d;
  }
  return v;
};
const toDocs = (values = []) => {
  const [head = [], ...rows] = values;
  if (!head.length || head[0] === "(খালি)") return [];
  return rows.map((r) => {
    const d = {};
    head.forEach((k, i) => {
      const v = uncell(r[i]);
      if (v !== undefined && k) d[k] = v;
    });
    return d;
  });
};
const SAVED_AT = /সর্বশেষ হালনাগাদ: (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/;
/**
 * কয়েকটি কালেকশন শিট থেকে পড়া: { at (শিট শেষ কবে হালনাগাদ), docs: { name: [...] } }।
 * names: "rbcDatabase"-এর কালেকশনের নাম (যেমন "fundEntries")।
 */
async function readCollections(names) {
  const ranges = [`'${INDEX}'!A2`, ...names.map((n) => `'${tabTitle(n)}'`)];
  const q = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join("&");
  const j = await call(`/${sheetIdOf()}/values:batchGet?${q}&valueRenderOption=UNFORMATTED_VALUE&majorDimension=ROWS`);
  const vr = j.valueRanges || [];
  const stamp = String(vr[0]?.values?.[0]?.[0] || "").match(SAVED_AT);
  const docs = {};
  names.forEach((n, i) => {
    docs[n] = toDocs(vr[i + 1]?.values || []);
  });
  return { at: stamp ? new Date(`${stamp[1].replace(" ", "T")}+06:00`) : null, docs };
}

let journalReady = false;
/** পরিবর্তনের খাতায় নতুন লাইন যোগ (সবচেয়ে নিচে)। */
async function appendJournal(rows) {
  if (!rows.length) return;
  await ensureTabs([JOURNAL]);
  const range = (r) => encodeURIComponent(`'${JOURNAL}'!${r}`);
  if (!journalReady) {
    const head = await call(`/${sheetIdOf()}/values/${range("A1:G1")}`);
    if (!head.values?.length) {
      await call(`/${sheetIdOf()}/values/${range("A1")}?valueInputOption=RAW`, "PUT", { values: [JOURNAL_HEAD] });
      const id = tabs.get(JOURNAL);
      await call(`/${sheetIdOf()}:batchUpdate`, "POST", {
        requests: [
          { updateSheetProperties: { properties: { sheetId: id, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount" } },
          { repeatCell: { range: { sheetId: id, startRowIndex: 0, endRowIndex: 1 }, cell: HEADER, fields: "userEnteredFormat(textFormat,backgroundColor)" } },
          { updateDimensionProperties: { range: { sheetId: id, dimension: "COLUMNS", startIndex: 0, endIndex: 7 }, properties: { pixelSize: 170 }, fields: "pixelSize" } },
        ],
      });
    }
    journalReady = true;
  }
  await call(`/${sheetIdOf()}/values/${range("A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, "POST", { values: rows });
}

/** পুরো ব্যাকআপ (সব কালেকশন)। ফেরত দেয় { at, sheetUrl, tabs }। */
async function backupToSheets() {
  if (!readKey()) throw Object.assign(new Error("Google-এর service account চাবি পাওয়া যায়নি"), { status: 503 });
  const r = await writeCollections(null, { full: true });
  return { ...r, sheetUrl: sheetUrl() };
}

module.exports = { backupToSheets, writeCollections, readCollections, toDocs, uncell, appendJournal, allKeys, enabled, readKey, sheetUrl, titleOf, toTable, cell, when, SKIP, DATABASES };
