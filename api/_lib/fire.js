import crypto from "node:crypto";

/*
 * Firebase access without the Admin SDK — and therefore without a service
 * account key, which this Google Cloud organisation forbids creating.
 *
 * Two jobs:
 *
 *  1. Verify a signed-in person's ID token. Firebase signs these with Google's
 *     rotating private keys; the matching PUBLIC certificates are published at
 *     a well-known URL. Verifying needs no secret of any kind.
 *
 *  2. Read and write Firestore from the server. Requests go through the normal
 *     REST API carrying an ID token, so firestore.rules still apply — unlike
 *     the Admin SDK, which bypasses them entirely. Where there is no human
 *     (a Slack button click) we sign in as a narrowly-scoped bot account whose
 *     permissions are spelled out in the rules.
 */

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "indexed-lms";
const API_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCWQ_BA24ALVPbRaqSZ1X-Ig7zqzQtf7Zk";
const BOT_EMAIL = process.env.LMS_BOT_EMAIL;
const BOT_PASSWORD = process.env.LMS_BOT_PASSWORD;

// Published by Google's OpenID discovery document for the securetoken issuer:
// https://securetoken.google.com/<project>/.well-known/openid-configuration
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

export const ALLOWED_DOMAINS = (process.env.ALLOWED_EMAIL_DOMAINS || "joinindexed.com")
  .split(",").map(d => d.trim().toLowerCase()).filter(Boolean);

export const domainAllowed = email =>
  typeof email === "string" && ALLOWED_DOMAINS.includes(email.split("@")[1]?.toLowerCase());

/* ── Token verification ──────────────────────────────────────────────────── */

let keyCache = { at: 0, keys: null };

/** Google's public signing keys, by key id. */
async function googleKeys() {
  // Google rotates these daily; an hour of caching is safe and keeps us fast.
  if (keyCache.keys && Date.now() - keyCache.at < 3600_000) return keyCache.keys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
  const { keys = [] } = await res.json();
  const byKid = new Map();
  for (const jwk of keys) {
    if (!jwk.kid) continue;
    try {
      byKid.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: "jwk" }));
    } catch (err) {
      console.warn(`skipping unusable key ${jwk.kid}:`, err.message);
    }
  }
  if (!byKid.size) throw new Error("JWKS contained no usable keys");
  keyCache = { at: Date.now(), keys: byKid };
  return byKid;
}

const b64url = input => Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/"), "base64");

/**
 * Verify a Firebase ID token the way Firebase documents it: RS256 signature
 * against Google's published certificate, correct issuer and audience, not
 * expired. Returns the decoded payload, or null if anything is off.
 */
export async function verifyIdToken(token) {
  try {
    const [headerB64, payloadB64, signatureB64] = String(token).split(".");
    if (!headerB64 || !payloadB64 || !signatureB64) return null;

    const header = JSON.parse(b64url(headerB64).toString("utf8"));
    const payload = JSON.parse(b64url(payloadB64).toString("utf8"));

    if (header.alg !== "RS256" || !header.kid) return null;

    const now = Math.floor(Date.now() / 1000);
    if (payload.exp <= now) return null;
    if (payload.iat > now + 300) return null;
    if (payload.aud !== PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) return null;
    if (!payload.sub) return null;

    const keys = await googleKeys();
    const key = keys.get(header.kid);
    if (!key) return null;

    const ok = crypto
      .createVerify("RSA-SHA256")
      .update(`${headerB64}.${payloadB64}`)
      .verify(key, b64url(signatureB64));

    return ok ? payload : null;
  } catch (err) {
    console.warn("ID token rejected:", err.message);
    return null;
  }
}

/** The ID token on an incoming request, verified, or null. */
export async function callerToken(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  const payload = await verifyIdToken(header.slice(7).trim());
  if (!payload?.email || !domainAllowed(payload.email)) return null;
  if (payload.email_verified === false) return null;
  return payload;
}

/* ── The bot account ─────────────────────────────────────────────────────── */

let botToken = { value: null, expires: 0 };

