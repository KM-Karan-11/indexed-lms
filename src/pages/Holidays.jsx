import { useMemo, useState } from "react";
import { Card, Button, Field, Input, Select, EmptyState } from "../components/ui";
import {
  parseHolidays, todayISO, formatDate, parseISO, datesBetween,
  REGIONS, regionLabel, holidayApplies, countryOf, countryLabel,
} from "../lib/leave";

const MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];

export default function Holidays({ me, settings, actions, busy }) {
  const [form, setForm] = useState({ date: "", name: "", region: "all" });
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");

  const isAdmin = me.role === "admin";
  const holidays = useMemo(() => parseHolidays(settings), [settings]);
  const today = todayISO();

  const sorted = useMemo(() => [...holidays].sort((a, b) => a.date.localeCompare(b.date)), [holidays]);
  const upcoming = sorted.filter(h => h.date >= today);
  const next = upcoming[0] || null;

  const byYear = useMemo(() => {
    const groups = {};
    sorted.forEach(h => {
      const year = h.date.slice(0, 4);
      (groups[year] ||= []).push(h);
    });
    return groups;
  }, [sorted]);

  const save = async () => {
    setError("");
    if (!form.date || !form.name.trim()) return setError("Both a date and a name are needed.");
    const clash = holidays.find(
      h => h.date === form.date && h.id !== editing &&
           (h.region || "all") === (form.region || "all")
    );
    if (clash) return setError(`${formatDate(form.date)} is already set as “${clash.name}” for the same people.`);

    const entry = {
      id: editing || `h-${Date.now()}`,
      date: form.date,
      name: form.name.trim(),
      region: form.region || "all",
    };
    const next = editing ? holidays.map(h => (h.id === editing ? entry : h)) : [...holidays, entry];

    const ok = await actions.saveHolidays(next);
    if (ok) {
      setForm({ date: "", name: "", region: "all" });
      setEditing(null);
    } else {
      setError("Couldn't save that. Try again.");
    }
  };

  const remove = async holiday => {
    if (!window.confirm(`Remove ${holiday.name} on ${formatDate(holiday.date)}?`)) return;
    await actions.saveHolidays(holidays.filter(h => h.id !== holiday.id));
  };

  const startEdit = holiday => {
    setEditing(holiday.id);
    setForm({ date: holiday.date, name: holiday.name, region: holiday.region || "all" });
    setError("");
  };

  const daysAway = iso => datesBetween(today, iso).length - 1;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Holidays</div>
          <h1>Company holidays</h1>
          <p className="lede">
            These days never come out of leave balances — they're skipped automatically when leave is counted.
            A holiday marked for one country only applies to people there; you're in {countryLabel(countryOf(me))}.
          </p>
        </div>
      </div>

      <div className="layout">
        <div className="stack-lg">
          {Object.keys(byYear).length === 0 ? (
            <Card>
              <EmptyState title="No holidays set yet">
                <p className="small">
                  {isAdmin ? "Add the first one using the form." : "An admin hasn't added any yet."}
                </p>
              </EmptyState>
            </Card>
          ) : (
            Object.entries(byYear)
              .sort(([a], [b]) => b.localeCompare(a))
              .map(([year, list]) => (
                <Card key={year} title={year} sub={`${list.length} holiday${list.length === 1 ? "" : "s"}`}>
                  <div className="scroll-x">
                    <table className="data">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Day</th>
                          <th>Holiday</th>
                          <th>Applies to</th>
                          {isAdmin && <th className="num">Actions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {list.map(h => {
                          const past = h.date < today;
                          return (
                            <tr key={h.id} style={past ? { opacity: 0.5 } : undefined}>
                              <td className="nowrap">
                                {formatDate(h.date, { day: "numeric", month: "short" })}
                                {h.date === today && <span className="tag" style={{ marginLeft: 8 }}>Today</span>}
                              </td>
                              <td className="muted">
                                {parseISO(h.date).toLocaleDateString("en-GB", { weekday: "long" })}
                              </td>
                              <td className="strong">{h.name}</td>
                              <td>
                                <span className={`tag ${(h.region || "all") === "all" ? "" : "plain"}`}>
                                  {regionLabel(h.region)}
                                </span>
                                {!holidayApplies(h, countryOf(me)) && (
                                  <span className="tiny faint" style={{ marginLeft: 8 }}>not yours</span>
                                )}
                              </td>
                              {isAdmin && (
                                <td className="num nowrap">
                                  <Button size="sm" onClick={() => startEdit(h)} disabled={busy}>Edit</Button>{" "}
                                  <Button size="sm" variant="danger" onClick={() => remove(h)} disabled={busy}>Remove</Button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              ))
          )}
        </div>

        <aside className="layout-side">
          <Card className="pad-sm" title="Next up">
            {next ? (
              <>
                <div className="big-number" style={{ fontSize: 26 }}>{next.name}</div>
                <p className="small muted" style={{ marginTop: 6 }}>
                  {formatDate(next.date)} ·{" "}
                  {daysAway(next.date) === 0 ? "today" : `in ${daysAway(next.date)} day${daysAway(next.date) === 1 ? "" : "s"}`}
                </p>
                <p className="tiny faint" style={{ marginTop: 10 }}>
                  {upcoming.length} holiday{upcoming.length === 1 ? "" : "s"} still to come.
                </p>
              </>
            ) : (
              <p className="muted small">Nothing upcoming.</p>
            )}
          </Card>

          {isAdmin && (
            <Card className="pad-sm" title={editing ? "Edit holiday" : "Add a holiday"}>
              <div className="stack">
                <Field label="Date">
                  <Input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} />
                </Field>
                <Field label="Name">
                  <Input
                    value={form.name}
                    onChange={e => setForm({ ...form, name: e.target.value })}
                    placeholder="Diwali, Christmas Day…"
                    maxLength={60}
                  />
                </Field>
                <Field
                  label="Applies to"
                  hint="Pick a country for a national holiday. Everyone is the default."
                >
                  <Select value={form.region} onChange={e => setForm({ ...form, region: e.target.value })}>
                    {REGIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                  </Select>
                </Field>
                {error && <p className="error-text">{error}</p>}
                <div className="row">
                  <Button variant="primary" onClick={save} disabled={busy}>
                    {editing ? "Save changes" : "Add holiday"}
                  </Button>
                  {editing && (
                    <Button onClick={() => { setEditing(null); setForm({ date: "", name: "" }); setError(""); }} disabled={busy}>
                      Cancel
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}
