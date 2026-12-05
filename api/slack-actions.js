import { waitUntil } from "@vercel/functions";
import { botIdToken, getDoc, patchDoc, findUserByEmail } from "./_lib/fire.js";
import * as slack from "./_lib/slack.js";
import * as leave from "./_lib/leave.js";
import { syncToPulse } from "./_lib/pulse.js";
import { sendEmail, layout, detailTable, button, APP_URL, BRAND } from "./_lib/email.js";

/*
 * Slack interactivity — the Approve / Reject buttons on a leave request.
 *
 * Three gates, in order:
 *   1. The payload carries a valid Slack signature (and is not a replay).
 *   2. The human who clicked resolves, by Slack email, to a roster member who
 *      is the assigned manager for this request, or an admin.
 *   3. The request is still pending, so a second click cannot overturn a
 *      decision or fire the notifications twice.
 *
 * Everything shown or sent is read from Firestore at click time; the button's
 * payload carries nothing but an id.
 */

export const config = { api: { bodyParser: false } };

const prettyDate = iso =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const outcomeBlocks = (request, employee, decision, deciderSlackId) => [
  {
    type: "header",
    text: { type: "plain_text", text: decision === "approved" ? "Leave approved" : "Leave rejected" },
  },
  {
    type: "section",
    text: {
      type: "mrkdwn",
      text: `*${employee.name}*'s leave was *${decision}* by <@${deciderSlackId}>.`,
    },
  },
  {
    type: "section",
    fields: [
      { type: "mrkdwn", text: `*Type*\n${request.type}` },
      { type: "mrkdwn", text: `*Dates*\n${prettyDate(request.startDate)} → ${prettyDate(request.endDate)}` },
    ],
  },
  { type: "context", elements: [{ type: "mrkdwn", text: `<${APP_URL}|View in Indexed LMS>` }] },
];

const noticeBlocks = text => [{ type: "section", text: { type: "mrkdwn", text } }];

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const raw = await slack.readRawBody(req);

  // ── Gate 1: is this really from Slack? ───────────────────────────────────
  if (!slack.verifySlackSignature(raw, req.headers)) {
    console.warn("Rejected Slack payload: bad signature");
    return res.status(401).send("invalid signature");
  }

  let payload;
  try {
    const params = new URLSearchParams(raw);
    payload = JSON.parse(params.get("payload") || raw);
  } catch (err) {
    console.error("Unparseable Slack payload:", err.message);
    return res.status(400).send("bad payload");
  }

  if (payload.type !== "block_actions") return res.status(200).send("");
  const action = payload.actions?.[0];
  if (!action) return res.status(200).send("");

  let requestId;
  try {
    ({ requestId } = JSON.parse(action.value));
  } catch {
    return res.status(200).send("");
  }

  const decision = action.action_id === "approve_leave" ? "approved" : "rejected";

  // Slack shows a warning if it gets no answer within 3 seconds, so answer now
  // and do the work (sign-in, checks, update, messages) straight after.
  waitUntil(decide(payload, requestId, decision));
  return res.status(200).send("");
}

async function decide(payload, requestId, decision) {
  try {
    // Sign in as the LMS bot. It is an ordinary Firebase user whose entire
    // reach is spelled out in firestore.rules: flip a pending request to
    // approved or rejected, and nothing else, anywhere.
    const token = await botIdToken();

    const request = await getDoc("requests", String(requestId), token);
    if (!request) {
      await slack.replaceMessage(payload.response_url, noticeBlocks("That leave request no longer exists."), "Request not found");
      return;
    }

    // ── Gate 2: is the clicker allowed to decide this? ─────────────────────
    const clickerEmail = await slack.emailForUserId(payload.user?.id);
    const decider = clickerEmail ? await findUserByEmail(clickerEmail, token) : null;

    const mayDecide = decider && (decider.role === "admin" || request.managerId === decider.id);
    if (!mayDecide) {
      console.warn(`Blocked decision on ${requestId} by ${clickerEmail || payload.user?.id}`);
      await slack.replaceMessage(
        payload.response_url,
        noticeBlocks(":lock: Only the assigned manager or an admin can action this request."),
        "Not authorised"
      );
      return;
    }

    // ── Gate 3: has it already been decided? ───────────────────────────────
    if (request.status !== "pending") {
      await slack.replaceMessage(
        payload.response_url,
        noticeBlocks(`This request was already *${request.status}*. No change made.`),
        "Already decided"
      );
      return;
    }

    const employee = (await getDoc("users", request.userId, token)) || {};
    const approved = decision === "approved";

    await patchDoc(
      "requests",
      request.id,
      { status: decision, decidedAt: new Date().toISOString(), decidedBy: decider.id },
      token
    );

    await Promise.all([
      slack.replaceMessage(
        payload.response_url,
        outcomeBlocks(request, employee, decision, payload.user?.id),
        `Leave ${decision}`
      ),
      slack.dm(employee.email, `Your leave has been ${decision}`, [
        { type: "header", text: { type: "plain_text", text: approved ? "Leave approved" : "Leave rejected" } },
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: approved
              ? `Your leave has been *approved* by *${decider.name}*.`
              : `Your leave was *declined* by *${decider.name}*.`,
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
              ? `${request.halfDay && request.startDate === request.endDate ? `Your Slack status will show your ${request.halfDay} off on ${prettyDate(request.startDate)}.` : `Your Slack status is set to OOO until ${prettyDate(request.endDate)}.`}\n<${APP_URL}|View in Indexed LMS>`
              : `<${APP_URL}|View in Indexed LMS>`,
          },
        },
      ]),
      sendEmail(
        employee.email,
        `Your leave has been ${decision}`,
        layout({
          eyebrow: approved ? "Approved" : "Rejected",
          accent: approved ? BRAND.teal : BRAND.amber,
          heading: approved ? "Your leave is approved" : "Your leave was declined",
          body:
            `<p style="margin:0;">${
              approved
                ? `${decider.name} approved your request. Your Slack status will show OOO for the duration.`
                : `${decider.name} declined this request. Have a word with them if you need to.`
            }</p>` +
            detailTable([
              ["Type", request.type],
              ["From", prettyDate(request.startDate)],
              ["To", prettyDate(request.endDate)],
              ["Status", approved ? "Approved" : "Rejected"],
            ]) +
            button("View in Indexed LMS"),
        })
      ),
    ]);

    if (approved) await slack.setOOO(employee.email, request.type, request.startDate, request.endDate, request.halfDay && request.startDate === request.endDate ? request.halfDay : null);

    // Approved days go into Pulse as Leave (a rejection just clears anything stale).
    const settings = await getDoc("settings", "main", token);
    await syncToPulse({ ...request, status: decision }, employee.email, leave.holidaysFor(employee, settings));

    console.log(`${decision} ${requestId} by ${decider.email}`);
    return;
  } catch (err) {
    console.error("slack-actions failed:", err);
    return;
  }
}
