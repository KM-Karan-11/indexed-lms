# Indexed LMS

Leave management for the Indexed team. React + Firestore on Vercel, with Slack
approvals and email notifications. Brand shared with Indexed Pulse — near-black
canvas, teal accent, Barlow.

---

## ⚠️ Read this first

Before this rebuild, the Firestore database was readable **by anyone on the
internet with no authentication at all**. Every user document carried a
plaintext `password`, alongside mobile numbers, birthdates and emergency
contacts.

**Treat all ten of those passwords as public.** Anyone who reused their LMS
password elsewhere should change it there. Deleting the fields doesn't
un-expose what was already readable.

---

## No service account, anywhere

The joinindexed.com Google Cloud organisation forbids creating service account
keys (`iam.disableServiceAccountKeyCreation`). That's a good policy, so nothing
here needs one:

- **People** sign in with Google. Firebase signs their ID token; the security
  rules read `request.auth.token.email` straight off it. Nothing to mint.
- **The server** verifies those tokens against Google's **public** keys
  (`api/_lib/fire.js`). Public keys, no secret.
- **Slack button clicks** carry no human identity, so they're made by the
  **LMS bot** — an ordinary Firebase Auth account whose entire reach is written
  out in `firestore.rules`: flip one pending request to approved or rejected,
  and nothing else, anywhere.

The difference matters: a leaked service account key bypasses every rule in the
project. A leaked bot password can only do what the rules already allow.

---

## What changed in v2

| Area | Before | Now |
|---|---|---|
| Sign-in | Email + plaintext password compared in the browser | Google Sign-In, restricted to `@joinindexed.com` |
| Passwords | Stored in Firestore, sent over Slack and email | None for people; one scoped bot account |
| Firestore rules | Open to the world | Email-gated per collection, personal details restricted |
| `/api/notify` | Anyone could POST and send mail from your domain | Verified ID token; recipients read from Firestore |
| `/api/slack-actions` | No signature check — anyone could approve anything | Slack signature + replay window + clicker identity |
| Personal details | In the shared user document | `users/{id}/private/details`, self and admins only |
| Day counting | Calendar days, weekends and holidays included | Working days, weekends and holidays excluded |
| Balances | None | Annual entitlements per type, pending included |
| Codebase | One 1,245-line `App.js` | Modular `lib` / `components` / `pages` |

---

## Setup

### 1. Firebase — turn on Google sign-in

**https://console.firebase.google.com/u/2/project/indexed-lms/authentication/providers**

Click **Google** → **Enable** → pick a support email → **Save**.

### 2. Firebase — authorise your domains

**https://console.firebase.google.com/u/2/project/indexed-lms/authentication/settings**
→ **Authorized domains** → add the Vercel URL you're testing on.

### 3. Firebase — create the Slack bot account

Same **Sign-in method** page: enable the **Email/Password** provider.

Then **Authentication → Users → Add user**:

| | |
|---|---|
| Email | `lms-slack-bot@joinindexed.com` |
| Password | generate a long random one |

It needs no real mailbox. Keep the password — step 4 is the only place it goes.

> The bot's address is written into `firestore.rules`. If you use a different
> one, change `botEmail()` there to match.

### 4. Vercel — three environment variables

```bash
vercel env add LMS_BOT_EMAIL preview        # lms-slack-bot@joinindexed.com
vercel env add LMS_BOT_PASSWORD preview     # the password from step 3
vercel env add SLACK_SIGNING_SECRET preview # Slack app → Basic Information
```

Repeat with `production` when you go live. `SLACK_BOT_TOKEN`, `SLACK_WEBHOOK`
and `RESEND_API_KEY` are already set.

### 5. Slack — one extra scope

**OAuth & Permissions → Bot Token Scopes.** Confirm all four, and reinstall the
app if you add any:

- `chat:write` — DMs
- `users:read` and `users:read.email` — identifying who clicked *(new)*
- `users.profile:write` — setting OOO status

Without `users:read.email`, every Approve click is refused.

### Automatic out-of-office status (optional)

A bot token **cannot** set anyone's Slack status. `users.profile.set` rejects
bot tokens outright (`not_allowed_token_type`) — it is a user-token method, and
changing *someone else's* status additionally needs a paid workspace and an
admin's token. Slack protects senior accounts further: an admin's status can
only be changed by an owner, and an owner's only by the primary owner.

To switch it on, add `users.profile:write` under **User Token Scopes** (not Bot
Token Scopes), reinstall, copy the **User OAuth Token** (`xoxp-`) and set it:

```bash
vercel env add SLACK_USER_TOKEN preview
```

Leave it unset and nothing breaks: every other notification still works, and
people set their own status, which the out-of-office checklist already asks for.

Test either way with `npm run test:slack -- you@joinindexed.com --set`.

### 6. Publish the security rules

Firebase console → **Firestore → Rules** → paste `firestore.rules` → **Publish**.

**This is the step that closes the hole.** Everything before it leaves the
database readable by anyone.

### 7. Finish setup, in the app

Sign in as `karan@joinindexed.com` — the rules name that address as the root
admin, so it always works even before any admin list exists.

Go to **Admin**. A **Finish setup** card appears listing what's left: deleting
stored passwords, moving personal details into restricted storage, seeding
allowances, and recording the admin list the rules read. Click **Run setup**.

Leave requests are never touched. Safe to run twice.

---

## Checking your work

```bash
export LMS_BOT_EMAIL=lms-slack-bot@joinindexed.com
export LMS_BOT_PASSWORD='...'
npm run check
```

Reads only. Reports PASS/FAIL per step, including whether the database still
answers anonymous reads.

## Backups

```bash
npm run backup
```

Writes `./backups/<timestamp>/` with users, requests and settings. It does
**not** include `users/*/private/*` — only the person and admins can read those,
and the bot is deliberately not an admin. `backups/` is gitignored.

---

## Architecture

```
src/
  lib/firebase.js   Firebase init, Google provider
  lib/auth.jsx      Sign-in; looks the roster up by email
  lib/api.js        Authenticated fetch to /api/*
  lib/leave.js      Working-day maths, balances, overlaps
  lib/migrate.js    One-time v1 cleanup, run from the Admin page
  components/       ui primitives, Shell (nav), requests (rows + detail)
  pages/            One file per screen
  styles/           Brand system, ported from Pulse

api/
  _lib/fire.js      Token verification via Google's public keys; Firestore REST
  _lib/slack.js     Signature verification + Slack Web API
  _lib/email.js     Resend + branded templates
  notify.js         Outbound notifications (authenticated)
  slack-actions.js  Approve/Reject buttons (signature-verified, acts as the bot)

firestore.rules     Deployed separately — see step 6
scripts/            backup + check-setup, both via the bot account
```

## Local development

```bash
npm install && npm start
```

Port 3100. The `/api` routes don't run under `react-scripts` — use
`npx vercel dev` for those.

## Leave rules

- A leave day is a **working day**. Weekends and company holidays are skipped.
- Allowances live in **Admin → Allowances**, default 24 personal / 12 sick.
- Allowances are **advisory** — going over warns, never blocks.
- Pending requests count against the balance, so you can't double-book while waiting.
