/*
 * Shared helpers for the maintenance scripts.
 *
 * No Admin SDK and no service account: this organisation forbids creating
 * service account keys. Scripts sign in as the LMS bot — an ordinary Firebase
 * Auth account — and go through the public REST API, so firestore.rules apply
 * to them exactly as they do to the app.
 */

import { readFileSync } from "node:fs";

/*
 * Load .env.local, which `vercel env pull` writes, so these scripts work the
 * same way the deployed functions do. Real environment variables win.
 */
function loadEnvLocal() {
  try {
    for (const line of readFileSync(".env.local", "utf8").split("\n")) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (!match) continue;
      const [, key, raw] = match;
      if (process.env[key] === undefined) {
        process.env[key] = raw.trim().replace(/^["']|["']$/g, "");
      }
    }
  } catch { /* no .env.local — rely on the real environment */ }
}
loadEnvLocal();

export const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "indexed-lms";
export const API_KEY = process.env.FIREBASE_API_KEY || "AIzaSyCWQ_BA24ALVPbRaqSZ1X-Ig7zqzQtf7Zk";

const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

export function fromFirestore(fields = {}) {
  const convert = v => {
    if ("stringValue" in v) return v.stringValue;
    if ("integerValue" in v) return Number(v.integerValue);
    if ("doubleValue" in v) return v.doubleValue;
    if ("booleanValue" in v) return v.booleanValue;
    if ("nullValue" in v) return null;
    if ("timestampValue" in v) return v.timestampValue;
    if ("arrayValue" in v) return (v.arrayValue.values || []).map(convert);
    if ("mapValue" in v) return fromFirestore(v.mapValue.fields || {});
    return null;
  };
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, convert(v)]));
}

/** Sign in as the bot and return its ID token. */
export async function signInAsBot() {
  const email = process.env.LMS_BOT_EMAIL;
  const password = process.env.LMS_BOT_PASSWORD;
  if (!email || !password) {
    throw new Error(
      "LMS_BOT_EMAIL and LMS_BOT_PASSWORD are not set.\n" +
      "   Create the bot in Firebase console → Authentication → Users → Add user,\n" +
      "   then: export LMS_BOT_EMAIL=... LMS_BOT_PASSWORD=..."
    );
  }
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    }
  );
  const data = await res.json();
  if (!res.ok || !data.idToken) {
    throw new Error(`Bot sign-in failed: ${data.error?.message || res.status}`);
  }
  return data.idToken;
}

/** Every document in a collection, following pagination. */
export async function listDocs(collection, token) {
  const out = [];
  let pageToken = "";
  do {
    const url = `${DOCS}/${collection}?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ""}`;
    const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const data = await res.json();
    if (!res.ok) throw new Error(`Reading ${collection}: ${data.error?.message || res.status}`);
    (data.documents || []).forEach(d =>
      out.push({ id: d.name.split("/").pop(), ...fromFirestore(d.fields) })
    );
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  return out;
}

/** True if the database answers an unauthenticated read — i.e. still exposed. */
export async function anonymousReadWorks() {
  try {
    const res = await fetch(`${DOCS}/users?pageSize=1&key=${API_KEY}`);
    return res.ok;
  } catch {
    return null;
  }
}
