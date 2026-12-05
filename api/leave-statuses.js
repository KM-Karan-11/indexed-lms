import { botIdToken, listDocs } from "./_lib/fire.js";
import { syncLeaveStatuses } from "./_lib/leave-statuses.js";

/* Called every 10 minutes by Pulse's scheduler (Bearer LMS_PULSE_SECRET) or with CRON_SECRET. */
export default async function handler(req, res) {
  const auth = req.headers.authorization || "";
  const ok = [process.env.LMS_PULSE_SECRET, process.env.CRON_SECRET].some(s => s && auth === `Bearer ${s}`);
  if (!ok) return res.status(401).json({ error: "unauthorised" });
  try {
    const token = await botIdToken();
    const [users, requests, settingsDocs] = await Promise.all([listDocs("users", token), listDocs("requests", token), listDocs("settings", token)]);
    const settings = settingsDocs.find(s => s.id === "main") || {};
    return res.status(200).json({ ok: true, ...(await syncLeaveStatuses({ users, requests, settings })) });
  } catch (err) {
    console.error("leave-statuses failed:", err);
    return res.status(500).json({ error: err.message });
  }
}
