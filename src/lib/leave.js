/*
 * Leave arithmetic and entitlements.
 *
 * The old build counted raw calendar days, so a Friday-to-Monday break cost
 * four days of leave and a public holiday inside a trip cost a day too. Here a
 * leave day means a working day: weekends and company holidays are skipped.
 */

export const LEAVE_TYPES = ["Personal Leave", "Sick Leave", "Unpaid Leave", "Others"];

export const LEAVE_META = {
  "Personal Leave": { icon: "🌴", blurb: "Holiday, time off, personal matters" },
  "Sick Leave": { icon: "🤒", blurb: "Illness or medical appointments" },
  "Unpaid Leave": { icon: "💸", blurb: "Time off beyond your entitlement" },
  Others: { icon: "✨", blurb: "Anything that doesn't fit the rest" },
};

/*
 * Leave policy (effective 1 January 2026)
 * ───────────────────────────────────
 * Everyone earns a single pooled allowance: 1.25 days per month, 15 a year.
 * Personal and sick leave both draw on it. Unpaid Leave does not — it is
 * tracked, never deducted. The leave year starts on 1 January; someone who
 * joins mid-year starts earning from their joining month.
 *
 * Going negative is allowed and deducts no pay at the time: later months fill
 * the gap. Pay is only affected at quarter-end (if the full 15 is already
 * spent), at year-end (any remaining negative), or on final settlement.
 */

export const ACCRUAL_PER_MONTH = 1.25;
export const ANNUAL_ENTITLEMENT = 15;
export const POLICY_START = "2026-01-01";

/** Leave types that come out of the paid allowance. */
export const PAID_TYPES = ["Personal Leave", "Sick Leave"];

export const drawsOnAllowance = type => PAID_TYPES.includes(type);

export const STATUSES = ["pending", "approved", "rejected", "cancelled"];

export const STATUS_LABEL = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};


/* ── Where the written policy lives ─────────────────────────────────────── */
/* Defaults point at the Google Doc. Admins can repoint them in Admin →
   Leave policy without needing a deploy. */

export const DEFAULT_POLICY_URL =
  "https://docs.google.com/document/d/1AFpor5kvrYAok4fdPkASC-QHX7hlTPMGHH0Augr6Yys/edit?tab=t.whxd1vu76v2x";
export const DEFAULT_HANDBOOK_URL =
  "https://docs.google.com/document/d/1AFpor5kvrYAok4fdPkASC-QHX7hlTPMGHH0Augr6Yys/edit?tab=t.0";

export const docLinks = settings => ({
  policy: settings?.policyUrl || DEFAULT_POLICY_URL,
  handbook: settings?.handbookUrl || DEFAULT_HANDBOOK_URL,
});

/* ── Dates ──────────────────────────────────────────────────────────────── */

export const todayISO = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local

export const parseISO = iso => new Date(`${iso}T00:00:00`);

export const formatDate = (iso, opts = { day: "numeric", month: "short", year: "numeric" }) =>
  iso ? parseISO(iso).toLocaleDateString("en-GB", opts) : "—";

export const formatRange = (start, end) =>
  start === end
    ? formatDate(start)
    : `${formatDate(start, { day: "numeric", month: "short" })} → ${formatDate(end)}`;

export const isWeekend = date => [0, 6].includes(date.getDay());

export const addDays = (date, n) => {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
};

export const toISO = date => date.toLocaleDateString("en-CA");

/** Every ISO date from start to end inclusive. */
export function datesBetween(startISO, endISO) {
  const out = [];
  if (!startISO || !endISO) return out;
  let cursor = parseISO(startISO);
  const last = parseISO(endISO);
  if (last < cursor) return out;
  // Guard against a typo producing a decade-long loop.
  let guard = 0;
  while (cursor <= last && guard++ < 1500) {
    out.push(toISO(cursor));
    cursor = addDays(cursor, 1);
  }
  return out;
}

