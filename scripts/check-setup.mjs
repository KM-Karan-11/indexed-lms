#!/usr/bin/env node
/*
 * Tells you whether Indexed LMS is set up correctly, one check at a time.
 *
 *   LMS_BOT_EMAIL=... LMS_BOT_PASSWORD=... npm run check
 *
 * Reads only — nothing here changes your data.
 */
import { signInAsBot, listDocs, anonymousReadWorks } from "./lms-api.mjs";

let failures = 0;
const pass = (l, d = "") => console.log(`  PASS  ${l}${d ? ` — ${d}` : ""}`);
const fail = (l, fix) => { console.log(`  FAIL  ${l}`); console.log(`        → ${fix}`); failures++; };
const info = (l, d = "") => console.log(`  ..    ${l}${d ? ` — ${d}` : ""}`);

console.log("\nIndexed LMS — setup check\n" + "=".repeat(46));

/* 1 ─ Is the database still open to the world? */
console.log("\n1. Database exposure");
const open = await anonymousReadWorks();
if (open === true) {
  fail(
    "anyone on the internet can still read your data",
    "Publish the rules: Firebase console → Firestore → Rules → paste firestore.rules → Publish"
  );
} else if (open === false) {
  pass("anonymous reads are refused");
} else {
  info("couldn't test anonymous access");
}

/* 2 ─ The Slack bot account */
console.log("\n2. Slack bot account");
let token;
try {
  token = await signInAsBot();
  pass("bot can sign in");
} catch (err) {
  fail(err.message.split("\n")[0], err.message.split("\n").slice(1).join("\n").trim() || "Check LMS_BOT_EMAIL / LMS_BOT_PASSWORD.");
  console.log("\nCan't check anything else without the bot.\n");
  process.exit(1);
}

/* 3 ─ Can it reach the data? */
console.log("\n3. Data access");
let users = [];
try {
  users = await listDocs("users", token);
  pass("bot can read the roster", `${users.length} people`);
} catch (err) {
  fail(`bot cannot read data: ${err.message}`, "Check firestore.rules has been published with the bot's email.");
}

/* 4 ─ Has the in-app setup been run? */
console.log("\n4. Data cleanup");
const withPassword = users.filter(u => "password" in u);
const withProfile = users.filter(u => u.profile && Object.keys(u.profile).length);
if (withPassword.length) {
  fail(`${withPassword.length} user(s) still have a stored password`, "Sign in as an admin → Admin page → Finish setup → Run setup");
} else if (users.length) {
  pass("no stored passwords remain");
}
if (withProfile.length) {
  info(`${withProfile.length} user(s) still carry the old profile blob`, "the same Finish setup button moves these");
} else if (users.length) {
  pass("personal details are in restricted storage");
}

/* 5 ─ Settings */
console.log("\n5. Settings");
try {
  const settings = await listDocs("settings", token);
  const main = settings.find(s => s.id === "main") || {};
  // The policy moved from per-type allowances to a single accrual rate.
  if (main.accrualPerMonth !== undefined) {
    pass(
      "leave policy set",
      `${main.accrualPerMonth}/month, ${main.annualEntitlement} a year, from ${main.policyStartDate}`
    );
  } else {
    fail("no leave policy set", "Admin page → Leave policy");
  }
  if (main.entitlements !== undefined) {
    info("the old per-type allowances are still stored", "harmless, but Finish setup will clear them");
  }
  if (Array.isArray(main.admins) && main.admins.length) {
    pass("admin list recorded for the rules", `${main.admins.length} admin(s)`);
  } else {
    fail("no admin list — admins can't make changes", "Admin page → Finish setup → Run setup");
  }
} catch (err) {
  fail(`couldn't read settings: ${err.message}`, "Check the rules are published.");
}

/* 6 ─ Who can sign in */
console.log("\n6. Who can sign in");
const allowed = (process.env.ALLOWED_EMAIL_DOMAINS || "joinindexed.com").split(",").map(d => d.trim().toLowerCase());
info("allowed domains", allowed.join(", "));
const blocked = users.filter(u => u.email && !allowed.includes(u.email.split("@")[1]?.toLowerCase()));
if (blocked.length) info(`${blocked.length} roster member(s) cannot sign in`, blocked.map(u => u.email).join(", "));
else if (users.length) pass("every roster member is on an allowed domain");

console.log("\n" + "=".repeat(46));
console.log(failures === 0 ? "\nAll clear.\n" : `\n${failures} thing${failures === 1 ? "" : "s"} still to do — see the arrows above.\n`);
process.exit(failures === 0 ? 0 : 1);
