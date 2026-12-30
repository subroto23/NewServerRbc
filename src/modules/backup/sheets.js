/**
 * Google Sheet-এ পুরো ডাটাবেজের কপি (ব্যাকআপ)।
 *
 * - প্রতিটি কালেকশন একটি আলাদা ট্যাব; প্রথম ট্যাব "সূচি"-তে কোন ট্যাবে কত সারি, শেষ কবে নেওয়া হলো।
 * - প্রতিবার ট্যাব মুছে নতুন করে লেখা হয়, তাই শিট সবসময় ডাটাবেজের সর্বশেষ অবস্থা দেখায়।
 * - পাসওয়ার্ড, টোকেন বা গোপন কী শিটে যায় না।
 * - ডাটাবেজে কিছু লেখা হয় না, শুধু পড়া হয়।
 *
 * দরকারি env:
 *   GOOGLE_SHEETS_KEY  service account-এর JSON key (পুরো JSON, বা base64 করে)
 *   GOOGLE_SHEET_ID    শিটের আইডি (না দিলে ক্লাবের ব্যাকআপ শিট)
 * শিটটি service account-এর ইমেইলের সাথে Editor হিসেবে শেয়ার করা থাকতে হবে।
 */
const crypto = require("crypto");
const { client } = require("../../Dbconfig/DatabaseConfig");

const DEFAULT_SHEET = "1YzzvljlsTAgptTt1bqBP2BM-pwai-I0AEmEAmhKGlCU";
const API = "https://sheets.googleapis.com/v4/spreadsheets";
const SECRET_FIELD = /pass(word)?|token|secret|otp|hash|salt|fcm|apikey|api_key/i;
const MAX_ROWS = 20000;
const MAX_COLS = 80;
const MAX_CELL = 45000; // Google-এর সীমা ৫০,০০০ অক্ষর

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
  presentSessions: "হাজিরা",
  generatedDocuments: "তৈরি করা নথি",
  auditLogs: "পরিবর্তনের লগ",
  customRoles: "রোল",
  titles: "শিরোনাম",
  banner: "ব্যানার",
  topbanner: "উপরের ব্যানার",
  bottombanner: "নিচের ব্যানার",
};
// সূচিতে আগে আসবে হিসাবের কালেকশন
const ORDER = ["earns", "spend", "dues", "dueTransactions", "cadas", "cadaPayments", "pronamiCampaigns", "monthcada", "fundEvents", "fundEntries", "fundItems", "fundPledges", "users", "auth"];

const readKey = () => {
  const raw = (process.env.GOOGLE_SHEETS_KEY || "").trim();
  if (!raw) return null;
  const text = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  const key = JSON.parse(text);
  if (!key.client_email || !key.private_key) throw new Error("GOOGLE_SHEETS_KEY-এ client_email / private_key নেই");
  return { email: key.client_email, privateKey: key.private_key.replace(/\\n/g, "\n") };
};

