#!/usr/bin/env node
/*
 * Test the Slack integration on its own, without going through the app.
 *
 *   vercel env pull                      # once, to fetch the tokens locally
 *   npm run test:slack                   # read-only checks
 *   npm run test:slack -- you@joinindexed.com        # also reads your status
 *   npm run test:slack -- you@joinindexed.com --set  # sets OOO, then clears it
 *
 * Nothing is printed that could expose a token. The --set run changes your
 * real Slack status for a few seconds so you can watch it happen, then puts
 * it back exactly as it was.
 */
import { readFile } from "node:fs/promises";

const args = process.argv.slice(2);
const email = args.find(a => a.includes("@"));
const doSet = args.includes("--set");

/* Load SLACK_BOT_TOKEN from the environment, or from the .env.local that
   `vercel env pull` writes. */
async function botToken() {
  if (process.env.SLACK_BOT_TOKEN) return process.env.SLACK_BOT_TOKEN;
  try {
    const env = await readFile(".env.local", "utf8");
    const line = env.split("\n").find(l => l.startsWith("SLACK_BOT_TOKEN="));
    if (line) return line.slice("SLACK_BOT_TOKEN=".length).trim().replace(/^["']|["']$/g, "");
  } catch { /* no .env.local */ }
  return null;
}

const TOKEN = await botToken();
if (!TOKEN) {
  console.error("\nNo SLACK_BOT_TOKEN found.\n");
  console.error("Run this first, then try again:\n");
  console.error("  vercel env pull\n");
  process.exit(1);
}

const USER_TOKEN = process.env.SLACK_USER_TOKEN || await (async () => {
  try {
    const env = await readFile(".env.local", "utf8");
    const line = env.split("\n").find(l => l.startsWith("SLACK_USER_TOKEN="));
    return line ? line.slice("SLACK_USER_TOKEN=".length).trim().replace(/^["']|["']$/g, "") : null;
  } catch { return null; }
})();

const call = async (method, body, token = TOKEN) => {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json; charset=utf-8" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return res.json();
};

const pass = (l, d = "") => console.log(`  PASS  ${l}${d ? ` — ${d}` : ""}`);
const fail = (l, fix) => { console.log(`  FAIL  ${l}`); if (fix) console.log(`        → ${fix}`); failures++; };
const info = (l, d = "") => console.log(`  ..    ${l}${d ? ` — ${d}` : ""}`);
let failures = 0;

console.log("\nIndexed LMS — Slack check\n" + "=".repeat(46));

/* 1 ─ Does the token work at all? */
console.log("\n1. Bot token");
const auth = await call("auth.test");
if (!auth.ok) { fail(`token rejected: ${auth.error}`, "Check SLACK_BOT_TOKEN in Vercel."); process.exit(1); }

/* A bot token identifies a bot; a user token identifies a person. Mixing them
   up produces a cascade of confusing "missing scope" errors, so say plainly
   which one is in the box. */
if (!auth.bot_id) {
  fail(
    `SLACK_BOT_TOKEN holds a USER token — it is signed in as "${auth.user}", a person`,
    "You've pasted the xoxp- token over the bot one. They are two different tokens:\n" +
    "          SLACK_BOT_TOKEN  = xoxb-...  (Bot User OAuth Token)\n" +
    "          SLACK_USER_TOKEN = xoxp-...  (User OAuth Token)\n" +
    "        Both are on the same Slack OAuth & Permissions page."
  );
  console.log("\nNothing else can be checked until the bot token is put back.\n");
  process.exit(1);
}
pass(`connected to ${auth.team}`, `as ${auth.user}`);

/* 2 ─ Scopes. The app needs four; the LMS fails quietly without them. */
console.log("\n2. Scopes");
const granted = new Set();
try {
  const res = await fetch("https://slack.com/api/auth.test", { headers: { Authorization: `Bearer ${TOKEN}` } });
  (res.headers.get("x-oauth-scopes") || "").split(",").map(s => s.trim()).filter(Boolean).forEach(s => granted.add(s));
} catch { /* header not always present */ }

/* The bot token covers messaging and identity. Setting someone's status is
   NOT on this list: users.profile.set refuses bot tokens outright
   (not_allowed_token_type), so it needs a user token — see section 5. */
const NEEDED = [
  ["chat:write", "sending DMs"],
  ["users:read", "finding people"],
  ["users:read.email", "identifying who clicked Approve"],
];
if (granted.size) {
  for (const [scope, why] of NEEDED) {
    if (granted.has(scope)) pass(scope, why);
    else fail(`${scope} is missing — needed for ${why}`, "Slack app → OAuth & Permissions → Bot Token Scopes, then reinstall.");
  }
} else {
  console.log("  ..    couldn't read the scope list; the checks below will show what works");
}

/* 3 ─ Can it find a person? */
if (!email) {
  console.log("\nPass your work email to go further, e.g.:");
  console.log("  npm run test:slack -- you@joinindexed.com\n");
  process.exit(failures ? 1 : 0);
}

console.log(`\n3. Finding ${email}`);
const lookup = await call(`users.lookupByEmail?email=${encodeURIComponent(email)}`);
if (!lookup.ok) {
  fail(`couldn't find that email: ${lookup.error}`,
    lookup.error === "missing_scope"
      ? "Add users:read.email to the bot scopes and reinstall the app."
      : "Check the address matches the one on their Slack account.");
  process.exit(1);
}
const userId = lookup.user.id;
pass("found them", `Slack id ${userId}`);

/* 4 ─ Read the current status. */
console.log("\n4. Current Slack status");
const before = await call(`users.profile.get?user=${userId}`, null, USER_TOKEN || TOKEN);
if (!before.ok) {
  // Only this script reads a profile — the LMS never does. Optional, so it is
  // reported but not counted as a failure.
  info(`can't read the current status (${before.error})`,
       "optional: add users.profile:read to the bot scopes if you want it shown here");
}
else {
  const { status_text, status_emoji, status_expiration } = before.profile;
  pass("read it", status_text ? `"${status_emoji} ${status_text}"` : "(no status set)");
  if (status_expiration) console.log(`        expires ${new Date(status_expiration * 1000).toLocaleString("en-GB")}`);
}

/* 5 ─ Set it, show it, put it back. */
if (!doSet) {
  console.log("\nTo watch the out-of-office status actually being set and cleared:");
  console.log(`  npm run test:slack -- ${email} --set\n`);
  process.exit(failures ? 1 : 0);
}

console.log("\n5. Setting an out-of-office status");

if (!USER_TOKEN) {
  fail(
    "no SLACK_USER_TOKEN — a bot token cannot set anyone's status",
    "users.profile.set refuses bot tokens (not_allowed_token_type). It needs a user\n" +
    "        token (xoxp-) with users.profile:write. See the notes at the top of this file."
  );
} else {
  const original = before.ok ? before.profile : {};
  const endDate = new Date(Date.now() + 3 * 86400000).toLocaleDateString("en-CA");
  const expiry = Math.floor(new Date(`${endDate}T23:59:59Z`).getTime() / 1000);

  const set = await call("users.profile.set", {
    user: userId,
    profile: {
      status_text: `Out of office – back ${new Date(`${endDate}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`,
      status_emoji: ":palm_tree:",
      status_expiration: expiry,
    },
  }, USER_TOKEN);

  if (!set.ok) {
    const fixes = {
      not_allowed_token_type: "That token is not a user token. It must start with xoxp-.",
      not_admin: "Setting someone else's status needs an admin's user token.",
      cannot_update_admin_user: "Changing an admin's status needs an owner's token; an owner's needs the primary owner's.",
      missing_scope: "Add users.profile:write under USER Token Scopes, then reinstall.",
      paid_only: "Slack only allows setting other people's profiles on a paid plan.",
    };
    fail(`couldn't set the status: ${set.error}`, fixes[set.error] || "Check the token and workspace plan.");
  } else {
    pass("status set", "look at Slack now — it should show a palm tree");
    console.log("\n  Waiting 15 seconds so you can see it…");
    await new Promise(r => setTimeout(r, 15000));
    const restore = await call("users.profile.set", {
      user: userId,
      profile: {
        status_text: original.status_text || "",
        status_emoji: original.status_emoji || "",
        status_expiration: original.status_expiration || 0,
      },
    }, USER_TOKEN);
    if (restore.ok) pass("put your status back", original.status_text ? `"${original.status_text}"` : "cleared");
    else fail(`couldn't restore your status: ${restore.error}`, "Set it back by hand in Slack.");
  }
}

console.log("\n" + "=".repeat(46));
console.log(failures === 0 ? "\nSlack is working.\n" : `\n${failures} problem(s) — see the arrows above.\n`);
process.exit(failures ? 1 : 0);
