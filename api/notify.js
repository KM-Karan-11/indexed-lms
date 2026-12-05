import { currentUser, getDoc, listDocs } from "./_lib/fire.js";
import * as leave from "./_lib/leave.js";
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



const prettyDate = iso =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function approvalBlocks(request, employee, context) {
  const emoji = LEAVE_EMOJI[request.type] || "📋";
  const { days, position, short } = context;

  // What the manager needs in order to decide, straight from the policy:
  // how much this costs, where it leaves them, and whether notice was given.
  const standing = !leave.drawsOnAllowance(request.type)
    ? `*Allowance*\n${request.type} isn't deducted`
    : `*Balance*\n${position.balance} now → ${Number((position.balance - days).toFixed(2))} after`;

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
        { type: "mrkdwn", text: `*Working days*\n${leave.isHalfDay(request) ? `0.5 (${leave.halfDayText(request)})` : days}` },
        { type: "mrkdwn", text: `*From*\n${prettyDate(request.startDate)}` },
        { type: "mrkdwn", text: `*To*\n${prettyDate(request.endDate)}` },
        { type: "mrkdwn", text: standing },
        { type: "mrkdwn", text: `*Notice*\n${short ? `${short.given} given` : "as policy"}` },
      ],
    },
    ...(request.reason ? [{ type: "section", text: { type: "mrkdwn", text: `*Reason*\n${request.reason}` } }] : []),
    ...(short
      ? [{
          type: "context",
          elements: [{
            type: "mrkdwn",
            text: `:warning: Short notice — the policy asks for ${short.required.label} for ${days >= 3 ? "3 days or more" : "1–2 days"} off.`,
          }],
        }]
      : []),
    ...(position.negative
      ? [{
          type: "context",
          elements: [{
            type: "mrkdwn",
            text: `:information_source: ${employee.name} is already ${Math.abs(position.balance)} day(s) overdrawn. That's allowed — nothing is deducted until year-end.`,
          }],
        }]
      : []),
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
          ? `${leave.isHalfDay(request) ? `Your Slack status will show your ${leave.halfDayText(request)} on ${prettyDate(request.startDate)}.` : `Your Slack status is set to OOO until ${prettyDate(request.endDate)}.`}\n<${APP_URL}|View in Indexed LMS>`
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

  try {
    /* ── A new request needs its manager's attention ──────────────────── */
    if (type === "new_request") {
      const request = await getDoc("requests", String(requestId), caller.token);
      if (!request) return res.status(404).json({ error: "request_not_found" });

      // Only the person who filed it (or an admin) can trigger this.
      if (request.userId !== caller.id && caller.role !== "admin") {
        return res.status(403).json({ error: "forbidden" });
      }

      const employee = (await getDoc("users", request.userId, caller.token)) || {};
      const manager = request.managerId
        ? await getDoc("users", request.managerId, caller.token)
        : null;

      // Everything the manager needs is worked out here, from Firestore —
      // not taken from whatever the browser posted.
      const [settings, allRequests] = await Promise.all([
        getDoc("settings", "main", caller.token),
        listDocs("requests", caller.token),
      ]);
      const holidays = leave.parseHolidays(settings);
      const days = leave.requestDays(request, holidays);
      const position = leave.leavePosition(
        { id: request.userId, joinedAt: employee.joinedAt },
        allRequests,
        settings
      );
      const short = leave.noticeShortfall(
        request.startDate, days, holidays, request.createdAt?.slice(0, 10)
      );
      const context = { days, position, short };
      const emoji = LEAVE_EMOJI[request.type] || "📋";

      await Promise.all([
        manager?.email
          ? slack.dm(manager.email, `${employee.name} requested leave`, approvalBlocks(request, employee, context))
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
                    ["Working days", String(days)],
                    [
                      "Balance",
                      leave.drawsOnAllowance(request.type)
                        ? `${position.balance} now → ${Number((position.balance - days).toFixed(2))} after`
                        : "Not deducted from allowance",
                    ],
                    ["Notice", short ? `${short.given} given — ${short.required.label} expected` : "As policy"],
                    ["Reason", request.reason],
                  ]) +
                  (short
                    ? `<p style="margin:0 0 12px;color:#F0A35E;">Short notice: the policy asks for ${short.required.label} for ${days >= 3 ? "3 days or more" : "1\u20132 days"} off.</p>`
                    : "") +
                  button("Review request"),
              })
            )
          : Promise.resolve(),
        // A receipt for the person who asked, so they know it went through and to whom.
        employee.email
          ? slack.dm(employee.email, "Your leave request was sent", [
              { type: "section", text: { type: "mrkdwn", text: `${emoji} Your request for *${leave.daysText(days)}* of ${request.type.toLowerCase()} (${prettyDate(request.startDate)}${request.endDate !== request.startDate ? ` → ${prettyDate(request.endDate)}` : ""}${leave.isHalfDay(request) ? `, ${leave.halfDayText(request)}` : ""}) was sent to *${manager?.name || "an admin"}* for approval. You'll hear here once it's decided.` } },
              { type: "context", elements: [{ type: "mrkdwn", text: `<${APP_URL}|View in Indexed LMS>` }] },
            ])
          : Promise.resolve(),
        employee.email
          ? sendEmail(
              employee.email,
              "Your leave request was sent",
              layout({
                eyebrow: "Request sent",
                heading: "Your leave request is with " + (manager?.name || "an admin"),
                body:
                  `<p style="margin:0;">You'll get an email and a Slack message once it's approved or declined.</p>` +
                  detailTable([
                    ["Type", request.type],
                    ["From", prettyDate(request.startDate)],
                    ["To", prettyDate(request.endDate)],
                    ["Working days", leave.isHalfDay(request) ? `0.5 (${leave.halfDayText(request)})` : String(days)],
                    ["Approver", manager?.name || "An admin"],
                  ]) +
                  button("View in Indexed LMS"),
              })
            )
          : Promise.resolve(),
        slack.channel(
          `${emoji} *${employee.name}* requested ${leave.daysText(days)}${leave.isHalfDay(request) ? ` (${leave.halfDayText(request)})` : ""} of ${request.type.toLowerCase()} · ${manager?.name || "no manager assigned"}`
        ),
      ]);

      return res.status(200).json({ ok: true, notified: manager?.email ? "manager" : "channel_only" });
    }

    /* ── A decision was made in the web app ───────────────────────────── */
    if (type === "decision") {
      const request = await getDoc("requests", String(requestId), caller.token);
      if (!request) return res.status(404).json({ error: "request_not_found" });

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

      const employee = (await getDoc("users", request.userId, caller.token)) || {};
      const approved = decision === "approved";
      // Someone cancelling their own leave doesn't need telling that they did.
      const selfCancel = decision === "cancelled" && request.userId === caller.id;

      await Promise.all([
        decision === "cancelled"
          ? Promise.resolve()
          : slack.dm(
              employee.email,
              `Your leave has been ${decision}`,
              decisionBlocks(request, employee, decision, caller.name)
            ),
        selfCancel ? Promise.resolve() : sendEmail(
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
          `*${employee.name}*'s leave was *${decision}* by ${caller.name}${approved ? (request.halfDay && request.startDate === request.endDate ? ` · ${request.halfDay} off ${prettyDate(request.startDate)}` : ` · OOO until ${prettyDate(request.endDate)}`) : ""}`
        ),
      ]);

      // Approval sets the out-of-office status; anything else takes it away,
      // so a cancelled or rejected request never leaves a stale OOO behind.
      if (approved) await slack.setOOO(employee.email, request.type, request.startDate, request.endDate, request.halfDay && request.startDate === request.endDate ? request.halfDay : null);
      else await slack.clearOOO(employee.email);

      return res.status(200).json({ ok: true, decision });
    }

    /* ── Welcome a newly added team member ────────────────────────────── */
    if (type === "invite") {
      if (caller.role !== "admin") return res.status(403).json({ error: "forbidden" });

      const user = await getDoc("users", String(userId), caller.token);
      if (!user) return res.status(404).json({ error: "user_not_found" });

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
