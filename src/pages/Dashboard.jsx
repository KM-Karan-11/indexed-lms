import { useMemo, useState } from "react";
import { Card, Button, Balance, TypeBreakdown, EmptyState } from "../components/ui";
import { RequestList, LeaveDetail, AwayList } from "../components/requests";
import {
  leavePosition,
  holidaysFor,
  daysLeftInYear,
  parseHolidays,
  todayISO,
  outOn,
  formatDate,
  LEAVE_META,
  requestDays,
  daysText,
  datesBetween,
} from "../lib/leave";

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

export default function Dashboard({ me, users, requests, settings, go, actions, busy }) {
  const [open, setOpen] = useState(null);
  const holidays = useMemo(() => holidaysFor(me, settings), [me, settings]);
  const today = todayISO();
  // Who else is off is management information, not everyone's business.
  const canSeeTeam = ["admin", "manager"].includes(me.role);

  const mine = useMemo(
    () => requests.filter(r => r.userId === me.id).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")),
    [requests, me.id]
  );

  const position = useMemo(
    () => leavePosition(me, requests, settings),
    [me, requests, settings]
  );

  const awaitingMe = useMemo(
    () => requests.filter(r => r.status === "pending" && r.managerId === me.id),
    [requests, me.id]
  );

  const awayToday = useMemo(() => outOn(requests, today), [requests, today]);

  const upcoming = useMemo(
    () =>
      mine
        .filter(r => r.status === "approved" && r.endDate >= today)
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0] || null,
    [mine, today]
  );

  const nextHoliday = useMemo(
    () => [...holidays].sort((a, b) => a.date.localeCompare(b.date)).find(h => h.date >= today) || null,
    [holidays, today]
  );



  const daysUntil = iso => datesBetween(today, iso).length - 1;

  return (
    <>
      {open && (
        <LeaveDetail
          request={open}
          users={users}
          settings={settings}
          me={me}
          busy={busy}
          onClose={() => setOpen(null)}
          onDecide={async (r, d) => { await actions.decide(r, d); setOpen(null); }}
          onCancel={async r => { await actions.cancel(r); setOpen(null); }}
        />
      )}

      <div className="page-head">
        <div>
          <div className="eyebrow">{greeting()}, {me.name?.split(" ")[0]}</div>
          <h1>
            {position.accrues === false
              ? "Your leave"
              : position.negative
                ? `${Math.abs(position.balance)} day${Math.abs(position.balance) === 1 ? "" : "s"} overdrawn`
                : `${position.balance} day${position.balance === 1 ? "" : "s"} of leave left`}
          </h1>
          <p className="lede">
            {upcoming
              ? `Next off: ${formatDate(upcoming.startDate)} — ${daysUntil(upcoming.startDate) <= 0 ? "that's today" : `in ${daysUntil(upcoming.startDate)} days`}.`
              : "Nothing booked at the moment."}
          </p>
        </div>
        <Button variant="primary" size="lg" onClick={() => go("request")}>Request leave</Button>
      </div>

      {awaitingMe.length > 0 && (
        <div className="banner teal">
          <span>
            <b>{awaitingMe.length}</b> request{awaitingMe.length === 1 ? "" : "s"} waiting on your approval.
          </span>
          <Button size="sm" variant="teal-outline" onClick={() => go("approvals")}>Review</Button>
        </div>
      )}

      <div className="layout">
        <div className="stack-lg">
          <Card
            title="Your balance"
            sub={`${position.year} · you earn 1.25 days a month, weekends and company holidays excluded`}
          >
            <Balance position={position} />
            {position.negative && (
              <p className="small amber" style={{ marginTop: 14 }}>
                You're ahead of what you've earned. No pay is deducted now — the months
                still to come fill the gap. Anything still negative on 31 December is
                deducted then.
              </p>
            )}
            {position.overAnnual > 0 && (
              <p className="small amber" style={{ marginTop: 10 }}>
                You've taken {position.overAnnual} day(s) beyond your full year's
                entitlement, which is deducted at the next quarter-end.
              </p>
            )}
            {position.accrues !== false && (
              <p className="small muted" style={{ marginTop: 14 }}>
                Leave doesn't carry over. Whatever you haven't used by{" "}
                <b className="teal">31 December</b> lapses — {daysLeftInYear()} days to go.
                {position.balance > 0 && " Worth booking something in."}
              </p>
            )}
            <h3 style={{ marginTop: 22, fontSize: 15 }}>This year, by type</h3>
            <TypeBreakdown byType={position.byType} meta={LEAVE_META} />
            {position.unpaid > 0 && (
              <p className="tiny faint" style={{ marginTop: 10 }}>
                {position.unpaid} day(s) of unpaid leave are recorded but never deducted
                from your balance.
              </p>
            )}
          </Card>

          <Card
            title="Your requests"
            sub={mine.length ? `${mine.length} in total` : undefined}
            actions={mine.length > 6 ? <Button size="sm" onClick={() => go("team")}>See all</Button> : null}
          >
            <RequestList
              requests={mine.slice(0, 6)}
              users={users}
              holidays={holidays}
              onOpen={setOpen}
              empty={{
                title: "No leave requested yet",
                body: <p className="small">When you book time off it'll show up here.</p>,
              }}
            />
          </Card>
        </div>

        <aside className="layout-side">
          {canSeeTeam && (
            <Card className="pad-sm" title="Off today">
              <AwayList requests={awayToday} users={users} />
            </Card>
          )}

          {upcoming && (
            <Card className="pad-sm accent" title="Before you go">
              <p className="small muted" style={{ marginBottom: 10 }}>
                {formatDate(upcoming.startDate)} is approved. Work through this before
                your last working day.
              </p>
              <ul className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
                <li>Slack status — set automatically, check it looks right</li>
                <li>Post in #indexed-out-of-office with your dates and cover</li>
                <li>Block Google Calendar as Out of office</li>
                <li>Turn on your Gmail auto-reply and update your signature</li>
                <li>Hand over open client work</li>
                <li>Indexed Pulse — your leave days are added as Leave automatically</li>
              </ul>
            </Card>
          )}

          <Card className="pad-sm" title="Next company holiday">
            {nextHoliday ? (
              <div>
                <div className="big-number" style={{ fontSize: 28 }}>{nextHoliday.name}</div>
                <div className="small muted" style={{ marginTop: 4 }}>
                  {formatDate(nextHoliday.date)} ·{" "}
                  {daysUntil(nextHoliday.date) === 0 ? "today" : `in ${daysUntil(nextHoliday.date)} days`}
                </div>
              </div>
            ) : (
              <p className="muted small">No holidays on the calendar.</p>
            )}
            <Button size="sm" className="btn-block" style={{ marginTop: 14 }} onClick={() => go("holidays")}>
              View calendar
            </Button>
          </Card>

          {awaitingMe.length > 0 && (
            <Card className="pad-sm accent" title={`Awaiting you (${awaitingMe.length})`}>
              {awaitingMe.slice(0, 4).map(r => {
                const who = users.find(u => u.id === r.userId);
                const d = requestDays(r, holidays);
                return (
                  <button className="out-row" key={r.id} onClick={() => setOpen(r)} style={{ width: "100%", background: "none", border: 0, borderTop: "1px solid var(--line)", cursor: "pointer", textAlign: "left" }}>
                    <span className="who">
                      <b>{who?.name || r.userName}</b>
                      <small>{r.type} · {daysText(d)}</small>
                    </span>
                  </button>
                );
              })}
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}
