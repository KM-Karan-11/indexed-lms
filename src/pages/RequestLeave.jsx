import { useMemo, useState } from "react";
import { Card, Button, Field, Input, Textarea, Avatar } from "../components/ui";
import {
  LEAVE_TYPES,
  LEAVE_META,
  parseHolidays,
  workingDays,
  calendarDays,
  datesBetween,
  balances,
  findOverlap,
  teammatesAway,
  formatDate,
  formatRange,
  todayISO,
  parseISO,
  isWeekend,
  holidayDateSet,
} from "../lib/leave";

export default function RequestLeave({ me, users, requests, settings, go, actions, busy }) {
  const [type, setType] = useState(LEAVE_TYPES[0]);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  const holidays = useMemo(() => parseHolidays(settings), [settings]);
  const manager = users.find(u => u.id === me.manager);
  const today = todayISO();

  const valid = start && end && end >= start;
  const working = valid ? workingDays(start, end, holidays) : 0;
  const calendar = valid ? calendarDays(start, end) : 0;

  const myBalance = useMemo(
    () => balances(me.id, requests, settings).find(b => b.type === type),
    [me.id, requests, settings, type]
  );

  const overlap = useMemo(
    () => (valid ? findOverlap(requests, me.id, start, end) : null),
    [valid, requests, me.id, start, end]
  );

  const away = useMemo(
    () => (valid ? teammatesAway(requests, me.id, start, end) : []),
    [valid, requests, me.id, start, end]
  );

  // Holidays and weekends inside the chosen span, so the day count is explicable.
  const skipped = useMemo(() => {
    if (!valid) return { weekend: 0, holidays: [] };
    const set = holidayDateSet(holidays);
    const span = datesBetween(start, end);
    return {
      weekend: span.filter(iso => isWeekend(parseISO(iso))).length,
      holidays: holidays.filter(h => span.includes(h.date) && !isWeekend(parseISO(h.date))),
    };
  }, [valid, start, end, holidays]);

  const wouldExceed =
    myBalance?.entitled !== null && myBalance !== undefined && myBalance.committed + working > myBalance.entitled;

  const submit = async () => {
    setError("");
    if (!start || !end) return setError("Pick a start and end date.");
    if (end < start) return setError("The end date is before the start date.");
    if (overlap) {
      return setError(
        `You already have ${overlap.status} leave covering ${formatRange(overlap.startDate, overlap.endDate)}.`
      );
    }
    if (working === 0) {
      return setError("Those dates are all weekends or company holidays — there's nothing to request.");
    }

    const ok = await actions.submitRequest({ type, startDate: start, endDate: end, reason: reason.trim() });
    if (ok) {
      setStart(""); setEnd(""); setReason(""); setType(LEAVE_TYPES[0]);
      go("dashboard");
    } else {
      setError("Couldn't submit that request. Try again in a moment.");
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Request leave</div>
          <h1>Book some time off</h1>
          <p className="lede">
            {manager ? `This goes to ${manager.name} for approval.` : "No manager is assigned to you yet — an admin will pick this up."}
          </p>
        </div>
      </div>

      <div className="layout">
        <div className="stack-lg">
          <Card title="Leave type">
            <div className="type-grid">
              {LEAVE_TYPES.map(t => (
                <button
                  key={t}
                  className="type-btn"
                  aria-pressed={type === t}
                  onClick={() => setType(t)}
                >
                  <b>{LEAVE_META[t].icon} {t}</b>
                  <small>{LEAVE_META[t].blurb}</small>
                </button>
              ))}
            </div>
          </Card>

          <Card title="Dates">
            <div className="form-row">
              <Field label="First day off">
                <Input type="date" value={start} min={undefined} onChange={e => {
                  setStart(e.target.value);
                  if (end && e.target.value > end) setEnd(e.target.value);
                }} />
              </Field>
              <Field label="Last day off">
                <Input type="date" value={end} min={start || undefined} onChange={e => setEnd(e.target.value)} />
              </Field>
            </div>

            {valid && (
              <div className="inner-card" style={{ marginTop: 16 }}>
                <div className="row-between">
                  <span className="strong">
                    {working} working day{working === 1 ? "" : "s"}
                  </span>
                  <span className="small muted">{calendar} calendar day{calendar === 1 ? "" : "s"}</span>
                </div>
                {(skipped.weekend > 0 || skipped.holidays.length > 0) && (
                  <p className="small muted" style={{ marginTop: 6 }}>
                    Not counted:{" "}
                    {[
                      skipped.weekend > 0 && `${skipped.weekend} weekend day${skipped.weekend === 1 ? "" : "s"}`,
                      skipped.holidays.length > 0 &&
                        skipped.holidays.map(h => h.name).join(", "),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                {start < today && (
                  <p className="small amber" style={{ marginTop: 6 }}>
                    This starts in the past. That's allowed, for backfilling — just check it's what you meant.
                  </p>
                )}
              </div>
            )}
          </Card>

          <Card title="Reason" sub="Optional, but it helps your manager decide quickly">
            <Textarea
              value={reason}
              onChange={e => setReason(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder="Anything useful for context…"
            />
          </Card>

          {error && <div className="banner amber" role="alert"><span className="small">{error}</span></div>}

          <div className="row">
            <Button variant="primary" size="lg" onClick={submit} disabled={busy || !valid}>
              {busy ? "Submitting…" : "Submit request"}
            </Button>
            <Button size="lg" onClick={() => go("dashboard")} disabled={busy}>Cancel</Button>
          </div>
        </div>

        <aside className="layout-side">
          <Card className="pad-sm" title={`${type} balance`}>
            {myBalance && (
              <>
                <div className="big-number">
                  {myBalance.remaining === null ? "∞" : Math.max(0, myBalance.remaining)}
                  <small> left</small>
                </div>
                <p className="small muted" style={{ marginTop: 6 }}>
                  {myBalance.taken} taken
                  {myBalance.pending > 0 && `, ${myBalance.pending} pending`}
                  {myBalance.entitled !== null && ` of ${myBalance.entitled}`}
                </p>
                {valid && working > 0 && myBalance.entitled !== null && (
                  <p className={`small ${wouldExceed ? "amber" : "muted"}`} style={{ marginTop: 10 }}>
                    {wouldExceed
                      ? `This request would put you ${myBalance.committed + working - myBalance.entitled} day(s) over. You can still submit it — your manager will see the same.`
                      : `After this: ${myBalance.entitled - myBalance.committed - working} day(s) left.`}
                  </p>
                )}
              </>
            )}
          </Card>

          {overlap && (
            <Card className="pad-sm warn" title="Clashes with your own leave">
              <p className="small">
                You already have <b>{overlap.status}</b> {overlap.type.toLowerCase()} from{" "}
                {formatRange(overlap.startDate, overlap.endDate)}.
              </p>
            </Card>
          )}

          {away.length > 0 && (
            <Card className="pad-sm" title="Also away then">
              {away.map(r => {
                const u = users.find(x => x.id === r.userId);
                return (
                  <div className="out-row" key={r.id}>
                    <Avatar user={u || { name: r.userName }} size={28} />
                    <span className="who">
                      <b>{u?.name || r.userName}</b>
                      <small>{formatRange(r.startDate, r.endDate)}</small>
                    </span>
                  </div>
                );
              })}
              <p className="tiny faint" style={{ marginTop: 10 }}>
                Just so you know — this doesn't stop you booking.
              </p>
            </Card>
          )}

          {manager && (
            <Card className="pad-sm" title="Goes to">
              <div className="row">
                <Avatar user={manager} size={34} />
                <span>
                  <b style={{ display: "block", fontWeight: 600 }}>{manager.name}</b>
                  <span className="small muted">{manager.jobTitle || manager.role}</span>
                </span>
              </div>
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}