/** service account দিয়ে এক ঘণ্টার access token। */
const accessToken = async ({ email, privateKey }) => {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "RS256", typ: "JWT" });
  const body = b64({ iss: email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKey).toString("base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${body}.${sig}` }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google login failed: ${j.error_description || j.error || r.status}`);
  return j.access_token;
};

const google = (token) => async (path, method = "GET", body) => {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google Sheets ${r.status}: ${j.error?.message || "error"}`);
  return j;
};

const dhaka = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const when = (d) => dhaka.format(d).replace(",", "");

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
const clean = (v) => {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === "object" && !(v instanceof Date) && !v._bsontype) {
    return Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET_FIELD.test(k)).map(([k, x]) => [k, clean(x)]));
  }
  if (v?._bsontype) return String(v);
  return v;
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

/**
 * পুরো ব্যাকআপ চালায়। ফেরত দেয় { sheetUrl, tabs: [{collection, title, rows, truncated}] }।
 */
async function backupToSheets({ sheetId = process.env.GOOGLE_SHEET_ID || DEFAULT_SHEET } = {}) {
  const key = readKey();
  if (!key) throw Object.assign(new Error("GOOGLE_SHEETS_KEY সেট করা নেই"), { status: 503 });
  const call = google(await accessToken(key));
  const db = client.db("rbcDatabase");

  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith("system."));
  names.sort((a, b) => {
    const ia = ORDER.indexOf(a);
    const ib = ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });

  const tables = [];
  for (const name of names) {
    const col = db.collection(name);
    const [docs, count] = await Promise.all([col.find({}).sort({ _id: -1 }).limit(MAX_ROWS).toArray(), col.estimatedDocumentCount()]);
    tables.push({ name, title: tabTitle(name), values: toTable(docs), rows: docs.length, truncated: count > docs.length });
  }

  // ট্যাব তৈরি (যেগুলো নেই)
  const meta = await call(`/${sheetId}?fields=sheets.properties`);
  const existing = new Map(meta.sheets.map((s) => [s.properties.title, s.properties.sheetId]));
  const INDEX = "সূচি";
  const wanted = [INDEX, ...tables.map((t) => t.title)];
  const add = wanted.filter((t) => !existing.has(t)).map((title) => ({ addSheet: { properties: { title } } }));
  if (add.length) {
    const r = await call(`/${sheetId}:batchUpdate`, "POST", { requests: add });
    for (const rep of r.replies) if (rep.addSheet) existing.set(rep.addSheet.properties.title, rep.addSheet.properties.sheetId);
  }

  const at = new Date();
  const index = [
    ["রূপসী বাংলা ক্লাব — ডাটাবেজের ব্যাকআপ"],
    [`সর্বশেষ নেওয়া: ${when(at)} (ঢাকা সময়)`],
    ["প্রতিবার পুরো তথ্য নতুন করে লেখা হয়। পাসওয়ার্ড ও গোপন কী রাখা হয় না।"],
    [],
    ["ট্যাব", "কালেকশন", "সারি", "মন্তব্য"],
    ...tables.map((t) => [t.title, t.name, t.rows, t.truncated ? `সর্বশেষ ${MAX_ROWS}টি সারি` : ""]),
  ];

  // আগের লেখা মুছে নতুন লেখা
  const all = [{ title: INDEX, values: index }, ...tables];
  await call(`/${sheetId}/values:batchClear`, "POST", { ranges: all.map((t) => `'${t.title}'`) });
  await call(`/${sheetId}/values:batchUpdate`, "POST", {
    valueInputOption: "RAW",
    data: all.map((t) => ({ range: `'${t.title}'!A1`, values: t.values.length ? t.values : [["(খালি)"]] })),
  });

  // সাজানো: হেডার মোটা ও রঙিন, প্রথম সারি আটকানো, ফিল্টার, কলাম চওড়া
  const header = { userEnteredFormat: { textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } }, backgroundColor: { red: 0.13, green: 0.36, blue: 0.27 } } };
  const requests = [];
  for (const t of tables) {
    const id = existing.get(t.title);
    const cols = t.values[0]?.length || 1;
    requests.push(
      { updateSheetProperties: { properties: { sheetId: id, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount" } },
      { repeatCell: { range: { sheetId: id, startRowIndex: 0, endRowIndex: 1 }, cell: header, fields: "userEnteredFormat(textFormat,backgroundColor)" } },
      { setBasicFilter: { filter: { range: { sheetId: id, startRowIndex: 0, endRowIndex: t.values.length, startColumnIndex: 0, endColumnIndex: cols } } } },
      { updateDimensionProperties: { range: { sheetId: id, dimension: "COLUMNS", startIndex: 0, endIndex: cols }, properties: { pixelSize: 160 }, fields: "pixelSize" } },
    );
  }
  const ix = existing.get(INDEX);
  requests.push(
    { updateSheetProperties: { properties: { sheetId: ix, index: 0 }, fields: "index" } },
    { repeatCell: { range: { sheetId: ix, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true, fontSize: 14 } } }, fields: "userEnteredFormat.textFormat" } },
    { repeatCell: { range: { sheetId: ix, startRowIndex: 4, endRowIndex: 5, startColumnIndex: 0, endColumnIndex: 4 }, cell: header, fields: "userEnteredFormat(textFormat,backgroundColor)" } },
    { updateDimensionProperties: { range: { sheetId: ix, dimension: "COLUMNS", startIndex: 0, endIndex: 1 }, properties: { pixelSize: 260 }, fields: "pixelSize" } },
    { updateDimensionProperties: { range: { sheetId: ix, dimension: "COLUMNS", startIndex: 1, endIndex: 4 }, properties: { pixelSize: 160 }, fields: "pixelSize" } },
  );
  // পুরনো খালি "Sheet1" থাকলে লুকানো হয় (মোছা হয় না)
  for (const old of ["Sheet1", "শীট1"]) if (existing.has(old) && !wanted.includes(old)) requests.push({ updateSheetProperties: { properties: { sheetId: existing.get(old), hidden: true }, fields: "hidden" } });
  await call(`/${sheetId}:batchUpdate`, "POST", { requests });

  return {
    at,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`,
    tabs: tables.map(({ name, title, rows, truncated }) => ({ collection: name, title, rows, truncated })),
  };
}

module.exports = { backupToSheets, toTable, cell };
