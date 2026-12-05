/*
 * Leave arithmetic, server side.
 *
 * A deliberate (small) duplicate of the parts of src/lib/leave.js that the
 * notifications need. The alternative was to let the browser post its own
 * balance figures and have the server repeat them into a manager's Slack
 * message — which would mean the number a manager approves against came from
 * the person asking for the leave. Keep the two files in step.
 */

export const ACCRUAL_PER_MONTH = 1.25;
export const ANNUAL_ENTITLEMENT = 15;
export const POLICY_START = "2026-01-01";
export const PAID_TYPES = ["Personal Leave", "Sick Leave"];

export const drawsOnAllowance = type => PAID_TYPES.includes(type);

export const EMPLOYMENT_TYPES = ["full_time_employee", "full_time_contractor", "not_covered"];
export const accruesLeave = user => (user?.employmentType || "full_time_employee") !== "not_covered";


export const parseISO = iso => new Date(`${iso}T00:00:00`);
export const isWeekend = d => [0, 6].includes(d.getDay());
const toISO = d => d.toLocaleDateString("en-CA");

export function datesBetween(startISO, endISO) {
  const out = [];
  if (!startISO || !endISO) return out;
  let cursor = parseISO(startISO);
  const last = parseISO(endISO);
  let guard = 0;
  while (cursor <= last && guard++ < 1500) {
    out.push(toISO(cursor));
    cursor = new Date(cursor.getTime() + 86400000);
  }
  return out;
}

export function parseHolidays(settings) {
  const raw = settings?.holidays;
  if (!raw) return [];
  try {
    const list = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(list) ? list.filter(h => h && h.date) : [];
  } catch {
    return [];
  }
}


export const countryOf = user => user?.country || "IN";

export const holidayApplies = () => true; // every company holiday applies to everyone, wherever they're based

export function holidaysFor(user, settings) {
  return parseHolidays(settings).filter(h => holidayApplies(h, countryOf(user)));
}

export function workingDays(startISO, endISO, holidays = []) {
  const skip = new Set(holidays.map(h => h.date));
  return datesBetween(startISO, endISO).filter(iso => !isWeekend(parseISO(iso)) && !skip.has(iso)).length;
}

/* A one-day request can be for half the day ("morning" or "afternoon"); it counts as 0.5. */
export const isHalfDay = request =>
  !!request && (request.halfDay === "morning" || request.halfDay === "afternoon") && request.startDate === request.endDate;
export const halfDayText = request => (isHalfDay(request) ? (request.halfDay === "morning" ? "morning off" : "afternoon off") : "");

export function requestDays(request, holidays = []) {
  const n = workingDays(request.startDate, request.endDate, holidays);
  return isHalfDay(request) && n > 0 ? 0.5 : n;
}

export const daysText = n => (n === 0.5 ? "half a day" : `${n} day${n === 1 ? "" : "s"}`);

function workingDaysInYear(request, year, holidays) {
  const skip = new Set(holidays.map(h => h.date));
  const n = datesBetween(request.startDate, request.endDate).filter(
    iso => iso.startsWith(String(year)) && !isWeekend(parseISO(iso)) && !skip.has(iso)
  ).length;
  return isHalfDay(request) && n > 0 ? 0.5 : n;
}

export function policy(settings) {
  return {
    perMonth: Number(settings?.accrualPerMonth ?? ACCRUAL_PER_MONTH),
    annual: Number(settings?.annualEntitlement ?? ANNUAL_ENTITLEMENT),
    startDate: settings?.policyStartDate || POLICY_START,
  };
}

export function accruedDays(user, settings, asOf = new Date()) {
  if (!accruesLeave(user)) return 0;
  const { perMonth, startDate } = policy(settings);
  const year = asOf.getFullYear();
  const policyStart = parseISO(startDate);
  if (policyStart.getFullYear() > year) return 0;

  let startMonth = 0;
  if (policyStart.getFullYear() === year) startMonth = Math.max(startMonth, policyStart.getMonth());
  if (user?.joinedAt) {
    const joined = parseISO(user.joinedAt);
    if (joined.getFullYear() > year) return 0;
    if (joined.getFullYear() === year) startMonth = Math.max(startMonth, joined.getMonth());
  }
  return Math.max(0, Number(((asOf.getMonth() - startMonth + 1) * perMonth).toFixed(2)));
}

/** Earned minus taken. Negative is allowed and expected. */
export function leavePosition(user, requests, settings, asOf = new Date()) {
  const holidays = holidaysFor(user, settings);
  const year = asOf.getFullYear();
  const mine = requests.filter(r => r.userId === user?.id && drawsOnAllowance(r.type));
  const sum = list => list.reduce((t, r) => t + workingDaysInYear(r, year, holidays), 0);

  const taken = sum(mine.filter(r => r.status === "approved"));
  const pending = sum(mine.filter(r => r.status === "pending"));
  const accrued = accruedDays(user, settings, asOf);
  const fullYear = accruedDays(user, settings, new Date(year, 11, 31));

  return {
    accrued,
    fullYear,
    taken,
    pending,
    balance: Number((accrued - taken).toFixed(2)),
    negative: accrued - taken < 0,
    overAnnual: Number(Math.max(0, taken - fullYear).toFixed(2)),
  };
}

/* ── Notice periods ───────────────────────────────────────────────────────
 * 3 working days for 1-2 days off, 2 weeks for 3 or more. */

export function noticeRequired(leaveDays) {
  return leaveDays >= 3
    ? { kind: "calendar", amount: 14, label: "2 weeks" }
    : { kind: "working", amount: 3, label: "3 working days" };
}

export function noticeShortfall(startISO, leaveDays, holidays = [], fromISO) {
  const from = fromISO || toISO(new Date());
  if (!startISO || leaveDays <= 0 || startISO <= from) {
    return leaveDays > 0 && startISO <= from
      ? { required: noticeRequired(leaveDays), given: 0, short: noticeRequired(leaveDays).amount }
      : null;
  }
  const required = noticeRequired(leaveDays);
  const span = datesBetween(from, startISO).slice(0, -1);
  const skip = new Set(holidays.map(h => h.date));
  const given =
    required.kind === "calendar"
      ? span.length
      : span.filter(iso => !isWeekend(parseISO(iso)) && !skip.has(iso)).length;
  return given >= required.amount ? null : { required, given, short: required.amount - given };
}