/**
 * Sign in as the LMS bot. This is an ordinary Firebase Auth user, not a
 * service account: everything it may do is written out in firestore.rules,
 * so a leaked bot password cannot read or change anything the rules don't
 * already permit.
 */
export async function botIdToken() {
  if (!BOT_EMAIL || !BOT_PASSWORD) {
    throw new Error("LMS_BOT_EMAIL / LMS_BOT_PASSWORD are not set");
  }
  if (botToken.value && Date.now() < botToken.expires) return botToken.value;

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: BOT_EMAIL, password: BOT_PASSWORD, returnSecureToken: true }),
    }
  );
  const data = await res.json();
  if (!res.ok || !data.idToken) {
    throw new Error(`bot sign-in failed: ${data.error?.message || res.status}`);
  }
  // Refresh a minute early rather than racing the expiry.
  botToken = { value: data.idToken, expires: Date.now() + (Number(data.expiresIn) - 60) * 1000 };
  return botToken.value;
}

/* ── Firestore REST ──────────────────────────────────────────────────────── */

/** Firestore's typed JSON → ordinary JavaScript. */
export function fromFirestore(fields = {}) {
  const convert = value => {
    if ("stringValue" in value) return value.stringValue;
    if ("integerValue" in value) return Number(value.integerValue);
    if ("doubleValue" in value) return value.doubleValue;
    if ("booleanValue" in value) return value.booleanValue;
    if ("nullValue" in value) return null;
    if ("timestampValue" in value) return value.timestampValue;
    if ("arrayValue" in value) return (value.arrayValue.values || []).map(convert);
    if ("mapValue" in value) return fromFirestore(value.mapValue.fields || {});
    return null;
  };
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, convert(v)]));
}

/** Ordinary JavaScript → Firestore's typed JSON. */
export function toFirestore(obj = {}) {
  const convert = value => {
    if (value === null || value === undefined) return { nullValue: null };
    if (typeof value === "string") return { stringValue: value };
    if (typeof value === "boolean") return { booleanValue: value };
    if (typeof value === "number") {
      return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
    }
    if (Array.isArray(value)) return { arrayValue: { values: value.map(convert) } };
    if (typeof value === "object") return { mapValue: { fields: toFirestore(value) } };
    return { nullValue: null };
  };
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, convert(v)]));
}

async function firestore(path, { token, method = "GET", body, query = "" } = {}) {
  const res = await fetch(`${DOCS}/${path}${query}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data.error?.message || `HTTP ${res.status}`;
    throw Object.assign(new Error(`Firestore ${method} ${path}: ${message}`), { status: res.status });
  }
  return data;
}

export async function getDoc(collection, id, token) {
  try {
    const doc = await firestore(`${collection}/${encodeURIComponent(id)}`, { token });
    return { id, ...fromFirestore(doc.fields) };
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

export async function listDocs(collection, token) {
  const out = [];
  let pageToken = "";
  do {
    const query = `?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ""}`;
    const page = await firestore(collection, { token, query });
    (page.documents || []).forEach(d =>
      out.push({ id: d.name.split("/").pop(), ...fromFirestore(d.fields) })
    );
    pageToken = page.nextPageToken || "";
  } while (pageToken);
  return out;
}

/** Patch specific fields, leaving everything else alone. */
export async function patchDoc(collection, id, patch, token) {
  const mask = Object.keys(patch).map(f => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join("&");
  return firestore(`${collection}/${encodeURIComponent(id)}`, {
    token,
    method: "PATCH",
    query: `?${mask}`,
    body: { fields: toFirestore(patch) },
  });
}

export async function findUserByEmail(email, token) {
  const target = String(email).toLowerCase();
  const users = await listDocs("users", token);
  return users.find(u => (u.email || "").toLowerCase() === target) || null;
}

/**
 * The caller resolved to their roster record. Null means not signed in, wrong
 * domain, or not provisioned in this LMS.
 */
export async function currentUser(req) {
  const payload = await callerToken(req);
  if (!payload) return null;
  const header = req.headers.authorization || "";
  const token = header.slice(7).trim();
  const user = await findUserByEmail(payload.email, token);
  if (!user || user.active === false) return null;
  return { ...user, uid: payload.sub, token };
}
