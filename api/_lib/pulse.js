import { datesBetween, isWeekend, parseISO } from "./leave.js";

/*
 * Tell Indexed Pulse about a leave decision, so approved days show up there as Leave
 * and cancelled or rejected ones come back out. Needs LMS_PULSE_SECRET (the same value
 * set on Pulse). Never throws: Pulse being down must not break an approval.
 */
const PULSE_URL = process.env.PULSE_URL || "https://indexedpulse.up.railway.app";

export async function syncToPulse(request, employeeEmail, holidays = []) {
  const secret = process.env.LMS_PULSE_SECRET;
  if (!secret || !employeeEmail) return { ok: false, error: "not configured" };
  const skip = new Set(holidays.map(h => h.date));
  const days = datesBetween(request.startDate, request.endDate).filter(d => !isWeekend(parseISO(d)) && !skip.has(d));
  // Company holidays inside the leave go in too (as Public holiday), so the whole week reads as filled in Pulse.
  const holidayDays = datesBetween(request.startDate, request.endDate).filter(d => !isWeekend(parseISO(d)) && skip.has(d));
  try {
    const res = await fetch(`${PULSE_URL}/api/lms/leave`, {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({
        email: employeeEmail, requestId: request.id, status: request.status, type: request.type, days, holidays: holidayDays,
        halfDay: request.startDate === request.endDate ? request.halfDay || null : null,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.ok) console.warn("Pulse sync failed:", res.status, body.error || "");
    else if (body.skipped?.length) console.warn("Pulse sync skipped:", JSON.stringify(body.skipped));
    return body;
  } catch (err) {
    console.warn("Pulse sync failed:", err.message);
    return { ok: false, error: err.message };
  }
}

/** Send the company holiday list to Pulse, which fills each one in for everyone as Leave › Public holiday. */
export async function syncHolidaysToPulse(holidays = []) {
  const secret = process.env.LMS_PULSE_SECRET;
  if (!secret) return { ok: false, error: "not configured" };
  try {
    const res = await fetch(`${PULSE_URL}/api/lms/holidays`, {
      method: "POST",
      signal: AbortSignal.timeout(20000),
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ holidays: holidays.map(h => ({ date: h.date, name: h.name })) }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.ok) console.warn("Pulse holiday sync failed:", res.status, body.error || "");
    else console.log(`Pulse holidays: ${body.added} added, ${body.removed} removed${body.skipped?.length ? `, skipped ${body.skipped.join("; ")}` : ""}`);
    return body;
  } catch (err) {
    console.warn("Pulse holiday sync failed:", err.message);
    return { ok: false, error: err.message };
  }
}
