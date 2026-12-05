import * as slack from "./slack.js";
import * as leave from "./leave.js";

/*
 * Keep Slack statuses in step with approved leave. Run often (Pulse calls it every 10 minutes): a status is
 * set in the first 30 minutes of its phase (12 AM two days before → "Upcoming out of office", 12 AM on the
 * first day off → "Out of office"), so people can still change their status afterwards without it being put
 * back. With `full`, everyone's current status is set regardless, as a once-a-day safety net.
 */
const WINDOW_MS = 30 * 60 * 1000;

export async function syncLeaveStatuses({ users, requests, settings, now = new Date(), full = false }) {
  const byId = Object.fromEntries(users.map(u => [u.id, u]));
  const out = { set: [], skipped: [] };
  for (const r of requests.filter(x => x.status === "approved")) {
    const user = byId[r.userId];
    if (!user?.email || user.active === false) continue;
    const st = slack.leaveStatus(r, user, leave.holidaysFor(user, settings), now);
    if (!st) continue;
    if (!full && now - st.from > WINDOW_MS) continue;
    const err = await slack.setOOO(user.email, st);
    if (err) out.skipped.push(`${user.name}: ${err}`); else out.set.push(`${user.name}: ${st.text}`);
  }
  if (out.set.length || out.skipped.length) console.log("Leave statuses:", JSON.stringify(out));
  return out;
}
