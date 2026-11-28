import { auth } from "./firebase";

/**
 * POST to an LMS serverless function with the caller's Firebase ID token.
 *
 * Every /api route rejects unauthenticated calls, so the token is mandatory,
 * not decorative. Notification failures are deliberately non-fatal: if Slack
 * or Resend is down, the leave request itself has already been written to
 * Firestore and must not be rolled back over a missed DM.
 */
export async function callApi(endpoint, body = {}) {
  const user = auth.currentUser;
  if (!user) return { ok: false, error: "signed_out" };

  try {
    const token = await user.getIdToken();
    const res = await fetch(`/api/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.warn(`/api/${endpoint} returned ${res.status}:`, data.error || "");
      return { ok: false, error: data.error || `http_${res.status}`, status: res.status };
    }
    return { ok: true, ...data };
  } catch (err) {
    console.warn(`/api/${endpoint} unreachable:`, err.message);
    return { ok: false, error: "network" };
  }
}
