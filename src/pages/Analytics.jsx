import { useMemo, useState } from "react";
import { Card, Field, Select, Avatar, EmptyState } from "../components/ui";
import {
  parseHolidays,
  workingDays,
  workingDaysInYear,
  LEAVE_TYPES,
  LEAVE_META,
  STATUSES,
  STATUS_LABEL,
  policy,
  leavePosition,
} from "../lib/leave";

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

const TYPE_COLOUR = {
  "Personal Leave": "var(--teal)",
  "Sick Leave": "var(--amber)",
  "Unpaid Leave": "var(--internal)",
  Others: "var(--teal-dark)",
};

export default function Analytics({ users, requests, settings }) {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const [type, setType] = useState("all");
  const [status, setStatus] = useState("approved");

  const holidays = useMemo(() => parseHolidays(settings), [settings]); // all regions
  const rules = useMemo(() => policy(settings), [settings]);

  const years = useMemo(() => {
    const set = new Set(requests.map(r => r.startDate?.slice(0, 4)).filter(Boolean));
    set.add(String(thisYear));
    return [...set].sort().reverse();
  }, [requests, thisYear]);

  const scope = useMemo(
    () =>
      requests
        .filter(r => year === "all" || r.startDate?.startsWith(year))
        .filter(r => type === "all" || r.type === type)
        .filter(r => status === "all" || r.status === status),
    [requests, year, type, status]
  );

  const daysOf = r =>
    year === "all"
      ? workingDays(r.startDate, r.endDate, holidays)
      : workingDaysInYear(r, Number(year), holidays);

  const totalDays = scope.reduce((sum, r) => sum + daysOf(r), 0);

  const perPerson = useMemo(() => {
    const rows = users
      .map(u => {
        const theirs = scope.filter(r => r.userId === u.id);
        const days = theirs.reduce((sum, r) => sum + daysOf(r), 0);
        const bal = year === "all" ? null : leavePosition(u, requests, settings, new Date(Number(year), 11, 31));
        return { user: u, count: theirs.length, days, bal };
      })
      .filter(r => r.count > 0);
    return rows.sort((a, b) => b.days - a.days);
  }, [users, scope, requests, settings, year, holidays]);

  const perType = useMemo(
    () =>
      LEAVE_TYPES.map(t => {
        const theirs = scope.filter(r => r.type === t);
        return { type: t, count: theirs.length, days: theirs.reduce((sum, r) => sum + daysOf(r), 0) };
      }).filter(t => t.count > 0),
    [scope, holidays, year]
  );

  const perMonth = useMemo(() => {
    const counts = Array(12).fill(0);
    scope.forEach(r => {
      const m = Number(r.startDate?.slice(5, 7)) - 1;
      if (m >= 0 && m < 12) counts[m] += daysOf(r);
    });
    return counts;
  }, [scope, holidays, year]);

  const maxPerson = Math.max(...perPerson.map(p => p.days), 1);
  const maxType = Math.max(...perType.map(t => t.days), 1);
  const maxMonth = Math.max(...perMonth, 1);

  const pendingCount = requests.filter(r => r.status === "pending").length;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Analytics</div>
          <h1>Leave across the team</h1>
          <p className="lede">Days are working days — weekends and company holidays are already stripped out.</p>
        </div>
      </div>

      <div className="filters">
        <Field label="Year">
          <Select value={year} onChange={e => setYear(e.target.value)}>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
            <option value="all">All time</option>
          </Select>
        </Field>
        <Field label="Leave type">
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

      <div className="kpis">
        <div className="stat">
          <div className="label">Days taken</div>
          <div className="value">{totalDays}</div>
          <span className="delta">{scope.length} request{scope.length === 1 ? "" : "s"}</span>
        </div>
        <div className="stat">
          <div className="label">People who took leave</div>
          <div className="value">{perPerson.length}<small> / {users.length}</small></div>
        </div>
        <div className="stat">
          <div className="label">Average per person</div>
          <div className="value">{perPerson.length ? (totalDays / perPerson.length).toFixed(1) : "0"}<small> days</small></div>
        </div>
        <div className="stat">
          <div className="label">Awaiting approval</div>
          <div className="value" style={{ color: pendingCount ? "var(--amber)" : undefined }}>{pendingCount}</div>
          <span className="delta">across all time</span>
        </div>
      </div>

      {scope.length === 0 ? (
        <Card><EmptyState title="No leave matches those filters" /></Card>
      ) : (
        <div className="grid-auto-lg">
          <Card title="By person" sub={year === "all" ? undefined : `Allowance: ${rules.perMonth}/month, ${rules.annual} a year`}>
            {perPerson.map(({ user, days, count, bal }) => (
              <div className="barrow" key={user.id}>
                <div className="barrow-top">
                  <span className="row" style={{ gap: 8 }}>
                    <Avatar user={user} size={24} />
                    <span>{user.name}</span>
                  </span>
                  <span className="strong">
                    {days}<span className="muted small"> d · {count} req</span>
                  </span>
                </div>
                <div className="bar thin">
                  <span style={{ width: `${(days / maxPerson) * 100}%`, background: bal?.negative ? "var(--amber)" : "var(--teal)" }} />
                </div>
              </div>
            ))}
          </Card>

          <Card title="By leave type">
            {perType.map(({ type: t, days, count }) => (
              <div className="barrow" key={t}>
                <div className="barrow-top">
                  <span>{LEAVE_META[t]?.icon} {t}</span>
                  <span className="strong">{days}<span className="muted small"> d · {count} req</span></span>
                </div>
                <div className="bar thin">
                  <span style={{ width: `${(days / maxType) * 100}%`, background: TYPE_COLOUR[t] }} />
                </div>
              </div>
            ))}
            <div className="legend" style={{ marginTop: 14 }}>
              {perType.map(({ type: t }) => (
                <span key={t}><i className="swatch" style={{ background: TYPE_COLOUR[t] }} /> {t}</span>
              ))}
            </div>
          </Card>

          <Card title="When leave is taken" sub="By month the leave starts">
            <div style={{ display: "flex", gap: 4, alignItems: "flex-end", height: 150, marginTop: 8 }}>
              {perMonth.map((days, i) => (
                <div key={MONTHS[i]} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
                  <span className="tiny muted">{days || ""}</span>
                  <div
                    title={`${MONTHS[i]}: ${days} days`}
                    style={{
                      width: "100%",
                      height: `${Math.max(2, (days / maxMonth) * 108)}px`,
                      background: days ? "var(--teal)" : "var(--track)",
                      borderRadius: "3px 3px 0 0",
                    }}
                  />
                  <span className="tiny faint">{MONTHS[i]}</span>
                </div>
              ))}
            </div>
          </Card>

          {year !== "all" && (
            <Card title="Balances" sub={`${year} · earned minus taken. Negative is allowed.`}>
              <div className="scroll-x">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th className="num">Earned</th>
                      <th className="num">Taken</th>
                      <th className="num">Pending</th>
                      <th className="num">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users
                      .map(u => ({ u, b: leavePosition(u, requests, settings, new Date(Number(year), 11, 31)) }))
                      .filter(({ b }) => b.taken > 0 || b.pending > 0)
                      .sort((a, b) => a.b.balance - b.b.balance)
                      .map(({ u, b }) => (
                        <tr key={u.id}>
                          <td>{u.name}</td>
                          <td className="num muted">{b.fullYear}</td>
                          <td className="num">{b.taken}</td>
                          <td className="num">{b.pending || <span className="empty">—</span>}</td>
                          <td className={`num strong ${b.negative ? "amber" : ""}`}>{b.balance}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              <p className="tiny faint" style={{ marginTop: 12 }}>
                Earned is the full year's entitlement by 31 December. Anything still
                negative on that date is deducted from the December payroll or invoice.
              </p>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
