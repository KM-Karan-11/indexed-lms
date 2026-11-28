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

/** Annual allowance per type. `null` means uncapped — tracked, never blocked. */
export const DEFAULT_ENTITLEMENTS = {
  "Personal Leave": 24,
  "Sick Leave": 12,
  "Unpaid Leave": null,
  Others: null,
};

export const STATUSES = ["pending", "approved", "rejected", "cancelled"];

export const STATUS_LABEL = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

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

/** Working days of a request that fall inside a given calendar year. */
export function workingDaysInYear(request, year, holidays = []) {
  const skip = holidayDateSet(holidays);
  return datesBetween(request.startDate, request.endDate).filter(
    iso => iso.startsWith(String(year)) && !isWeekend(parseISO(iso)) && !skip.has(iso)
  ).length;
}

/* ── Balances ───────────────────────────────────────────────────────────── */

export function entitlements(settings) {
  const stored = settings?.entitlements;
  let parsed = {};
  if (stored) {
    try {
      parsed = typeof stored === "string" ? JSON.parse(stored) : stored;
    } catch {
      parsed = {};
    }
  }
  return { ...DEFAULT_ENTITLEMENTS, ...parsed };
}

/**
 * A person's leave position for one year.
 *
 * `taken` counts approved leave; `pending` counts what's awaiting a decision so
 * nobody books themselves past their allowance while a request is in flight.
 */
export function balances(userId, requests, settings, year = new Date().getFullYear()) {
  const holidays = parseHolidays(settings);
  const allowance = entitlements(settings);
  const mine = requests.filter(r => r.userId === userId);

  return LEAVE_TYPES.map(type => {
    const ofType = mine.filter(r => r.type === type);
    const taken = ofType
      .filter(r => r.status === "approved")
      .reduce((sum, r) => sum + workingDaysInYear(r, year, holidays), 0);
    const pending = ofType
      .filter(r => r.status === "pending")
      .reduce((sum, r) => sum + workingDaysInYear(r, year, holidays), 0);
    const entitled = allowance[type] ?? null;
    return {
      type,
      entitled,
      taken,
      pending,
      committed: taken + pending,
      remaining: entitled === null ? null : entitled - taken - pending,
      over: entitled !== null && taken + pending > entitled,
    };
  });
}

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
