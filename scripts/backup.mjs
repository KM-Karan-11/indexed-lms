#!/usr/bin/env node
/*
 * Full Firestore export to a timestamped folder.
 *
 *   FIREBASE_SERVICE_ACCOUNT=... node scripts/backup.mjs [outputDir]
 *
 * Writes one JSON file per collection plus a manifest. Run it before anything
 * that changes shape — scripts/migrate.mjs calls it automatically.
 */
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const COLLECTIONS = ["users", "requests", "settings"];

function credentials() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    console.error("FIREBASE_SERVICE_ACCOUNT is not set.");
    console.error("Get it from Firebase console → Project settings → Service accounts → Generate new private key.");
    process.exit(1);
  }
  const json = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  const parsed = JSON.parse(json);
  if (parsed.private_key) parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
  return parsed;
}

export async function backup(outputRoot = "./backups") {
  if (!getApps().length) initializeApp({ credential: cert(credentials()) });
  const db = getFirestore();

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = path.resolve(outputRoot, stamp);
  await mkdir(dir, { recursive: true });

  const manifest = { takenAt: new Date().toISOString(), collections: {} };

  for (const name of COLLECTIONS) {
    const snap = await db.collection(name).get();
    const docs = [];

    for (const d of snap.docs) {
      const entry = { id: d.id, data: d.data(), subcollections: {} };
      // Private details live in a subcollection; a backup that misses them is no backup.
      for (const sub of await d.ref.listCollections()) {
        const subSnap = await sub.get();
        entry.subcollections[sub.id] = subSnap.docs.map(s => ({ id: s.id, data: s.data() }));
      }
      docs.push(entry);
    }

    await writeFile(path.join(dir, `${name}.json`), JSON.stringify(docs, null, 2));
    manifest.collections[name] = docs.length;
    console.log(`  ${name}: ${docs.length} document${docs.length === 1 ? "" : "s"}`);
  }

  await writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`\nBackup written to ${dir}`);
  return dir;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  backup(process.argv[2]).catch(err => {
    console.error("Backup failed:", err.message);
    process.exit(1);
  });
}
