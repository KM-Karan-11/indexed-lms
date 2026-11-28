import { db, currentUser } from "./_lib/admin.js";
import * as slack from "./_lib/slack.js";
import { sendEmail, layout, detailTable, button, APP_URL, BRAND } from "./_lib/email.js";

/*
 * Outbound notifications — Slack DM, team channel, email.
 *
 * Two rules keep this endpoint from being a spam cannon:
 *   1. The caller must present a valid Indexed ID token (currentUser).
 *   2. Recipients and message contents are read from Firestore, never from the
 *      request body. The client sends an id and a verb; it cannot choose who
 *      gets mailed or what the mail says.
 */

const LEAVE_EMOJI = {
  "Personal Leave": "🌴",
  "Sick Leave": "🤒",
  "Unpaid Leave": "💸",
  Others: "✨",
};

const dayCount = (start, end) =>
  Math.max(1, Math.round((new Date(end) - new Date(start)) / 86400000) + 1);

const prettyDate = iso =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function approvalBlocks(request, employee) {
  const emoji = LEAVE_EMOJI[request.type] || "📋";
  const days = dayCount(request.startDate, request.endDate);
  return [
    { type: "header", text: { type: "plain_text", text: `${emoji} Leave request — ${employee.name}` } },
    {
      type: "section",
      text: { type: "mrkdwn", text: `*${employee.name}* has requested leave and needs your approval.` },
    },
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*Type*\n${request.type}` },
        { type: "mrkdwn", text: `*Duration*\n${days} day${days === 1 ? "" : "s"}` },
        { type: "mrkdwn", text: `*From*\n${prettyDate(request.startDate)}` },
        { type: "mrkdwn", text: `*To*\n${prettyDate(request.endDate)}` },
      ],
    },
    ...(request.reason ? [{ type: "section", text: { type: "mrkdwn", text: `*Reason*\n${request.reason}` } }] : []),
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Approve" },
          style: "primary",
          action_id: "approve_leave",
          value: JSON.stringify({ requestId: request.id }),
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Reject" },
          style: "danger",
          action_id: "reject_leave",
          value: JSON.stringify({ requestId: request.id }),
        },
      ],
    },
    { type: "context", elements: [{ type: "mrkdwn", text: `<${APP_URL}|Review in Indexed LMS>` }] },
  ];
}

function decisionBlocks(request, employee, decision, deciderName) {
  const approved = decision === "approved";
  return [
    { type: "header", text: { type: "plain_text", text: approved ? "Leave approved" : "Leave rejected" } },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: approved
          ? `Your leave has been *approved* by *${deciderName}*.`
          : `Your leave was *declined* by *${deciderName}*.`,
      },
    },
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*Type*\n${request.type}` },
        { type: "mrkdwn", text: `*Dates*\n${prettyDate(request.startDate)} → ${prettyDate(request.endDate)}` },
      ],
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: approved
          ? `Your Slack status is set to OOO until ${prettyDate(request.endDate)}.\n<${APP_URL}|View in Indexed LMS>`
          : `Have a word with your manager if you need to.\n<${APP_URL}|View in Indexed LMS>`,
      },
    },
  ];
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const caller = await currentUser(req);
  if (!caller) return res.status(401).json({ error: "unauthenticated" });

  const { type, requestId, userId } = req.body || {};
  const store = db();

  try {
    /* ── A new request needs its manager's attention ──────────────────── */
    if (type === "new_request") {
      const snap = await store.collection("requests").doc(String(requestId)).get();
      if (!snap.exists) return res.status(404).json({ error: "request_not_found" });
      const request = { id: snap.id, ...snap.data() };

      // Only the person who filed it (or an admin) can trigger this.
      if (request.userId !== caller.id && caller.role !== "admin") {
        return res.status(403).json({ error: "forbidden" });
      }

      const employee = (await store.collection("users").doc(request.userId).get()).data() || {};
      const manager = request.managerId
        ? (await store.collection("users").doc(request.managerId).get()).data()
        : null;

      const days = dayCount(request.startDate, request.endDate);
      const emoji = LEAVE_EMOJI[request.type] || "📋";

      await Promise.all([
        manager?.email
          ? slack.dm(manager.email, `${employee.name} requested leave`, approvalBlocks(request, employee))
          : Promise.resolve(),
        manager?.email
          ? sendEmail(
              manager.email,
              `Leave request from ${employee.name}`,
              layout({
                eyebrow: "Needs your approval",
                heading: `${employee.name} has requested leave`,
                body:
                  `<p style="margin:0;">Review it in Indexed LMS, or approve straight from Slack.</p>` +
                  detailTable([
                    ["Type", request.type],
                    ["From", prettyDate(request.startDate)],
                    ["To", prettyDate(request.endDate)],
                    ["Duration", `${days} day${days === 1 ? "" : "s"}`],
                    ["Reason", request.reason],
                  ]) +
                  button("Review request"),
              })
            )
          : Promise.resolve(),
        slack.channel(
          `${emoji} *${employee.name}* requested ${days} day${days === 1 ? "" : "s"} of ${request.type.toLowerCase()} · ${manager?.name || "no manager assigned"}`
        ),
      ]);

      return res.status(200).json({ ok: true, notified: manager?.email ? "manager" : "channel_only" });
    }

    /* ── A decision was made in the web app ───────────────────────────── */
    if (type === "decision") {
      const snap = await store.collection("requests").doc(String(requestId)).get();
      if (!snap.exists) return res.status(404).json({ error: "request_not_found" });
      const request = { id: snap.id, ...snap.data() };

      const mayDecide =
        caller.role === "admin" ||
        request.managerId === caller.id ||
        (request.userId === caller.id && request.status === "cancelled");
      if (!mayDecide) return res.status(403).json({ error: "forbidden" });

      // The decision is whatever Firestore says it is — not what the caller claims.
      const decision = request.status;
      if (!["approved", "rejected", "cancelled"].includes(decision)) {
        return res.status(400).json({ error: "not_a_decision", status: decision });
      }

      const employee = (await store.collection("users").doc(request.userId).get()).data() || {};
      const approved = decision === "approved";

      await Promise.all([
        decision === "cancelled"
          ? Promise.resolve()
          : slack.dm(
              employee.email,
              `Your leave has been ${decision}`,
              decisionBlocks(request, employee, decision, caller.name)
            ),
        sendEmail(
          employee.email,
          `Your leave has been ${decision}`,
          layout({
            eyebrow: approved ? "Approved" : decision === "cancelled" ? "Cancelled" : "Rejected",
            accent: approved ? BRAND.teal : BRAND.amber,
            heading: approved
              ? "Your leave is approved"
              : decision === "cancelled"
                ? "Your leave was cancelled"
                : "Your leave was declined",
            body:
              `<p style="margin:0;">${
                approved
                  ? `${caller.name} approved your request. Your Slack status will show OOO for the duration.`
                  : decision === "cancelled"
                    ? `${caller.name} cancelled this request.`
                    : `${caller.name} declined this request. Have a word with them if you need to.`
              }</p>` +
              detailTable([
                ["Type", request.type],
                ["From", prettyDate(request.startDate)],
                ["To", prettyDate(request.endDate)],
                ["Status", decision.charAt(0).toUpperCase() + decision.slice(1)],
              ]) +
              button("View in Indexed LMS"),
          })
        ),
        slack.channel(
          `*${employee.name}*'s leave was *${decision}* by ${caller.name}${approved ? ` · OOO until ${prettyDate(request.endDate)}` : ""}`
        ),
      ]);

      if (approved) await slack.setOOO(employee.email, request.type, request.endDate);
      else await slack.clearOOO(employee.email);

      return res.status(200).json({ ok: true, decision });
    }

    /* ── Welcome a newly added team member ────────────────────────────── */
    if (type === "invite") {
      if (caller.role !== "admin") return res.status(403).json({ error: "forbidden" });

      const snap = await store.collection("users").doc(String(userId)).get();
      if (!snap.exists) return res.status(404).json({ error: "user_not_found" });
      const user = snap.data();

      // No password to send — they sign in with their Indexed Google account.
      await Promise.all([
        slack.dm(user.email, `You've been added to Indexed LMS`, [
          { type: "header", text: { type: "plain_text", text: "Welcome to Indexed LMS" } },
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: `Hi ${user.name} — you're set up on Indexed LMS, where you request leave and track what you've got left.`,
            },
          },
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: `Sign in with your Indexed Google account — no password needed.\n<${APP_URL}|Open Indexed LMS>`,
            },
          },
        ]),
        sendEmail(
          user.email,
          "You've been added to Indexed LMS",
          layout({
            eyebrow: "Welcome",
            heading: "You're set up on Indexed LMS",
            body:
              `<p style="margin:0 0 12px;">Hi ${user.name},</p>` +
              `<p style="margin:0;">Indexed LMS is where you request leave, see your balance and check who else is off. Sign in with your Indexed Google account — there's no password to remember.</p>` +
              detailTable([
                ["Sign in with", user.email],
                ["Role", (user.role || "member").replace(/^./, c => c.toUpperCase())],
              ]) +
              button("Open Indexed LMS"),
          })
        ),
        slack.channel(`*${user.name}* has joined Indexed LMS.`),
      ]);

      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: "unknown_type", type });
  } catch (err) {
    console.error("notify failed:", err);
    return res.status(500).json({ error: "internal_error" });
  }
}
