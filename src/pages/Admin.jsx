import { useEffect, useMemo, useState } from "react";
import { Card, Button, Field, Input, Select, Avatar, Modal, EmptyState, StatusTag } from "../components/ui";
import { policy, leavePosition, formatDate, EMPLOYMENT_TYPES, COUNTRIES, countryOf } from "../lib/leave";
import { inspect, run as runMigration } from "../lib/migrate";

/* Shown only while v1 data still needs tidying. Runs as the signed-in admin,
   so it needs no key or service account of any kind. */
function FinishSetup({ notify }) {
  const [state, setState] = useState(null);
  const [log, setLog] = useState([]);
  const [running, setRunning] = useState(false);

  const look = () => inspect().then(setState).catch(err => console.warn("inspect failed:", err.message));
  useEffect(() => { look(); }, []);

  if (!state?.required && !log.length) return null;

  const go = async () => {
    setRunning(true);
    setLog([]);
    try {
      await runMigration(line => setLog(prev => [...prev, line]));
      notify("Setup finished.");
      await look();
    } catch (err) {
      console.error("Migration failed:", err);
      notify("Setup couldn't finish — see the console.", "error");
    } finally {
      setRunning(false);
    }
  };

  const todo = state ? [
    state.withPassword && `${state.withPassword} stored password${state.withPassword === 1 ? "" : "s"} to delete`,
    state.withProfile && `${state.withProfile} set${state.withProfile === 1 ? "" : "s"} of personal details to move into restricted storage`,
    state.needsLowercase && `${state.needsLowercase} email address${state.needsLowercase === 1 ? "" : "es"} to normalise`,
    state.needsPolicy && "the leave policy (1.25 days a month, 15 a year)",
    state.needsAdminList && "the admin list the security rules read",
  ].filter(Boolean) : [];

  return (
    <Card className={state?.required ? "warn" : "accent"} title="Finish setup" sub="One-time tidy-up of data from the old version">
      {todo.length > 0 && (
        <>
          <p className="small">Still to do:</p>
          <ul className="small muted" style={{ margin: "8px 0 16px", paddingLeft: 20 }}>
            {todo.map(item => <li key={item}>{item}</li>)}
          </ul>
        </>
      )}
      {log.length > 0 && (
        <div className="inner-card" style={{ marginBottom: 16 }}>
          {log.map((line, i) => <div className="small" key={i}>{line}</div>)}
        </div>
      )}
      {state?.required && (
        <>
          <Button variant="primary" onClick={go} disabled={running}>
            {running ? "Working…" : "Run setup"}
          </Button>
          <p className="tiny faint" style={{ marginTop: 12 }}>
            Leave requests are not touched. Safe to run more than once.
          </p>
        </>
      )}
    </Card>
  );
}

const ROLES = [
  ["member", "Member — requests leave"],
  ["manager", "Manager — also approves their reports"],
  ["admin", "Admin — full access to everything"],
];

