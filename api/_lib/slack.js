import crypto from "node:crypto";

const BOT_TOKEN = process.env.SLACK_BOT_TOKEN;
const WEBHOOK = process.env.SLACK_WEBHOOK;
const SIGNING_SECRET = process.env.SLACK_SIGNING_SECRET;

/*
 * Setting someone's Slack status is the one thing a bot token cannot do.
 * users.profile.set rejects bot tokens outright (not_allowed_token_type) —
 * it is a user-token method. Changing SOMEONE ELSE's status additionally
 * needs a paid workspace and an admin's token, and Slack protects admins and
 * owners further still: an admin's status can only be changed by an owner,
 * and an owner's only by the primary owner.
 *
 * So SLACK_USER_TOKEN is optional. Without it, everything else in the LMS
 * works and people set their own status, which the out-of-office checklist
 * already asks them to do.
 */
const USER_TOKEN = process.env.SLACK_USER_TOKEN;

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

async function slackPost(method, body, token = BOT_TOKEN) {
  if (!token) return { ok: false, error: "no_token" };
  try {
    const res = await fetch(`https://slack.com/api/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Authorization: `Bearer ${token}`,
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

/** Post a one-line update to #indexed-out-of-office as the app (the webhook is only a fallback). */
export async function channel(text) {
  const res = await postToChannel(process.env.SLACK_OOO_CHANNEL || "#indexed-out-of-office", text);
  if (!res.ok) console.error("Slack channel post failed:", res.error);
}

async function webhook(text) {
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

/**
 * Post to a named channel as the app.
 *
 * chat.postMessage is preferred because it supports blocks and mentions.
 * It needs the bot to be in the channel; if it isn't, this falls back to
 * the incoming webhook so the message still lands, and logs how to fix it
 * properly.
 */
export async function postToChannel(channelId, text, blocks) {
  const res = await slackPost("chat.postMessage", {
    channel: channelId,
    text,
    ...(blocks ? { blocks } : {}),
  });
  if (res.ok) return res;

  if (["not_in_channel", "channel_not_found"].includes(res.error)) {
    console.warn(
      `Bot is not in ${channelId}. Invite it with: /invite @Indexed LMS — ` +
      `falling back to the incoming webhook for now.`
    );
    if (WEBHOOK) {
      await webhook(text);
      return { ok: true, via: "webhook" };
    }
  }
  return res;
}

export async function setOOO(userIdOrEmail, leaveType, startDate, endDate, halfDay = null) {
  if (!USER_TOKEN) {
    console.log("SLACK_USER_TOKEN not set — leaving the status to the person themselves");
    return;
  }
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
      status_text: halfDay
        ? `${halfDay === "morning" ? "Morning" : "Afternoon"} off${started ? "" : ` on ${pretty(startDate)}`}`
        : started
        ? `Out of office – back ${pretty(endDate)}`
        : `Upcoming out of office – ${pretty(startDate)} to ${pretty(endDate)}`,
      status_emoji: `:${OOO_EMOJI[leaveType] || "palm_tree"}:`,
      status_expiration: Number.isFinite(expiry) ? expiry : 0,
    },
  }, USER_TOKEN);
  if (!res.ok) {
    const why = {
      not_allowed_token_type: "SLACK_USER_TOKEN must be a user token (xoxp-), not a bot token",
      not_admin: "that user token belongs to a non-admin; only admins can set someone else's status",
      cannot_update_admin_user: "Slack won't let this token change an admin's or owner's status",
      missing_scope: "the user token needs users.profile:write",
    }[res.error];
    console.warn("OOO not set:", res.error, why ? `— ${why}` : "");
  }
}

/** Set a public-holiday status for one person, expiring at `expiryUnix`. Returns Slack's error, if any. */
export async function setHolidayStatus(userIdOrEmail, text, expiryUnix) {
  if (!USER_TOKEN) return "SLACK_USER_TOKEN not set";
  const userId = userIdOrEmail?.startsWith?.("U") ? userIdOrEmail : await lookupUserId(userIdOrEmail);
  if (!userId) return "not in Slack";
  const res = await slackPost("users.profile.set", {
    user: userId,
    profile: { status_text: text.slice(0, 100), status_emoji: ":date:", status_expiration: expiryUnix },
  }, USER_TOKEN);
  return res.ok ? null : res.error;
}

export async function clearOOO(userIdOrEmail) {
  if (!USER_TOKEN) return;
  const userId = userIdOrEmail?.startsWith?.("U")
    ? userIdOrEmail
    : await lookupUserId(userIdOrEmail);
  if (!userId) return;
  const res = await slackPost("users.profile.set", {
    user: userId,
    profile: { status_text: "", status_emoji: "", status_expiration: 0 },
  }, USER_TOKEN);
  if (!res.ok) console.warn("OOO not cleared:", res.error);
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
