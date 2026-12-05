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

const addDaysISO = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const prettyDay = iso => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** The first working day after the leave: skips weekends and company holidays. */
export function backDate(endDate, holidays = []) {
  const skip = new Set(holidays.map(h => h.date));
  let d = addDaysISO(endDate, 1);
  for (let i = 0; i < 60 && ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) || skip.has(d)); i++) d = addDaysISO(d, 1);
  return d;
}

/*
 * Slack status for leave, by phase, in the person's own time zone:
 *   upcoming: from 12 AM two days before the first day off, "Upcoming out of office – 10 Dec to 11 Dec"
 *   ooo:      from 12 AM on the first day off until 11:59 PM on the last, "Out of office – back Mon 14 Dec"
 * Each status expires by itself at the end of its phase, so nothing lingers if a run is missed.
 */
const TZ_BY_COUNTRY = { IN: "Asia/Kolkata", NG: "Africa/Lagos" };
export const tzOf = user => TZ_BY_COUNTRY[user?.country] || "Asia/Kolkata";
const offsetOf = (tz, iso) => {
  const d = new Date(`${iso}T12:00:00Z`);
  const local = new Date(d.toLocaleString("en-US", { timeZone: tz }));
  const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" }));
  const mins = Math.round((local - utc) / 60000);
  const sign = mins >= 0 ? "+" : "-"; const m = Math.abs(mins);
  return `${sign}${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
/** The moment a local date and time happens, e.g. 12 AM on 10 Dec in Asia/Kolkata. */
export const localMoment = (iso, time, tz) => new Date(`${iso}T${time}${offsetOf(tz, iso)}`);
export const UPCOMING_DAYS = 2;

/** Which status a person should have for this request at `now`, or null. */
export function leaveStatus(request, user, holidays = [], now = new Date()) {
  if (request.status !== "approved") return null;
  const tz = tzOf(user);
  const half = request.startDate === request.endDate && ["morning", "afternoon"].includes(request.halfDay) ? request.halfDay : null;
  const emoji = `:${OOO_EMOJI[request.type] || "palm_tree"}:`;
  const oooFrom = localMoment(request.startDate, "00:00:00", tz);
  const oooTo = localMoment(request.endDate, "23:59:59", tz);
  const upcomingFrom = localMoment(addDaysISO(request.startDate, -UPCOMING_DAYS), "00:00:00", tz);
  if (now >= oooFrom && now <= oooTo) {
    return { phase: "ooo", from: oooFrom, emoji, expiry: Math.floor(oooTo / 1000),
      text: half ? `${half === "morning" ? "Morning" : "Afternoon"} off` : `Out of office – back ${prettyDay(backDate(request.endDate, holidays))}` };
  }
  if (now >= upcomingFrom && now < oooFrom) {
    const span = request.startDate === request.endDate ? prettyDay(request.startDate) : `${prettyDay(request.startDate)} to ${prettyDay(request.endDate)}`;
    return { phase: "upcoming", from: upcomingFrom, emoji, expiry: Math.floor(oooFrom / 1000) - 1,
      text: half ? `Upcoming ${half} off – ${span}` : `Upcoming out of office – ${span}` };
  }
  return null;
}

/** Set the out-of-office status now. Only call this on a day the person is actually off. */
export async function setOOO(userIdOrEmail, st) {
  if (!USER_TOKEN) {
    console.log("SLACK_USER_TOKEN not set — leaving the status to the person themselves");
    return "no user token";
  }
  const userId = userIdOrEmail?.startsWith?.("U") ? userIdOrEmail : await lookupUserId(userIdOrEmail);
  if (!userId) return "not in Slack";
  const res = await slackPost("users.profile.set", {
    user: userId,
    profile: { status_text: st.text, status_emoji: st.emoji, status_expiration: st.expiry },
  }, USER_TOKEN);
  if (!res.ok) {
    const why = {
      not_allowed_token_type: "SLACK_USER_TOKEN must be a user token (xoxp-), not a bot token",
      not_admin: "that user token belongs to a non-admin; only admins can set someone else's status",
      cannot_update_admin_user: "Slack won't let this token change an admin's or owner's status",
      missing_scope: "the user token needs users.profile:write",
    }[res.error];
    console.warn("OOO not set:", res.error, why ? `— ${why}` : "");
    return res.error;
  }
  return null;
}

/** After a decision: set the status that applies right now, or clear it if a running or upcoming leave was called off. */
export async function applyLeaveStatus(email, request, user, holidays = []) {
  const st = leaveStatus(request, user, holidays);
  if (st) return setOOO(email, st);
  if (request.status !== "approved") {
    const was = leaveStatus({ ...request, status: "approved" }, user, holidays);
    if (was) await clearOOO(email);
  }
  return null;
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
