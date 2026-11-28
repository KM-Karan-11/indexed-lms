import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

/*
 * Firebase Admin, shared by every serverless function.
 *
 * FIREBASE_SERVICE_ACCOUNT holds the service-account JSON (either raw or
 * base64-encoded). It is a secret: it bypasses every security rule, so it
 * lives only in Vercel's environment, never in the bundle or the repo.
 */

function credentials() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not set");
  const json = raw.trim().startsWith("{")
    ? raw
    : Buffer.from(raw, "base64").toString("utf8");
  const parsed = JSON.parse(json);
  // Vercel's env editor turns real newlines in the private key into "\n".
  if (parsed.private_key) parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
  return parsed;
}

function app() {
  return getApps().length ? getApps()[0] : initializeApp({ credential: cert(credentials()) });
}

export const auth = () => getAuth(app());
export const db = () => getFirestore(app());

/** Workspace domains allowed to sign in. */
export const ALLOWED_DOMAINS = (process.env.ALLOWED_EMAIL_DOMAINS || "joinindexed.com")
  .split(",")
  .map(d => d.trim().toLowerCase())
  .filter(Boolean);

export const domainAllowed = email =>
  typeof email === "string" && ALLOWED_DOMAINS.includes(email.split("@")[1]?.toLowerCase());

/**
 * Verify the caller's Firebase ID token.
 *
 * Returns the decoded token on success, or null. Callers MUST treat null as
 * "reject the request" — this is the only thing standing between the public
 * internet and the notification pipeline.
 */
export async function verifyCaller(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
  if (!token) return null;
  try {
    const decoded = await auth().verifyIdToken(token, true);
    if (!decoded.email || !domainAllowed(decoded.email)) return null;
    if (decoded.email_verified === false) return null;
    return decoded;
  } catch (err) {
    console.warn("ID token rejected:", err.code || err.message);
    return null;
  }
}

/** Look up the roster document for a verified email. */
export async function userByEmail(email) {
  const snap = await db()
    .collection("users")
    .where("email", "==", String(email).toLowerCase())
    .limit(1)
    .get();
  if (snap.empty) return null;
  return { id: snap.docs[0].id, ...snap.docs[0].data() };
}

/**
 * The caller, resolved all the way to their roster record.
 * Null means: not signed in, wrong domain, or not provisioned in this LMS.
 */
export async function currentUser(req) {
  const decoded = await verifyCaller(req);
  if (!decoded) return null;
  const user = await userByEmail(decoded.email);
  if (!user || user.active === false) return null;
  return { ...user, uid: decoded.uid, tokenEmail: decoded.email };
}
