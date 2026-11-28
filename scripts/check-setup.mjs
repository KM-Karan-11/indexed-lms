#!/usr/bin/env node
/*
 * Tells you whether Indexed LMS is set up correctly, one check at a time.
 *
 *   FIREBASE_SERVICE_ACCOUNT="..." node scripts/check-setup.mjs
 *
 * Every check prints PASS or FAIL with what to do about it. It only reads —
 * nothing here changes your data.
 */
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const pass = (label, detail = "") => console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ""}`);
const fail = (label, fix) => { console.log(`  FAIL  ${label}`); console.log(`        → ${fix}`); failures++; };
const info = (label, detail) => console.log(`  ..    ${label}${detail ? ` — ${detail}` : ""}`);

let failures = 0;

console.log("\nIndexed LMS — setup check\n" + "=".repeat(46) + "\n");

/* 1 ─ The service account key */
console.log("1. Service account key");
let creds;
try {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("not set");
  const json = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  creds = JSON.parse(json);
  if (creds.private_key) creds.private_key = creds.private_key.replace(/\\n/g, "\n");
  if (!creds.project_id || !creds.private_key) throw new Error("missing fields");
  pass("key found and readable", `project ${creds.project_id}`);
} catch (err) {
  fail(
    `key problem: ${err.message}`,
    "Firebase console → Project settings → Service accounts → Generate new private key, then:\n" +
      '        export FIREBASE_SERVICE_ACCOUNT="$(base64 -i ~/Downloads/your-key.json | tr -d \'\\n\')"'
  );
  console.log("\nCan't continue without the key.\n");
  process.exit(1);
}

initializeApp({ credential: cert(creds) });
const db = getFirestore();
const auth = getAuth();

/* 2 ─ Can we actually reach the project? */
console.log("\n2. Connection");
let users;
try {
  users = await db.collection("users").get();
  pass("connected to Firestore", `${users.size} people on the roster`);
} catch (err) {
  fail(`cannot read Firestore: ${err.message}`, "Check the key belongs to the indexed-lms project.");
  process.exit(1);
}

/* 3 ─ Is Google sign-in switched on? */
console.log("\n3. Google sign-in");
try {
  const config = await auth.projectConfigManager().getProjectConfig();
  info("sign-in providers readable", config.signInConfig ? "" : "(detail unavailable on this plan)");
  pass("Identity Platform reachable");
} catch {
  info("couldn't read provider config automatically", "check it by eye");
  console.log("        → Firebase console → Authentication → Sign-in method → Google should say Enabled");
}

/* 4 ─ Has the migration run? */
console.log("\n4. Data migration");
const withPassword = users.docs.filter(d => "password" in d.data());
const withProfile = users.docs.filter(d => "profile" in d.data());
if (withPassword.length) {
  fail(
    `${withPassword.length} user(s) still have a plaintext password`,
    "Run: node scripts/migrate.mjs --apply"
  );
} else {
  pass("no plaintext passwords remain");
}
if (withProfile.length) {
  info(`${withProfile.length} user(s) still carry the old profile blob`, "the migration will move these");
} else {
  pass("personal details moved to private storage");
}

/* 5 ─ Allowances seeded? */
console.log("\n5. Leave allowances");
const settings = await db.collection("settings").doc("main").get();
if (settings.exists && settings.data().entitlements) {
  const ent = JSON.parse(settings.data().entitlements);
  pass("allowances configured", Object.entries(ent).map(([k, v]) => `${k.split(" ")[0]} ${v ?? "∞"}`).join(", "));
} else {
  fail("no allowances set", "Run the migration, or set them in Admin → Allowances once you're signed in.");
}

/* 6 ─ Who can actually sign in? */
console.log("\n6. Who can sign in");
const allowed = (process.env.ALLOWED_EMAIL_DOMAINS || "joinindexed.com").split(",").map(d => d.trim().toLowerCase());
info("allowed domains", allowed.join(", "));
const blocked = users.docs
  .map(d => d.data())
  .filter(u => u.email && !allowed.includes(u.email.split("@")[1]?.toLowerCase()));
if (blocked.length) {
  info(`${blocked.length} roster member(s) cannot sign in`, blocked.map(u => u.email).join(", "));
} else {
  pass("every roster member is on an allowed domain");
}

/* 7 ─ Are the rules closed? */
console.log("\n7. Database exposure");
const projectId = creds.project_id;
const apiKey = process.env.REACT_APP_FIREBASE_API_KEY || "AIzaSyCWQ_BA24ALVPbRaqSZ1X-Ig7zqzQtf7Zk";
try {
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users?pageSize=1&key=${apiKey}`
  );
  if (res.ok) {
    fail(
      "the database is STILL readable by anyone, with no sign-in",
      "Publish the rules: Firebase console → Firestore → Rules → paste firestore.rules → Publish"
    );
  } else {
    pass("anonymous reads are refused", `HTTP ${res.status}`);
  }
} catch (err) {
  info("couldn't test anonymous access", err.message);
}

/* Summary */
console.log("\n" + "=".repeat(46));
if (failures === 0) {
  console.log("\nAll clear. You're ready to go.\n");
} else {
  console.log(`\n${failures} thing${failures === 1 ? "" : "s"} still to do — see the arrows above.\n`);
  process.exit(1);
}