/* ── Holidays ───────────────────────────────────────────────────────────── */

/** Settings store holidays as a JSON string; tolerate both shapes. */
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

export const holidayDateSet = holidays => new Set(holidays.map(h => h.date));


/* ── Where people are ───────────────────────────────────────────────────── */
/* Where each person is based is kept for reference. Company holidays are the
   same for everyone (the agreed Indian list); any other day off comes from
   the 15 days of leave. */

export const COUNTRIES = [
  { value: "IN", label: "India", flag: "🇮🇳" },
  { value: "NG", label: "Nigeria", flag: "🇳🇬" },
];

export const REGIONS = [
  { value: "all", label: "Everyone", short: "All" },
  { value: "IN", label: "India only", short: "India" },
  { value: "NG", label: "Nigeria only", short: "Nigeria" },
];

export const countryOf = user => user?.country || "IN";

export const countryLabel = code =>
  COUNTRIES.find(c => c.value === code)?.label || code;

export const regionLabel = region =>
  REGIONS.find(r => r.value === (region || "all"))?.short || "All";

/** Does this holiday apply to someone in that country? */
export const holidayApplies = () => true; // every company holiday applies to everyone, wherever they're based

/** Only the holidays that actually give this person a day off. */
export function holidaysFor(user, settings) {
  const country = countryOf(user);
  return parseHolidays(settings).filter(h => holidayApplies(h, country));
}

/* ── Day counting ───────────────────────────────────────────────────────── */

/** Calendar days inclusive — what the leave physically spans. */
export const calendarDays = (startISO, endISO) => datesBetween(startISO, endISO).length;

/**
 * Working days inclusive: weekends and company holidays don't count.
 * This is what gets deducted from a balance.
 */
export function workingDays(startISO, endISO, holidays = []) {
  const skip = holidayDateSet(holidays);
  return datesBetween(startISO, endISO).filter(iso => !isWeekend(parseISO(iso)) && !skip.has(iso)).length;
}

/* ── Half days ─────────────────────────────────────────────────────────── */
/* A one-day request can be for half the day: `halfDay` is "morning" or
   "afternoon", and it counts as 0.5 of a day everywhere. */

export const HALF_DAY_LABEL = { morning: "Morning off", afternoon: "Afternoon off" };
export const isHalfDay = request =>
  !!request && (request.halfDay === "morning" || request.halfDay === "afternoon") && request.startDate === request.endDate;
export const halfDayLabel = request => (isHalfDay(request) ? HALF_DAY_LABEL[request.halfDay] : "");

/** How many days a request takes: its working days, or 0.5 for a half day. */
export function requestDays(request, holidays = []) {
  const n = workingDays(request.startDate, request.endDate, holidays);
  return isHalfDay(request) && n > 0 ? 0.5 : n;
}

/** "half a day", "1 day", "3 days". */
export const daysText = n => (n === 0.5 ? "half a day" : `${n} day${n === 1 ? "" : "s"}`);

/** Working days of a request that fall inside a given calendar year. */
export function workingDaysInYear(request, year, holidays = []) {
  const skip = holidayDateSet(holidays);
  const n = datesBetween(request.startDate, request.endDate).filter(
    iso => iso.startsWith(String(year)) && !isWeekend(parseISO(iso)) && !skip.has(iso)
  ).length;
  return isHalfDay(request) && n > 0 ? 0.5 : n;
}

/* ── Accrual and balances ───────────────────────────────────────────────── */

export function policy(settings) {
  return {
    perMonth: Number(settings?.accrualPerMonth ?? ACCRUAL_PER_MONTH),
    annual: Number(settings?.annualEntitlement ?? ANNUAL_ENTITLEMENT),
    startDate: settings?.policyStartDate || POLICY_START,
  };
}

/**
 * Days earned so far this year.
 *
 * Earning begins at whichever is latest: 1 January, the month the policy took
 * effect, or the month the person joined. Each month's 1.25 lands at the start
 * of that month, so by the end of April someone who has been here all year has
 * earned 5 days (4 x 1.25) — the worked example in the policy.
 */
