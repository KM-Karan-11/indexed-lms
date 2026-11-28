import crypto from "node:crypto";

const BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const WEBHOOK = process.env.SLACK_WEBHOOK;
const SIGNING_SECRET = process.env.SLACK_SIGNING_SECRET;

export const OOO_EMOJI = {
  "Personal Leave": "palm_tree",
  "Sick Leave": "face_with_thermometer",
  "Unpaid Leave": "money_with_wings",
  Others: "calendar",
};

/* ── Request authenticity ─────────────────────────────────────────────────
 * Slack signs every interactive payload. Without this check anyone who knows
 * the endpoint URL can approve their own leave, so a missing signing secret
 * fails closed rather than waving the request through.
 */
export function verifySlackSignature(rawBody, headers) {
  if (!SIGNING_SECRET) {
    console.error("SLACK_SIGNING_SECRET is not set — rejecting Slack request");
    return false;
  }
  const timestamp = headers["x-slack-request-timestamp"];
  const signature = headers["x-slack-signature"];
  if (!timestamp || !signature) return false;

  // Reject anything older than five minutes: that is a replayed payload.
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) {
    console.warn("Slack request timestamp outside tolerance");
    return false;
  }

  const expected =
    "v0=" +
    crypto
      .createHmac("sha256", SIGNING_SECRET)
      .update(`v0:${timestamp}:${rawBody}`)
      .digest("hex");

  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", chunk => { data += chunk; });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

/* ── Slack Web API ────────────────────────────────────────────────────────*/

async function slackPost(method, body) {
  if (!BOT_TOKEN) return { ok: false, error: "no_bot_token" };
  try {
    const res = await fetch(`https://slack.com/api/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Authorization: `Bearer ${BOT_TOKEN}`,
      },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch (err) {
    console.error(`slack ${method} failed:`, err.message);
    return { ok: false, error: err.message };
  }
}

const userIdCache = new Map();

export async function lookupUserId(email) {
  if (!email || !BOT_TOKEN) return null;
  const key = email.toLowerCase();
  if (userIdCache.has(key)) return userIdCache.get(key);
  try {
    const res = await fetch(
      `https://slack.com/api/users.lookupByEmail?email=${encodeURIComponent(email)}`,
      { headers: { Authorization: `Bearer ${BOT_TOKEN}` } }
    );
    const data = await res.json();
    const id = data.ok ? data.user?.id ?? null : null;
    if (!id) console.warn(`No Slack user for ${email}: ${data.error}`);
    userIdCache.set(key, id);
    return id;
  } catch (err) {
    console.error("Slack lookup failed:", err.message);
    return null;
  }
}

/** The verified email behind a Slack user id — used to decide who clicked a button. */
export async function emailForUserId(userId) {
  if (!userId || !BOT_TOKEN) return null;
  try {
    const res = await fetch(`https://slack.com/api/users.info?user=${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${BOT_TOKEN}` },
    });
    const data = await res.json();
    if (!data.ok) {
      console.warn("users.info failed:", data.error, "(needs users:read.email)");
      return null;
    }
    return data.user?.profile?.email ?? null;
  } catch (err) {
    console.error("users.info failed:", err.message);
    return null;
  }
}

export async function dm(email, text, blocks) {
  const userId = await lookupUserId(email);
  if (!userId) return;
  const res = await slackPost("chat.postMessage", {
    channel: userId,
    text,
    ...(blocks ? { blocks } : {}),
  });
  if (!res.ok) console.warn("Slack DM failed:", res.error);
}

export async function dmByUserId(userId, text, blocks) {
  if (!userId) return;
  const res = await slackPost("chat.postMessage", {
    channel: userId,
    text,
    ...(blocks ? { blocks } : {}),
  });
  if (!res.ok) console.warn("Slack DM failed:", res.error);
}

export async function channel(text) {
  if (!WEBHOOK) return;
  try {
    await fetch(WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
  } catch (err) {
    console.error("Slack channel post failed:", err.message);
  }
}

/**
 * Set someone's Slack status for approved leave.
 *
 * The handbook describes two states: "Upcoming out of office" once leave is
 * approved, and "Out of office" from the first day off. Slack has no way to
 * schedule a change, so the wording is chosen from where the leave sits today
 * and the status expires on the last day. Leave approved in advance therefore
 * reads as Upcoming until someone updates it — which the out-of-office
 * checklist already asks people to do on their first day off.
 */
export async function setOOO(userIdOrEmail, leaveType, startDate, endDate) {
  const userId = userIdOrEmail?.startsWith?.("U")
    ? userIdOrEmail
    : await lookupUserId(userIdOrEmail);
  if (!userId) return;

  const today = new Date().toLocaleDateString("en-CA");
  const started = !startDate || startDate <= today;
  const pretty = iso =>
    new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

  const expiry = Math.floor(new Date(`${endDate}T23:59:59Z`).getTime() / 1000);
  const res = await slackPost("users.profile.set", {
    user: userId,
    profile: {
      status_text: started
        ? `Out of office – back ${pretty(endDate)}`
        : `Upcoming out of office – ${pretty(startDate)} to ${pretty(endDate)}`,
      status_emoji: `:${OOO_EMOJI[leaveType] || "palm_tree"}:`,
      status_expiration: Number.isFinite(expiry) ? expiry : 0,
    },
  });
  if (!res.ok) console.warn("OOO not set:", res.error, "(needs users.profile:write)");
}

export async function clearOOO(userIdOrEmail) {
  const userId = userIdOrEmail?.startsWith?.("U")
    ? userIdOrEmail
    : await lookupUserId(userIdOrEmail);
  if (!userId) return;
  await slackPost("users.profile.set", {
    user: userId,
    profile: { status_text: "", status_emoji: "", status_expiration: 0 },
  });
}

export async function replaceMessage(responseUrl, blocks, text) {
  if (!responseUrl) return;
  try {
    await fetch(responseUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ replace_original: true, text, blocks }),
    });
  } catch (err) {
    console.error("Slack message replace failed:", err.message);
  }
}
