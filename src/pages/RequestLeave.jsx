import { useMemo, useState } from "react";
import { Card, Button, Field, Input, Textarea, Avatar, Balance } from "../components/ui";
import Calendar from "../components/Calendar";
import {
  LEAVE_TYPES,
  LEAVE_META,
  holidaysFor,
  docLinks,
  workingDays,
  calendarDays,
  datesBetween,
  leavePosition,
  drawsOnAllowance,
  noticeShortfall,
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
  const [halfDay, setHalfDay] = useState(""); // "", "morning" or "afternoon"
  const [error, setError] = useState("");

  const holidays = useMemo(() => holidaysFor(me, settings), [me, settings]);
  const manager = users.find(u => u.id === me.manager);
  const links = docLinks(settings);
  const today = todayISO();

  const valid = start && end && end >= start;
  const fullDays = valid ? workingDays(start, end, holidays) : 0;
  // Half a day is only possible when the request is a single working day.
  const canHalf = valid && start === end && fullDays === 1;
  const half = canHalf && halfDay ? halfDay : "";
  const working = half ? 0.5 : fullDays;
  const calendar = valid ? calendarDays(start, end) : 0;

  const position = useMemo(() => leavePosition(me, requests, settings), [me, requests, settings]);
  const deducts = drawsOnAllowance(type);

  const shortNotice = useMemo(
    () => (valid && working > 0 ? noticeShortfall(start, working, holidays) : null),
    [valid, working, start, holidays]
  );

  const overlap = useMemo(
    () => (valid ? findOverlap(requests, me.id, start, end) : null),
    [valid, requests, me.id, start, end]
  );

  // Only managers and admins see who else is away.
  const canSeeTeam = ["admin", "manager"].includes(me.role);

  const away = useMemo(
    () => (valid && canSeeTeam ? teammatesAway(requests, me.id, start, end) : []),
    [valid, canSeeTeam, requests, me.id, start, end]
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

  // After this request, where would they stand?
  const after = deducts ? Number((position.projected - working).toFixed(2)) : position.projected;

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

    const ok = await actions.submitRequest({ type, startDate: start, endDate: end, reason: reason.trim(), halfDay: half || null });
    if (ok) {
      setStart(""); setEnd(""); setReason(""); setHalfDay(""); setType(LEAVE_TYPES[0]);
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
          <p className="small" style={{ marginTop: 10 }}>
            You earn 1.25 days a month.{" "}
            <a href={links.policy} target="_blank" rel="noreferrer">Read the leave policy</a>
            {" · "}
            <a href={links.handbook} target="_blank" rel="noreferrer">How to request leave</a>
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

          <Card title="Dates" sub="Click your first day off, then your last. Company holidays are marked — they're never deducted.">
            <Calendar
              start={start}
              end={end}
              onChange={(s, e) => { setStart(s); setEnd(e); setError(""); }}
              holidays={holidays}
              myRequests={requests.filter(r => r.userId === me.id)}
              teamAway={canSeeTeam ? requests.filter(r => r.userId !== me.id && r.status === "approved") : []}
            />

            <details style={{ marginTop: 16 }}>
              <summary className="small muted" style={{ cursor: "pointer" }}>Or type the dates</summary>
              <div className="form-row" style={{ marginTop: 12 }}>
                <Field label="First day off">
                  <Input type="date" value={start} onChange={e => {
                    setStart(e.target.value);
                    if (end && e.target.value > end) setEnd(e.target.value);
                  }} />
                </Field>
                <Field label="Last day off">
                  <Input type="date" value={end} min={start || undefined} onChange={e => setEnd(e.target.value)} />
                </Field>
              </div>
            </details>

            {valid && (
              <div className="inner-card" style={{ marginTop: 16 }}>
                <div className="row-between">
                  <span className="strong">
                    {half ? "Half a day" : `${working} working day${working === 1 ? "" : "s"}`}
                  </span>
                  <span className="small muted">{calendar} calendar day{calendar === 1 ? "" : "s"}</span>
                </div>
                {canHalf && (
                  <div className="row" role="radiogroup" aria-label="How much of the day" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    {[["", "Full day"], ["morning", "Morning off"], ["afternoon", "Afternoon off"]].map(([v, label]) => (
                      <Button key={v || "full"} size="sm" variant={halfDay === v ? "primary" : undefined}
                        role="radio" aria-checked={halfDay === v} onClick={() => setHalfDay(v)}>
                        {label}
                      </Button>
                    ))}
                  </div>
                )}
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
          <Card className="pad-sm" title="Your balance">
            <Balance position={position} compact />
            {!deducts && (
              <p className="small muted" style={{ marginTop: 12 }}>
                {type} doesn't come out of your allowance — it's recorded, not deducted.
              </p>
            )}
            {deducts && valid && working > 0 && (
              <p className={`small ${after < 0 ? "amber" : "muted"}`} style={{ marginTop: 12 }}>
                {after < 0
                  ? `After this you'd be ${Math.abs(after)} day(s) overdrawn. That's allowed — no pay is deducted now, and the months ahead fill the gap.`
                  : `After this you'd have ${after} day(s) left.`}
              </p>
            )}
          </Card>

          {shortNotice && (
            <Card className="pad-sm warn" title="Short notice">
              <p className="small">
                The policy asks for <b>{shortNotice.required.label}</b> for leave of{" "}
                {working >= 3 ? "3 days or more" : "1–2 days"}. You're giving{" "}
                {shortNotice.given}.
              </p>
              <p className="tiny faint" style={{ marginTop: 8 }}>
                You can still submit — your manager will see that notice was short.
              </p>
            </Card>
          )}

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
