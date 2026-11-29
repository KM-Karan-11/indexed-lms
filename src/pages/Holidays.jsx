import { useMemo, useState } from "react";
import { Card, Button, Field, Input, Select, EmptyState } from "../components/ui";
import {
  parseHolidays, todayISO, formatDate, parseISO, datesBetween,
  REGIONS, regionLabel, holidayApplies, countryOf, countryLabel,
} from "../lib/leave";

/* The 2027 public holidays agreed with Anjan: 10 Indian holidays for everyone. One on a Saturday moves to the
   Friday before, one on a Sunday to the Monday after. Eid and the Diwali/Holi dates follow the lunar calendar. */
const HOLIDAYS_2027 = [
  ["2027-01-01", "New Year's Day"],
  ["2027-01-26", "Republic Day"],
  ["2027-03-09", "Eid al-Fitr (subject to moon sighting)"],
  ["2027-03-22", "Holi"],
  ["2027-03-26", "Good Friday"],
  ["2027-08-16", "Independence Day (in lieu of 15 Aug, a Sunday)"],
  ["2027-10-01", "Gandhi Jayanti (in lieu of 2 Oct, a Saturday)"],
  ["2027-10-28", "Diwali (Choti Diwali)"],
  ["2027-10-29", "Diwali (Lakshmi Puja)"],
  ["2027-12-24", "Christmas (in lieu of 25 Dec, a Saturday)"],
];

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

  /* One click adds the agreed 2027 list (skipping any date already set for everyone). */
  const missing2027 = HOLIDAYS_2027.filter(([date]) => !holidays.some(h => h.date === date && (h.region || "all") === "all"));
  const add2027 = async () => {
    if (!window.confirm(`Add ${missing2027.length} public holidays for 2027, for everyone?`)) return;
    const stamp = Date.now();
    const added = missing2027.map(([date, name], i) => ({ id: `h-${stamp}-${i}`, date, name, region: "all" }));
    const ok = await actions.saveHolidays([...holidays, ...added]);
    if (!ok) setError("Couldn't add the 2027 holidays. Try again.");
  };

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

          {isAdmin && missing2027.length > 0 && (
            <Card className="pad-sm" title="2027 public holidays">
              <p className="small muted" style={{ marginBottom: 10 }}>
                The 10 Indian public holidays for 2027, for everyone. Weekend ones are moved to the Friday before or the Monday after.
              </p>
              <Button variant="primary" onClick={add2027} disabled={busy}>Add the 2027 public holidays ({missing2027.length})</Button>
            </Card>
          )}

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
