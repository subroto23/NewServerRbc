/**
 * পুরো ডাটাবেজের কপি নিজের কম্পিউটারে (ছবি ও বড় লেখাসহ, কিছুই ছাঁটা হয় না)।
 *
 *   npm run backup:full                  -> backups/<তারিখ-সময়>/ ফোল্ডারে
 *   npm run backup:full -- D:/rbc-backup  -> অন্য ফোল্ডারে
 *
 * শুধু পড়ে, ডাটাবেজে কিছু বদলায় না। .env-এ MONGODB_ATLAS_URL থাকতে হবে।
 * ফোল্ডারটিতে সদস্যদের ব্যক্তিগত তথ্য থাকে: কাউকে পাঠাবেন না, GitHub-এ তুলবেন না।
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { BSON } = require("mongodb");
const { client } = require("../src/Dbconfig/DatabaseConfig");

const DATABASES = ["rbcDatabase", "villagePeople", "googleMeetLink"];
const SKIP = new Set(["presentSessions"]); // টিভির ক্ষণস্থায়ী সংযোগ

async function backup(root = path.join(__dirname, "..", "backups")) {
  const dir = path.join(root, new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const manifest = { at: new Date().toISOString(), collections: [] };
  for (const db of DATABASES) {
    const cols = await client.db(db).listCollections({}, { nameOnly: true }).toArray();
    for (const { name } of cols) {
      if (name.startsWith("system.") || SKIP.has(name)) continue;
      const file = `${db}.${name}.jsonl.gz`;
      let count = 0;
      const lines = async function* () {
        for await (const doc of client.db(db).collection(name).find({})) {
          count++;
          yield `${BSON.EJSON.stringify(doc, { relaxed: false })}\n`;
        }
      };
      await pipeline(Readable.from(lines()), zlib.createGzip(), fs.createWriteStream(path.join(dir, file)));
      manifest.collections.push({ db, name, file, count });
      console.log(`${db}.${name}: ${count}`);
    }
  }
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  return { dir, manifest };
}

module.exports = { backup };
if (require.main === module) {
  backup(process.argv[2])
    .then(({ dir }) => console.log(`\nব্যাকআপ শেষ: ${dir}`))
    .catch((e) => { console.error("ব্যাকআপ হয়নি:", e.message); process.exitCode = 1; })
    .finally(() => client.close());
}