export function accruedDays(user, settings, asOf = new Date()) {
  if (!accruesLeave(user)) return 0;
  const { perMonth, startDate } = policy(settings);
  const year = asOf.getFullYear();

  const policyStart = parseISO(startDate);
  if (policyStart.getFullYear() > year) return 0;

  // Candidate start months, as month indexes within `year`.
  let startMonth = 0; // January
  if (policyStart.getFullYear() === year) startMonth = Math.max(startMonth, policyStart.getMonth());
  if (user?.joinedAt) {
    const joined = parseISO(user.joinedAt);
    if (joined.getFullYear() > year) return 0;
    if (joined.getFullYear() === year) startMonth = Math.max(startMonth, joined.getMonth());
  }

  const monthsEarned = asOf.getMonth() - startMonth + 1;
  return Math.max(0, Number((monthsEarned * perMonth).toFixed(2)));
}

/** Full-year entitlement for this person, pro-rated if they started mid-year. */
export function yearEntitlement(user, settings, year = new Date().getFullYear()) {
  const december = new Date(year, 11, 31);
  return accruedDays(user, settings, december);
}

/**
 * Someone's leave position for a year, as the policy defines it.
 *
 * Personal and sick leave draw on one pooled allowance. Unpaid Leave and
 * Others are tracked but never deducted. Going negative is allowed — later
 * months fill the gap — so `balance` is deliberately allowed below zero.
 */
export function leavePosition(user, requests, settings, asOf = new Date()) {
  const holidays = holidaysFor(user, settings);
  const year = asOf.getFullYear();
  const { annual } = policy(settings);
  const mine = requests.filter(r => r.userId === user?.id);

  const sum = (list) => list.reduce((t, r) => t + workingDaysInYear(r, year, holidays), 0);

  const paid = mine.filter(r => drawsOnAllowance(r.type));
  const taken = sum(paid.filter(r => r.status === "approved"));
  const pending = sum(paid.filter(r => r.status === "pending"));
  const unpaid = sum(mine.filter(r => !drawsOnAllowance(r.type) && r.status === "approved"));

  const accrued = accruedDays(user, settings, asOf);
  const fullYear = yearEntitlement(user, settings, year);
  const balance = Number((accrued - taken).toFixed(2));
  const projected = Number((accrued - taken - pending).toFixed(2));

  const byType = LEAVE_TYPES.map(type => ({
    type,
    taken: sum(mine.filter(r => r.type === type && r.status === "approved")),
    pending: sum(mine.filter(r => r.type === type && r.status === "pending")),
  }));

  return {
    year,
    accrues: accruesLeave(user),
    accrued,       // earned so far this year
    fullYear,      // what they will have earned by 31 December
    taken,         // approved personal + sick, in working days
    pending,       // awaiting a decision
    unpaid,        // approved unpaid / other leave, never deducted
    balance,       // accrued - taken; negative is allowed
    projected,     // balance if everything pending is approved
    annual,        // the headline 15
    negative: balance < 0,
    // Taking more than the full year's entitlement is what triggers a
    // quarter-end deduction; a negative balance alone does not.
    overAnnual: Number(Math.max(0, taken - fullYear).toFixed(2)),
    byType,
  };
}

/* ── Notice periods ─────────────────────────────────────────────────────── */

/** The policy asks for 3 working days' notice for 1-2 days off, 2 weeks for 3+. */
export function noticeRequired(leaveDays) {
  return leaveDays >= 3
    ? { kind: "calendar", amount: 14, label: "2 weeks" }
    : { kind: "working", amount: 3, label: "3 working days" };
}

