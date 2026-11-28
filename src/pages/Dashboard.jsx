import { useMemo, useState } from "react";
import { Card, Button, Meter, EmptyState } from "../components/ui";
import { RequestList, LeaveDetail, AwayList } from "../components/requests";
import {
  balances,
  parseHolidays,
  todayISO,
  outOn,
  formatDate,
  LEAVE_META,
  workingDays,
  datesBetween,
} from "../lib/leave";

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

export default function Dashboard({ me, users, requests, settings, go, actions, busy }) {
  const [open, setOpen] = useState(null);
  const holidays = useMemo(() => parseHolidays(settings), [settings]);
  const today = todayISO();

  const mine = useMemo(
    () => requests.filter(r => r.userId === me.id).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")),
    [requests, me.id]
  );

  const myBalances = useMemo(
    () => balances(me.id, requests, settings),
    [me.id, requests, settings]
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

  const personal = myBalances.find(b => b.type === "Personal Leave");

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
            {personal && personal.remaining !== null
              ? `${personal.remaining} day${personal.remaining === 1 ? "" : "s"} of leave left`
              : "Your leave at a glance"}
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
          <Card title="Your balance" sub={`${new Date().getFullYear()} · working days, weekends and holidays excluded`}>
            <div className="stack" style={{ gap: 18 }}>
              {myBalances.map(b => (
                <Meter
                  key={b.type}
                  label={b.type}
                  icon={LEAVE_META[b.type]?.icon}
                  taken={b.taken}
                  pending={b.pending}
                  entitled={b.entitled}
                  over={b.over}
                />
              ))}
            </div>
            <p className="tiny faint" style={{ marginTop: 16 }}>
              Solid bar is taken, faded is pending approval.
            </p>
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
          <Card className="pad-sm" title="Off today">
            <AwayList requests={awayToday} users={users} />
          </Card>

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
                const d = workingDays(r.startDate, r.endDate, holidays);
                return (
                  <button className="out-row" key={r.id} onClick={() => setOpen(r)} style={{ width: "100%", background: "none", border: 0, borderTop: "1px solid var(--line)", cursor: "pointer", textAlign: "left" }}>
                    <span className="who">
                      <b>{who?.name || r.userName}</b>
                      <small>{r.type} · {d} day{d === 1 ? "" : "s"}</small>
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
