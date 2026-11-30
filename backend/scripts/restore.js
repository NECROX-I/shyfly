// Restore from a backup made by `npm run backup` or Admin → Settings → Download backup.
// Usage: npm run restore -- <backup-file.json> [--wipe --yes]
//   (no flags)  puts every record back / updates it — nothing is deleted, existing passwords are kept
//   --wipe      empties each collection in the file first. Needs --yes too, because it deletes data.
const fs = require("fs");
const connect = require("./_db");

// older in-app downloads used these names; the real MongoDB collection names are the ones on the right
const ALIAS = { returns: "returnrequests", messages: "contactmessages" };

(async () => {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) {
    console.error("Usage: npm run restore -- <backup-file.json> [--wipe --yes]");
    process.exit(1);
  }
  const wipe = process.argv.includes("--wipe");
  if (wipe && !process.argv.includes("--yes")) {
    console.error("--wipe deletes the current data first. Add --yes if you are sure.");
    process.exit(1);
  }
  const mongoose = await connect();
  const { EJSON } = mongoose.mongo.BSON;
  const data = EJSON.parse(fs.readFileSync(file, "utf8"));
  for (const [key, docs] of Object.entries(data)) {
    if (key === "meta" || !Array.isArray(docs)) continue;
    const name = ALIAS[key] || key;
    const col = mongoose.connection.db.collection(name);
    if (wipe) await col.deleteMany({});
    if (docs.length) {
      // users: $set keeps the password hash of accounts that still exist (backups from the admin panel have no passwords)
      const ops =
        name === "users"
          ? docs.map(({ _id, ...rest }) => ({ updateOne: { filter: { _id }, update: { $set: rest }, upsert: true } }))
          : docs.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } }));
      await col.bulkWrite(ops, { ordered: false });
    }
    console.log(`  ${name}: ${docs.length} restored`);
  }
  console.log("✅ Restore complete");
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
