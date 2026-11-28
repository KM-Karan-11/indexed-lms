#!/usr/bin/env node
/*
 * Export the LMS data to a timestamped folder.
 *
 *   LMS_BOT_EMAIL=... LMS_BOT_PASSWORD=... npm run backup
 *
 * Covers users, requests and settings. It does NOT cover the private
 * personal-details subcollections: the security rules let only the person
 * themselves and admins read those, and the bot is deliberately not an admin.
 * That is the privacy guarantee working as intended, not a bug.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { signInAsBot, listDocs } from "./lms-api.mjs";

const COLLECTIONS = ["users", "requests", "settings"];

async function backup(outputRoot = "./backups") {
  const token = await signInAsBot();

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = path.resolve(outputRoot, stamp);
  await mkdir(dir, { recursive: true });

  const manifest = { takenAt: new Date().toISOString(), collections: {}, excludes: ["users/*/private/*"] };

  for (const name of COLLECTIONS) {
    const docs = await listDocs(name, token);
    await writeFile(path.join(dir, `${name}.json`), JSON.stringify(docs, null, 2));
    manifest.collections[name] = docs.length;
    console.log(`  ${name}: ${docs.length} document${docs.length === 1 ? "" : "s"}`);
  }

  await writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`\nBackup written to ${dir}`);
  console.log("Personal details (users/*/private) are not included — by design.");
  return dir;
}

backup(process.argv[2]).catch(err => {
  console.error("\nBackup failed:", err.message);
  process.exit(1);
});
