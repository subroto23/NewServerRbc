/**
 * backup-full.js-এর কপি থেকে হারানো তথ্য ফেরানো।
 *
 *   npm run restore:full -- backups/2027-01-01-10-00-00           -> শুধু দেখায় কী কী ফিরবে
 *   npm run restore:full -- backups/2027-01-01-10-00-00 --apply   -> সত্যিই ফেরায়
 *
 * যা ডাটাবেজে নেই শুধু তা-ই যোগ হয়। যা আছে তার ওপর লেখা হয় না, কিছু মোছাও হয় না।
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const readline = require("readline");
const { BSON } = require("mongodb");
const { client } = require("../src/Dbconfig/DatabaseConfig");

async function restore(dir, { apply = false } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const out = [];
  for (const { db, name, file, count } of manifest.collections) {
    const col = client.db(db).collection(name);
    const row = { name: `${db}.${name}`, inBackup: count, missing: 0, restored: 0, failed: 0 };
    const flush = async (docs) => {
      if (!docs.length) return;
      const have = new Set((await col.find({ _id: { $in: docs.map((d) => d._id) } }, { projection: { _id: 1 } }).toArray()).map((d) => String(d._id)));
      const missing = docs.filter((d) => !have.has(String(d._id)));
      row.missing += missing.length;
      if (!apply || !missing.length) return;
      try {
        row.restored += (await col.insertMany(missing, { ordered: false })).insertedCount;
      } catch (e) {
        // যেমন একই ইউজারনেম এখন অন্য কারো: সেটি বাদ দিয়ে বাকিগুলো ফেরে
        if (e.code !== 11000) throw e;
        const n = e.result?.insertedCount || 0;
        row.restored += n;
        row.failed += missing.length - n;
      }
    };
    let batch = [];
    for await (const line of readline.createInterface({ input: fs.createReadStream(path.join(dir, file)).pipe(zlib.createGunzip()), crlfDelay: Infinity })) {
      if (!line) continue;
      batch.push(BSON.EJSON.parse(line, { relaxed: false }));
      if (batch.length === 50) { await flush(batch); batch = []; }
    }
    await flush(batch);
    out.push(row);
  }
  return out;
}

module.exports = { restore };
if (require.main === module) {
  const dir = process.argv[2];
  const apply = process.argv.includes("--apply");
  if (!dir || dir.startsWith("--")) {
    console.error("ব্যাকআপের ফোল্ডার দিন: npm run restore:full -- backups/<ফোল্ডার> [--apply]");
    process.exit(1);
  }
  restore(dir, { apply })
    .then((rows) => {
      console.table(rows);
      if (!apply) console.log("কিছু বদলানো হয়নি। ফেরাতে শেষে --apply লিখুন।");
    })
    .catch((e) => { console.error("ফেরানো যায়নি:", e.message); process.exitCode = 1; })
    .finally(() => client.close());
}
