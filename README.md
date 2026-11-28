# Indexed LMS

Leave management for the Indexed team. React + Firestore, deployed on Vercel,
with Slack approvals and email notifications. Brand and styling are shared with
Indexed Pulse — near-black canvas, teal accent, Barlow.

---

## ⚠️ Read this first

Before this rebuild, the Firestore database was readable **by anyone on the
internet with no authentication at all**. Every user document carried a
plaintext `password` field, alongside mobile numbers, birthdates and emergency
contacts.

**Treat all ten of those passwords as public.** Anyone who reused their LMS
password on another service should change it there now. The migration deletes
the password fields, but it cannot un-expose what was already readable.

---

## What changed in v2

| Area | Before | Now |
|---|---|---|
| Sign-in | Email + plaintext password compared in the browser | Google Sign-In, restricted to `@joinindexed.com` |
| Passwords | Stored in Firestore, sent over Slack and email | None exist |
| Firestore rules | Open to the world | Claim-gated per collection, personal details restricted |
| `/api/notify` | Anyone could POST and send mail from your domain | Requires a verified ID token; recipients read from Firestore |
| `/api/slack-actions` | No signature check — anyone could approve anything | Slack signature + replay window + clicker-identity check |
| Personal details | In the shared user document | `users/{id}/private/details`, self and admins only |
| Day counting | Calendar days, weekends and holidays included | Working days, weekends and company holidays excluded |
| Balances | None | Annual entitlements per leave type, with pending accounted for |
| Codebase | One 1,245-line `App.js` | Modular `lib` / `components` / `pages` |

---

## Architecture

```
src/
  lib/firebase.js     Firebase init, Google provider
  lib/auth.jsx        Sign-in flow, session exchange, claim refresh
  lib/api.js          Authenticated fetch to /api/*
  lib/leave.js        Working-day maths, balances, overlaps
  components/         ui primitives, Shell (nav), requests (rows + detail)
  pages/              One file per screen
  styles/indexed.css  Brand system, ported from Pulse

api/
  _lib/admin.js       Firebase Admin, token verification
  _lib/slack.js       Signature verification + Slack Web API
  _lib/email.js       Resend + branded templates
  session.js          Mints role/docId custom claims  ← the only grant point
  notify.js           Outbound notifications (authenticated)
  slack-actions.js    Approve/Reject buttons (signature-verified)

firestore.rules       Deployed separately — see below
scripts/backup.mjs    Full export, including subcollections
scripts/migrate.mjs   v1 → v2 data migration (dry run by default)
```

### How authorisation works

1. Browser signs in with Google → Firebase ID token.
2. `POST /api/session` verifies the token, checks the email against the roster,
   and sets `role` + `docId` custom claims.
3. Client force-refreshes its token so the claims are present.
4. Firestore rules read those claims. **No claims means no access to anything** —
   a Google account nobody has provisioned opens nothing.

---

## Deployment runbook

Do these in order. Steps 1–3 have no user-visible effect, so take your time.

### 1. Firebase — enable Google sign-in

Firebase console → **Authentication → Sign-in method → Google → Enable**.
Then **Settings → Authorized domains**: make sure `indexed-lms.vercel.app` is listed.

### 2. Service account key

Firebase console → **Project settings → Service accounts → Generate new private key**.
That downloads a JSON file. Base64 it:

```bash
base64 -i ~/Downloads/indexed-lms-firebase-adminsdk.json | tr -d '\n' | pbcopy
```

In Vercel → **Settings → Environment Variables**, add:

| Variable | Value |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | the base64 string you just copied |
| `ALLOWED_EMAIL_DOMAINS` | `joinindexed.com` |
| `APP_URL` | `https://indexed-lms.vercel.app` |
| `EMAIL_FROM` | `Indexed LMS <lms@joinindexed.com>` |

Delete that downloaded JSON afterwards — it bypasses every security rule.

### 3. Slack — signing secret and one extra scope

Slack app → **Basic Information → App Credentials → Signing Secret**. Add it to
Vercel as `SLACK_SIGNING_SECRET`.

Slack app → **OAuth & Permissions → Bot Token Scopes**. Confirm these are present,
then reinstall the app to the workspace if you add any:

- `chat:write` — DMs
- `users:read` and `users:read.email` — resolving who clicked a button *(new requirement)*
- `users.profile:write` — setting OOO status

Without `users:read.email`, approve/reject buttons will refuse every click.

### 4. Deploy the app

```bash
git push origin rebuild/secure-auth-indexed-brand
```

Merge to `main` and let Vercel build, or deploy the branch as a preview first and
sign in yourself to check it.

### 5. Migrate the data

Dry run first — it prints exactly what it will touch and writes nothing:

```bash
FIREBASE_SERVICE_ACCOUNT="$(base64 -i ~/Downloads/indexed-lms-firebase-adminsdk.json | tr -d '\n')" node scripts/migrate.mjs
```

When the plan looks right:

```bash
FIREBASE_SERVICE_ACCOUNT="$(base64 -i ~/Downloads/indexed-lms-firebase-adminsdk.json | tr -d '\n')" node scripts/migrate.mjs --apply
```

It takes its own backup into `./backups/` before writing. Leave requests are never touched.

### 6. Close the hole

```bash
npx firebase-tools deploy --only firestore:rules --project indexed-lms
```

Or paste `firestore.rules` into Firebase console → **Firestore → Rules → Publish**.

**This is the step that actually shuts the door.** Do it immediately after the
migration — between step 5 and this, the database is still open.

### 7. Check it

Sign in yourself, confirm the dashboard loads, then file a test request and
approve it from Slack. Have one other person sign in before you tell the team.

---

## Local development

```bash
npm install
npm start
```

Runs on port 3100 (see `.claude/launch.json`). The `/api` routes don't run under
`react-scripts`; for those use `npx vercel dev` with the environment variables set.

## Backups

```bash
FIREBASE_SERVICE_ACCOUNT="..." npm run backup
```

Writes a timestamped folder under `./backups/` containing every collection and
subcollection. `backups/` is gitignored — these files contain personal data.

## Leave rules

- A leave day is a **working day**. Weekends and anything on the Holidays page are skipped.
- Annual allowances are set in **Admin → Allowances**, default 24 personal / 12 sick.
- Allowances are **advisory**: going over warns the person and their manager, it never blocks.
- Pending requests count against the balance, so you can't double-book while waiting.
