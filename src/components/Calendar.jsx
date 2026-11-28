import { useMemo, useState } from "react";
import { Button } from "./ui";
import {
  toISO,
  parseISO,
  isWeekend,
  todayISO,
  holidayDateSet,
  datesBetween,
  formatDate,
} from "../lib/leave";

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Pick a leave range by clicking two dates.
 *
 * The point of showing a calendar rather than two date boxes is that the
 * things which decide how much leave costs — weekends, company holidays, days
 * teammates are already off — are visible while you choose, instead of being
 * explained afterwards.
 *
 * First click sets the start. Second click sets the end. Clicking before the
 * start, or clicking the start again, begins a new range.
 */
export default function Calendar({ start, end, onChange, holidays = [], myRequests = [], teamAway = [] }) {
  const today = todayISO();
  const anchor = start || today;
  const [view, setView] = useState(() => {
    const d = parseISO(anchor);
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [hovered, setHovered] = useState(null);

  const holidaySet = useMemo(() => holidayDateSet(holidays), [holidays]);
  const holidayName = iso => holidays.find(h => h.date === iso)?.name;

  // Days this person already has booked, so they can't double-book blind.
  const mine = useMemo(() => {
    const set = new Set();
    myRequests
      .filter(r => ["approved", "pending"].includes(r.status))
      .forEach(r => datesBetween(r.startDate, r.endDate).forEach(d => set.add(d)));
    return set;
  }, [myRequests]);

  // Days a teammate is already away — context, never a block.
  const away = useMemo(() => {
    const map = new Map();
    teamAway.forEach(r =>
      datesBetween(r.startDate, r.endDate).forEach(d => map.set(d, (map.get(d) || 0) + 1))
    );
    return map;
  }, [teamAway]);

  const first = new Date(view.year, view.month, 1);
  const daysInMonth = new Date(view.year, view.month + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // Monday-first

  const cells = [
    ...Array(lead).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => toISO(new Date(view.year, view.month, i + 1))),
  ];

  const shift = delta => {
    const next = new Date(view.year, view.month + delta, 1);
    setView({ year: next.getFullYear(), month: next.getMonth() });
  };

  const pick = iso => {
    if (!start || end || iso < start) onChange(iso, "");
    else onChange(start, iso);
  };

  // While choosing the end date, preview the range under the cursor.
  const previewEnd = end || (start && hovered && hovered >= start ? hovered : null);
  const inRange = iso => start && previewEnd && iso >= start && iso <= previewEnd;

  return (
    <div>
      <div className="cal-head">
        <Button size="sm" onClick={() => shift(-1)} aria-label="Previous month">←</Button>
        <b>{MONTHS[view.month]} {view.year}</b>
        <Button size="sm" onClick={() => shift(1)} aria-label="Next month">→</Button>
      </div>

      <div className="cal-grid" role="grid" onMouseLeave={() => setHovered(null)}>
        {DOW.map(d => <div className="cal-dow" key={d}>{d}</div>)}

        {cells.map((iso, i) => {
          if (!iso) return <div key={`pad-${i}`} />;

          const weekend = isWeekend(parseISO(iso));
          const holiday = holidaySet.has(iso);
          const booked = mine.has(iso);
          const others = away.get(iso) || 0;
          const past = iso < today;
          const selected = iso === start || iso === end;

          const classes = [
            "cal-pick",
            weekend && "wknd",
            holiday && "holiday",
            past && "past",
            booked && "booked",
            inRange(iso) && "in-range",
            selected && "selected",
            iso === today && "today",
          ].filter(Boolean).join(" ");

          const title = [
            formatDate(iso),
            holiday && `${holidayName(iso)} — company holiday, not deducted`,
            weekend && !holiday && "Weekend, not deducted",
            booked && "You already have leave on this day",
            others > 0 && `${others} teammate${others === 1 ? "" : "s"} away`,
          ].filter(Boolean).join(" · ");

          return (
            <button
              type="button"
              key={iso}
              className={classes}
              title={title}
              aria-label={title}
              aria-pressed={selected || undefined}
              onMouseEnter={() => setHovered(iso)}
              onClick={() => pick(iso)}
            >
              <span className="d">{Number(iso.slice(-2))}</span>
              <span className="mark">
                {holiday ? "hol" : booked ? "•" : others > 0 ? `${others}` : ""}
              </span>
            </button>
          );
        })}
      </div>

      <div className="legend" style={{ marginTop: 12, fontSize: 13 }}>
        <span><i className="cal-key selected" /> Your dates</span>
        <span><i className="cal-key holiday" /> Company holiday</span>
        <span><i className="cal-key booked" /> Already booked</span>
        <span><i className="cal-key today" /> Today</span>
      </div>

      {start && !end && (
        <p className="small muted" style={{ marginTop: 10 }}>
          Now pick your last day off. For a single day, click {formatDate(start)} again.
        </p>
      )}
    </div>
  );
}