export default function Admin({ me, users, requests, settings, actions, busy, domain }) {
  const [tab, setTab] = useState("people");
  const [form, setForm] = useState({ name: "", email: "", role: "member", manager: "", country: "IN" });
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState({
    role: "member", manager: "", active: true, joinedAt: "",
    employmentType: "full_time_employee", country: "IN",
  });
  const [error, setError] = useState("");
  const [rules, setRules] = useState(() => policy(settings));

  const managers = useMemo(
    () => users.filter(u => ["manager", "admin"].includes(u.role)).sort((a, b) => (a.name || "").localeCompare(b.name || "")),
    [users]
  );

  const sorted = useMemo(
    () => [...users].sort((a, b) => (a.name || "").localeCompare(b.name || "")),
    [users]
  );

  const reportsOf = id => users.filter(u => u.manager === id).length;

  const addPerson = async () => {
    setError("");
    const email = form.email.trim().toLowerCase();
    if (!form.name.trim() || !email) return setError("Name and email are both needed.");
    if (!email.endsWith(`@${domain}`)) {
      return setError(`Email must be on @${domain} — that's the only domain that can sign in.`);
    }
    if (users.some(u => u.email?.toLowerCase() === email)) return setError("Someone already has that email.");

    const ok = await actions.addUser({
      name: form.name.trim(),
      email,
      role: form.role,
      manager: form.manager || null,
      country: form.country,
      joinedAt: form.joinedAt || null,
    });
    if (ok) setForm({ name: "", email: "", role: "member", manager: "", country: "IN", joinedAt: "" });
    else setError("Couldn't add them. Try again.");
  };

  const openEdit = user => {
    setEditing(user);
    setEditForm({
      role: user.role || "member",
      manager: user.manager || "",
      active: user.active !== false,
      joinedAt: user.joinedAt || "",
      employmentType: user.employmentType || "full_time_employee",
      country: countryOf(user),
    });
  };

  const saveEdit = async () => {
    const ok = await actions.updateUser(editing.id, {
      role: editForm.role,
      manager: editForm.manager || null,
      active: editForm.active,
      joinedAt: editForm.joinedAt || null,
      employmentType: editForm.employmentType,
      country: editForm.country,
    });
    if (ok) setEditing(null);
  };

  const removePerson = async user => {
    const theirRequests = requests.filter(r => r.userId === user.id).length;
    const message =
      `Remove ${user.name}?\n\n` +
      `Their ${theirRequests} leave record${theirRequests === 1 ? "" : "s"} stay in the system for reporting, ` +
      `but they'll lose access immediately.\n\nDeactivating instead keeps everything and is reversible.`;
    if (!window.confirm(message)) return;
    await actions.removeUser(user.id);
  };

  const savePolicy = async () => {
    await actions.savePolicy({
      accrualPerMonth: Math.max(0, Number(rules.perMonth) || 0),
      annualEntitlement: Math.max(0, Number(rules.annual) || 0),
      policyStartDate: rules.startDate,
    });
  };

  return (
    <>
      {editing && (
        <Modal onClose={() => setEditing(null)} labelledBy="edit-person-title">
          <div className="modal-head">
            <Avatar user={editing} size={40} />
            <div>
              <h2 id="edit-person-title" style={{ fontSize: 18 }}>{editing.name}</h2>
              <div className="small muted">{editing.email}</div>
            </div>
          </div>

          <div className="stack">
            <Field label="Role">
              <Select value={editForm.role} onChange={e => setEditForm({ ...editForm, role: e.target.value })}>
                {ROLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
            </Field>
            <Field label="Reports to" hint="Their approvals go to this person.">
              <Select value={editForm.manager} onChange={e => setEditForm({ ...editForm, manager: e.target.value })}>
                <option value="">No manager</option>
                {managers.filter(m => m.id !== editing.id).map(m => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </Select>
            </Field>
            <Field
              label="Employment"
              hint="Only full-time employees and full-time contractors accrue leave. Everyone else's time off is set by their own agreement."
            >
              <Select value={editForm.employmentType} onChange={e => setEditForm({ ...editForm, employmentType: e.target.value })}>
                {EMPLOYMENT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
            <Field label="Based in" hint="Where they work from. Company holidays are the same for everyone.">
              <Select value={editForm.country} onChange={e => setEditForm({ ...editForm, country: e.target.value })}>
                {COUNTRIES.map(c => <option key={c.value} value={c.value}>{c.flag} {c.label}</option>)}
              </Select>
            </Field>
            <Field label="Joined Indexed" hint="Someone who joined mid-year earns leave from their joining month.">
              <Input type="date" value={editForm.joinedAt} onChange={e => setEditForm({ ...editForm, joinedAt: e.target.value })} />
            </Field>
            <Field label="Access" hint="Deactivating blocks sign-in but keeps all their leave history.">
              <Select value={editForm.active ? "active" : "inactive"} onChange={e => setEditForm({ ...editForm, active: e.target.value === "active" })}>
                <option value="active">Active</option>
                <option value="inactive">Deactivated</option>
              </Select>
            </Field>
          </div>

          <div className="modal-actions">
            <Button variant="primary" onClick={saveEdit} disabled={busy}>Save</Button>
            <Button onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
          </div>
        </Modal>
      )}

      <div className="page-head">
        <div>
          <div className="eyebrow">Admin</div>
          <h1>People and settings</h1>
          <p className="lede">{users.length} on the roster · {users.filter(u => u.active === false).length} deactivated</p>
        </div>
      </div>

      <FinishSetup notify={actions.toast} />

      <div className="subnav">
        <button aria-current={tab === "people" ? "page" : undefined} onClick={() => setTab("people")}>People</button>
        <button aria-current={tab === "allowances" ? "page" : undefined} onClick={() => setTab("allowances")}>Leave policy</button>
      </div>

      {tab === "people" && (
        <div className="layout">
          <div className="stack-lg">
            <Card title="Roster" sub="Roles decide what someone can see and approve">
              <div className="scroll-x">
                <table className="data wide">
                  <thead>
                    <tr>
                      <th>Person</th><th>Role</th><th>Based in</th><th>Joined</th><th>Reports to</th><th className="num">Balance</th><th className="num">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map(user => {
                      const manager = users.find(u => u.id === user.manager);
                      const bal = leavePosition(user, requests, settings);
                      const inactive = user.active === false;
                      return (
                        <tr key={user.id} style={inactive ? { opacity: 0.5 } : undefined}>
                          <td>
                            <span className="row" style={{ gap: 10 }}>
                              <Avatar user={user} size={30} />
                              <span style={{ minWidth: 0 }}>
                                <b style={{ display: "block", fontWeight: 600 }}>
                                  {user.name}
                                  {user.id === me.id && <span className="tag" style={{ marginLeft: 8 }}>You</span>}
                                  {inactive && <span className="tag grey" style={{ marginLeft: 8 }}>Inactive</span>}
                                </b>
                                <span className="tiny muted">{user.email}</span>
                              </span>
                            </span>
                          </td>
                          <td style={{ textTransform: "capitalize" }}>
                            {user.role}
                            {reportsOf(user.id) > 0 && (
                              <span className="tiny muted"> · {reportsOf(user.id)} report{reportsOf(user.id) === 1 ? "" : "s"}</span>
                            )}
                          </td>
                          <td className="nowrap">
                            {COUNTRIES.find(c => c.value === countryOf(user))?.flag}{" "}
                            {COUNTRIES.find(c => c.value === countryOf(user))?.label}
                          </td>
                          <td className="nowrap">
                            {user.joinedAt
                              ? formatDate(user.joinedAt)
                              : <button type="button" className="linkish" style={{ color: "var(--amber)", padding: 0, fontSize: "inherit" }} onClick={() => openEdit(user)} title="Without a joining date they earn leave from the start of the year">Not set</button>}
                          </td>
                          <td className={manager ? "" : "empty"}>{manager?.name || "—"}</td>
                          <td className={`num ${bal?.negative ? "amber strong" : ""}`}>
                            {bal?.accrues === false ? <span className="empty">n/a</span> : bal ? bal.balance : "—"}
                          </td>
                          <td className="num nowrap">
                            <Button size="sm" onClick={() => openEdit(user)} disabled={busy}>Edit</Button>{" "}
                            {user.id !== "admin-main" && user.id !== me.id && (
                              <Button size="sm" variant="danger" onClick={() => removePerson(user)} disabled={busy}>
                                Remove
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <aside className="layout-side">
            <Card className="pad-sm" title="Add someone">
              <div className="stack">
                <Field label="Full name">
                  <Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Anjan Mehta" />
                </Field>
                <Field label="Work email" hint={`Must be @${domain}`}>
                  <Input
                    type="email"
                    value={form.email}
                    onChange={e => setForm({ ...form, email: e.target.value })}
                    placeholder={`name@${domain}`}
                  />
                </Field>
                <Field label="Role">
                  <Select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>
                    {ROLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                </Field>
                <Field label="Reports to">
                  <Select value={form.manager} onChange={e => setForm({ ...form, manager: e.target.value })}>
                    <option value="">No manager</option>
                    {managers.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </Select>
                </Field>
                <Field label="Based in">
                  <Select value={form.country} onChange={e => setForm({ ...form, country: e.target.value })}>
                    {COUNTRIES.map(c => <option key={c.value} value={c.value}>{c.flag} {c.label}</option>)}
                  </Select>
                </Field>
                <Field label="Joined Indexed" hint="They earn leave from their joining month.">
                  <Input type="date" value={form.joinedAt || ""} onChange={e => setForm({ ...form, joinedAt: e.target.value })} />
                </Field>
                {error && <p className="error-text">{error}</p>}
                <Button variant="primary" onClick={addPerson} disabled={busy}>Add to roster</Button>
                <p className="tiny faint">
                  They sign in with Google — no password is created or sent. They'll get a Slack DM and an email letting them know.
                </p>
              </div>
            </Card>
          </aside>
        </div>
      )}

      {tab === "allowances" && (
        <div className="layout">
          <div className="stack-lg">
            <Card
              title="Leave policy"
              sub="Everyone earns one pooled allowance. Personal and sick leave both come out of it; unpaid leave never does."
            >
              <div className="form-row">
                <Field label="Days earned per month" hint="Policy: 1.25">
                  <Input
                    type="number" step="0.25" min="0" max="31"
                    value={rules.perMonth}
                    onChange={e => setRules({ ...rules, perMonth: e.target.value })}
                  />
                </Field>
                <Field label="Days per full year" hint="Policy: 15">
                  <Input
                    type="number" step="0.5" min="0" max="365"
                    value={rules.annual}
                    onChange={e => setRules({ ...rules, annual: e.target.value })}
                  />
                </Field>
                <Field label="Policy in effect from" hint="Accrual starts here, or later for mid-year joiners.">
                  <Input
                    type="date"
                    value={rules.startDate}
                    onChange={e => setRules({ ...rules, startDate: e.target.value })}
                  />
                </Field>
              </div>

              <div className="row" style={{ marginTop: 18 }}>
                <Button variant="primary" onClick={savePolicy} disabled={busy}>Save policy</Button>
                <Button onClick={() => setRules(policy(settings))} disabled={busy}>Reset</Button>
              </div>

              <div className="notice" style={{ marginTop: 22 }}>
                <b style={{ fontWeight: 600 }}>How this is applied</b>
                <ul className="small muted" style={{ margin: "8px 0 0", paddingLeft: 20 }}>
                  <li>Leave accrues at the start of each month from the date above.</li>
                  <li>Someone who joined later earns from their joining month — set that on their profile.</li>
                  <li>Weekends and company holidays inside a leave span are never deducted.</li>
                  <li>Negative balances are allowed and block nothing. Pay is a payroll decision, not an LMS one.</li>
                </ul>
              </div>
            </Card>
          </div>

          <aside className="layout-side">
            <Card className="pad-sm" title="Negative balances">
              {(() => {
                const owing = users
                  .map(u => ({ u, b: leavePosition(u, requests, settings) }))
                  .filter(({ b }) => b.negative)
                  .sort((a, b) => a.b.balance - b.b.balance);
                if (!owing.length) return <p className="muted small">Nobody is overdrawn.</p>;
                return (
                  <>
                    {owing.map(({ u, b }) => (
                      <div className="out-row" key={u.id}>
                        <Avatar user={u} size={28} />
                        <span className="who">
                          <b>{u.name}</b>
                          <small className="amber">{b.balance} days</small>
                        </span>
                      </div>
                    ))}
                    <p className="tiny faint" style={{ marginTop: 12 }}>
                      Anything still negative on 31 December is deducted from that month's
                      payroll or invoice.
                    </p>
                  </>
                );
              })()}
            </Card>

            <Card className="pad-sm" title="Over the full year">
              {(() => {
                const over = users
                  .map(u => ({ u, b: leavePosition(u, requests, settings) }))
                  .filter(({ b }) => b.overAnnual > 0);
                if (!over.length) return <p className="muted small">Nobody has exceeded their year's entitlement.</p>;
                return over.map(({ u, b }) => (
                  <div className="out-row" key={u.id}>
                    <Avatar user={u} size={28} />
                    <span className="who">
                      <b>{u.name}</b>
                      <small className="amber">{b.overAnnual} days over — deducted at quarter-end</small>
                    </span>
                  </div>
                ));
              })()}
            </Card>
          </aside>
        </div>
      )}
    </>
  );
}
