// পুরো ডাটাবেজ (পুরনো সব তথ্যসহ) এখনই Google Sheet-এ: `npm run backup:sheets`
require("dotenv").config({ path: ".env.local" });
require("dotenv").config();
const { client } = require("../src/Dbconfig/DatabaseConfig");
const mirror = require("../src/modules/backup/mirror");

(async () => {
  mirror.install(client);
  await client.connect();
  const r = await mirror.fullNow();
  console.log(`ব্যাকআপ হয়েছে: ${r.tabs.length}টি ট্যাব, মোট ${r.tabs.reduce((a, t) => a + t.rows, 0)} সারি`);
  console.log(r.sheetUrl);
  await client.close();
})().catch(async (e) => {
  console.error("ব্যাকআপ হয়নি:", e.message);
  await client.close().catch(() => {});
  process.exit(1);
});
