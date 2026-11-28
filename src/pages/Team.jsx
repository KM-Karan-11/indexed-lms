import { useMemo, useState } from "react";
import { Card, Button, Input, Select, Field, Avatar, EmptyState } from "../components/ui";
import { RequestList, LeaveDetail, AwayList } from "../components/requests";
import {
  parseHolidays,
  holidayDateSet,
  todayISO,
  toISO,
  parseISO,
  isWeekend,
  formatDate,
  outOn,
  STATUSES,
  STATUS_LABEL,
  LEAVE_TYPES,
  datesBetween,
} from "../lib/leave";

const MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Month grid showing who's off and which days are company holidays. */
function TeamCalendar({ month, setMonth, requests, users, holidays, me }) {
  const first = new Date(month.year, month.month, 1);
  const daysInMonth = new Date(month.year, month.month + 1, 0).getDate();
  // Monday-first offset.
  const lead = (first.getDay() + 6) % 7;
  const holidaySet = holidayDateSet(holidays);
  const today = todayISO();

  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(toISO(new Date(month.year, month.month, d)));

  const shift = delta => {
    const next = new Date(month.year, month.month + delta, 1);
    setMonth({ year: next.getFullYear(), month: next.getMonth() });
  };

  return (
    <Card className="pad-sm">
      <div className="cal-head">
        <Button size="sm" onClick={() => shift(-1)} aria-label="Previous month">←</Button>
        <b>{MONTH_NAMES[month.month]} {month.year}</b>
        <Button size="sm" onClick={() => shift(1)} aria-label="Next month">→</Button>
      </div>

      <div className="cal-grid" role="grid">
        {DOW.map(d => <div className="cal-dow" key={d}>{d}</div>)}
        {cells.map((iso, i) => {
          if (!iso) return <div key={`pad-${i}`} />;
          const off = outOn(requests, iso);
          const isHoliday = holidaySet.has(iso);
          const weekend = isWeekend(parseISO(iso));
          const mineOff = off.some(r => r.userId === me.id);
          const classes = [
            "cal-day",
            weekend && "wknd",
            isHoliday && "holiday",
            !isHoliday && !weekend && off.length > 0 && "leave",
            iso === today && "today",
          ].filter(Boolean).join(" ");

          const title = [
            formatDate(iso),
            isHoliday && holidays.find(h => h.date === iso)?.name,
            off.length > 0 && `${off.length} off`,
          ].filter(Boolean).join(" · ");

          return (
            <div className={classes} key={iso} title={title}>
              <span style={{ fontWeight: mineOff ? 700 : 400 }}>{Number(iso.slice(-2))}</span>
              <span className="mark">
                {isHoliday ? "hol" : off.length > 0 ? `${off.length}` : ""}
              </span>
            </div>
          );
        })}
      </div>

      <div className="legend" style={{ marginTop: 14, fontSize: 13 }}>
        <span><i className="cal-key leave" /> Someone off</span>
        <span><i className="cal-key holiday" /> Company holiday</span>
        <span><i className="cal-key today" /> Today</span>
      </div>
    </Card>
  );
}

export default function Team({ me, users, requests, settings, actions, busy }) {
  const [open, setOpen] = useState(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [type, setType] = useState("all");
  const [person, setPerson] = useState("all");
  const now = new Date();
  const [month, setMonth] = useState({ year: now.getFullYear(), month: now.getMonth() });

  const holidays = useMemo(() => parseHolidays(settings), [settings]);
  const today = todayISO();
  const isAdmin = me.role === "admin";

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return requests
      .filter(r => status === "all" || r.status === status)
      .filter(r => type === "all" || r.type === type)
      .filter(r => person === "all" || r.userId === person)
      .filter(r => {
        if (!term) return true;
        const who = users.find(u => u.id === r.userId)?.name || r.userName || "";
        return who.toLowerCase().includes(term) || r.type.toLowerCase().includes(term) || (r.reason || "").toLowerCase().includes(term);
      })
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
  }, [requests, users, search, status, type, person]);

  const awayToday = useMemo(() => outOn(requests, today), [requests, today]);
  const awaySoon = useMemo(() => {
    const horizon = datesBetween(today, toISO(new Date(Date.now() + 14 * 86400000)));
    const set = new Set(horizon);
    return requests
      .filter(r => r.status === "approved" && r.startDate > today && set.has(r.startDate))
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
  }, [requests, today]);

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
          <div className="eyebrow">Team</div>
          <h1>Who's off, and when</h1>
          <p className="lede">
            {awayToday.length
              ? `${awayToday.length} ${awayToday.length === 1 ? "person is" : "people are"} off today.`
              : "Everyone's in today."}
          </p>
        </div>
      </div>

      <div className="layout">
        <div className="stack-lg">
          <TeamCalendar
            month={month}
            setMonth={setMonth}
            requests={requests}
            users={users}
            holidays={holidays}
            me={me}
          />

          <Card title="All leave" sub={`${visible.length} request${visible.length === 1 ? "" : "s"}`}>
            <div className="filters" style={{ marginBottom: 16 }}>
              <Field label="Search">
                <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, type or reason" />
              </Field>
              <Field label="Person">
                <Select value={person} onChange={e => setPerson(e.target.value)}>
                  <option value="all">Everyone</option>
                  {[...users].sort((a, b) => (a.name || "").localeCompare(b.name || "")).map(u => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Type">
                <Select value={type} onChange={e => setType(e.target.value)}>
                  <option value="all">All types</option>
                  {LEAVE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </Select>
              </Field>
              <Field label="Status">
                <Select value={status} onChange={e => setStatus(e.target.value)}>
                  <option value="all">All statuses</option>
                  {STATUSES.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </Select>
              </Field>
            </div>

            <RequestList
              requests={visible.slice(0, 60)}
              users={users}
              holidays={holidays}
              onOpen={setOpen}
              showWho
              empty={{ title: "Nothing matches those filters" }}
            />
            {visible.length > 60 && (
              <p className="tiny faint" style={{ marginTop: 12 }}>
                Showing the 60 most recent of {visible.length}. Narrow the filters to see the rest.
              </p>
            )}
          </Card>
        </div>

        <aside className="layout-side">
          <Card className="pad-sm" title="Off today">
            <AwayList requests={awayToday} users={users} />
          </Card>

          <Card className="pad-sm" title="Off in the next two weeks">
            {awaySoon.length ? (
              awaySoon.slice(0, 8).map(r => {
                const u = users.find(x => x.id === r.userId);
                return (
                  <div className="out-row" key={r.id}>
                    <Avatar user={u || { name: r.userName }} size={28} />
                    <span className="who">
                      <b>{u?.name || r.userName}</b>
                      <small>from {formatDate(r.startDate)}</small>
                    </span>
                  </div>
                );
              })
            ) : (
              <p className="muted small">Nothing booked in the next fortnight.</p>
            )}
          </Card>
        </aside>
      </div>
    </>
  );
}
