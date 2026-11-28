#!/usr/bin/env node
/*
 * Migrate Indexed LMS v1 → v2.
 *
 *   node scripts/migrate.mjs            # dry run — prints the plan, changes nothing
 *   node scripts/migrate.mjs --apply    # takes a backup, then writes
 *
 * What it does to each user document:
 *   · deletes `password` and `mustChangePassword`      (Google sign-in now)
 *   · lifts jobTitle / department / photo out of `profile` to the top level
 *   · moves personal details into users/{id}/private/details, which only the
 *     person and admins can read
 *   · lowercases `email` so server-side lookups match reliably
 *   · marks everyone `active: true`
 *
 * And seeds default leave entitlements into settings/main if absent.
 *
 * Requests are left completely untouched.
 */
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { backup } from "./backup.mjs";

const APPLY = process.argv.includes("--apply");

const PRIVATE_FIELDS = ["birthdate", "mobile", "city", "country", "emergencyName", "emergencyRelation", "emergencyPhone", "bio"];
const PUBLIC_FROM_PROFILE = ["jobTitle", "department", "photo"];

const DEFAULT_ENTITLEMENTS = {
  "Personal Leave": 24,
  "Sick Leave": 12,
  "Unpaid Leave": null,
  Others: null,
};

function credentials() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    console.error("FIREBASE_SERVICE_ACCOUNT is not set.");
    process.exit(1);
  }
  const json = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  const parsed = JSON.parse(json);
  if (parsed.private_key) parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
  return parsed;
}

const nonEmpty = obj =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

async function main() {
  console.log(APPLY ? "MIGRATING (writes enabled)\n" : "DRY RUN — nothing will be written. Add --apply to commit.\n");

  if (!getApps().length) initializeApp({ credential: cert(credentials()) });
  const db = getFirestore();

  if (APPLY) {
    console.log("Taking a backup first…");
    await backup("./backups");
    console.log("");
  }

  const users = await db.collection("users").get();
  console.log(`${users.size} user document${users.size === 1 ? "" : "s"}\n`);

  let hadPassword = 0;
  let movedPrivate = 0;

  for (const snap of users.docs) {
    const data = snap.data();
    const profile = data.profile || {};
    const changes = [];

    const update = {};
    const privateDetails = nonEmpty(Object.fromEntries(PRIVATE_FIELDS.map(f => [f, profile[f]])));

    if ("password" in data) { update.password = FieldValue.delete(); changes.push("drop password"); hadPassword++; }
    if ("mustChangePassword" in data) { update.mustChangePassword = FieldValue.delete(); changes.push("drop mustChangePassword"); }

    PUBLIC_FROM_PROFILE.forEach(field => {
      if (profile[field] && !data[field]) {
        update[field] = profile[field];
        changes.push(`lift ${field}`);
      }
    });

    // The old build split names across profile.firstName / profile.lastName.
    if (!data.name && (profile.firstName || profile.lastName)) {
      update.name = `${profile.firstName || ""} ${profile.lastName || ""}`.trim();
      changes.push("rebuild name");
    }

    if (data.email && data.email !== data.email.toLowerCase()) {
      update.email = data.email.toLowerCase();
      changes.push("lowercase email");
    }

    if (data.active === undefined) { update.active = true; changes.push("set active"); }
    if ("profile" in data) { update.profile = FieldValue.delete(); changes.push("drop profile blob"); }

    if (Object.keys(privateDetails).length) {
      movedPrivate++;
      changes.push(`move ${Object.keys(privateDetails).length} personal field(s) to private/details`);
    }

    if (!changes.length) {
      console.log(`  ${data.email || snap.id}: already up to date`);
      continue;
    }

    console.log(`  ${data.email || snap.id}: ${changes.join(", ")}`);

    if (APPLY) {
      if (Object.keys(privateDetails).length) {
        await snap.ref.collection("private").doc("details").set(privateDetails, { merge: true });
      }
      await snap.ref.update(update);
    }
  }

  // Settings: seed entitlements, leave holidays alone.
  const settingsRef = db.collection("settings").doc("main");
  const settings = await settingsRef.get();
  if (!settings.exists || !settings.data().entitlements) {
    console.log(`\n  settings/main: seed default entitlements (${JSON.stringify(DEFAULT_ENTITLEMENTS)})`);
    if (APPLY) await settingsRef.set({ entitlements: JSON.stringify(DEFAULT_ENTITLEMENTS) }, { merge: true });
  } else {
    console.log("\n  settings/main: entitlements already set");
  }

  console.log(
    `\n${APPLY ? "Done." : "Dry run complete."} ` +
      `${hadPassword} plaintext password${hadPassword === 1 ? "" : "s"} ${APPLY ? "removed" : "would be removed"}, ` +
      `${movedPrivate} profile${movedPrivate === 1 ? "" : "s"} ${APPLY ? "moved" : "would move"} to private storage.`
  );

  if (!APPLY) console.log("\nRe-run with --apply to make these changes.");
  else console.log("\nNext: deploy firestore.rules, then have everyone sign in with Google.");
}

main().catch(err => {
  console.error("\nMigration failed:", err);
  process.exit(1);
});