/** How much notice is actually being given, counted to the first day off. */
export function noticeGiven(startISO, holidays = [], from = todayISO()) {
  if (!startISO || startISO <= from) return { working: 0, calendar: 0 };
  const span = datesBetween(from, startISO).slice(0, -1); // exclude the leave day itself
  const skip = holidayDateSet(holidays);
  return {
    calendar: span.length,
    working: span.filter(iso => !isWeekend(parseISO(iso)) && !skip.has(iso)).length,
  };
}

/** Null when the notice period is met, otherwise what is short. */
export function noticeShortfall(startISO, leaveDays, holidays = [], from = todayISO()) {
  if (!startISO || leaveDays <= 0) return null;
  const required = noticeRequired(leaveDays);
  const given = noticeGiven(startISO, holidays, from);
  const actual = required.kind === "calendar" ? given.calendar : given.working;
  if (actual >= required.amount) return null;
  return { required, given: actual, short: required.amount - actual };
}


/* ── Who the policy covers ──────────────────────────────────────────────── */
/* "Full-time employees and full-time contractors. Part-time contractors,
   freelancers and interns aren't covered: their time off is set by their own
   agreements." Everyone already on the roster is treated as full-time unless
   an admin says otherwise. */

export const EMPLOYMENT_TYPES = [
  { value: "full_time_employee", label: "Full-time employee", accrues: true },
  { value: "full_time_contractor", label: "Full-time contractor", accrues: true },
  { value: "not_covered", label: "Part-time, freelance or intern", accrues: false },
];

export const accruesLeave = user =>
  EMPLOYMENT_TYPES.find(t => t.value === (user?.employmentType || "full_time_employee"))?.accrues ?? true;

/* ── The leave year ─────────────────────────────────────────────────────── */
/* Balances don't carry over. Whatever is unused on 31 December is gone, and
   whatever is negative is deducted from that month's pay. */

export function yearEnd(year = new Date().getFullYear()) {
  return `${year}-12-31`;
}

export function daysLeftInYear(from = todayISO()) {
  return Math.max(0, datesBetween(from, yearEnd(Number(from.slice(0, 4)))).length - 1);
}

/* ── Stale approvals ────────────────────────────────────────────────────── */
/* The handbook tells people to nudge after 2 working days without an answer. */

export function workingDaysSince(iso, holidays = [], to = todayISO()) {
  if (!iso) return 0;
  const from = iso.slice(0, 10);
  if (from >= to) return 0;
  const skip = holidayDateSet(holidays);
  return datesBetween(from, to).slice(1).filter(d => !isWeekend(parseISO(d)) && !skip.has(d)).length;
}

export const isStale = (request, holidays = []) =>
  request.status === "pending" && workingDaysSince(request.createdAt, holidays) >= 2;

/* ── Conflicts & overlaps ───────────────────────────────────────────────── */

export const isLive = r => r.status === "approved" || r.status === "pending";

/** Does this request cover the given date? */
export const coversDate = (request, iso) => request.startDate <= iso && request.endDate >= iso;

export const outOn = (requests, iso, { approvedOnly = true } = {}) =>
  requests.filter(r => (approvedOnly ? r.status === "approved" : isLive(r)) && coversDate(r, iso));

/** Another live request by the same person covering any of these dates. */
export function findOverlap(requests, userId, startISO, endISO, ignoreId = null) {
  const span = new Set(datesBetween(startISO, endISO));
  return (
    requests.find(
      r =>
        r.userId === userId &&
        r.id !== ignoreId &&
        isLive(r) &&
        datesBetween(r.startDate, r.endDate).some(iso => span.has(iso))
    ) || null
  );
}

/** Teammates already off during the proposed dates — useful context, not a block. */
export function teammatesAway(requests, userId, startISO, endISO) {
  const span = new Set(datesBetween(startISO, endISO));
  const seen = new Map();
  requests
    .filter(r => r.userId !== userId && r.status === "approved")
    .forEach(r => {
      if (datesBetween(r.startDate, r.endDate).some(iso => span.has(iso)) && !seen.has(r.userId)) {
        seen.set(r.userId, r);
      }
    });
  return [...seen.values()];
}
