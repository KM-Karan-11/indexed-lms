import { Avatar, Button } from "./ui";

export const NAV = [
  { id: "dashboard", label: "Dashboard", icon: "◼", roles: ["admin", "manager", "member"], mobile: true },
  { id: "request", label: "Request leave", short: "Request", icon: "✈", roles: ["admin", "manager", "member"], mobile: true },
  { id: "approvals", label: "Approvals", icon: "✓", roles: ["admin", "manager"], mobile: true },
  { id: "team", label: "Team", icon: "☰", roles: ["admin", "manager", "member"], mobile: false },
  { id: "analytics", label: "Analytics", icon: "▤", roles: ["admin"], mobile: false },
  { id: "holidays", label: "Holidays", icon: "★", roles: ["admin", "manager", "member"], mobile: true },
  { id: "admin", label: "Admin", icon: "⚙", roles: ["admin"], mobile: false },
  { id: "profile", label: "Profile", icon: "●", roles: ["admin", "manager", "member"], mobile: true },
];

export const navFor = role => NAV.filter(item => item.roles.includes(role));

/*
 * An admin can look at the LMS as a member or a manager would, to check what
 * their team actually sees. It changes the interface only: Firestore still
 * knows who they really are, so this is a preview, not a sandbox.
 */
export function ViewAsBar({ viewAs, onExit }) {
  if (!viewAs) return null;
  return (
    <div className="view-as-bar">
      <span>
        Viewing as <b>a {viewAs}</b> — this is what they see. Your own access is unchanged.
      </span>
      <Button size="sm" onClick={onExit}>Back to admin</Button>
    </div>
  );
}

export function Header({ me, page, go, onSignOut, pendingCount, isAdmin, viewAs, setViewAs }) {
  const items = navFor(me.role);

  return (
    <header className="site-header">
      <div className="inner">
        <button className="brand" onClick={() => go("dashboard")} style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }}>
          <b>Indexed</b>
          <span>LMS</span>
        </button>

        <nav className="nav" aria-label="Main">
          {items.map(item => (
            <button
              key={item.id}
              onClick={() => go(item.id)}
              aria-current={page === item.id ? "page" : undefined}
            >
              {item.label}
              {item.id === "approvals" && pendingCount > 0 && (
                <span className="tag" style={{ marginLeft: 7 }}>{pendingCount}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="header-meta">
          {isAdmin && (
            <select
              className="input select compact"
              value={viewAs || ""}
              onChange={e => setViewAs(e.target.value || null)}
              aria-label="View the app as"
              title="See what someone else sees"
            >
              <option value="">View as admin</option>
              <option value="manager">View as manager</option>
              <option value="member">View as member</option>
            </select>
          )}
          <span className="small muted">{me.name}</span>
          <button
            onClick={() => go("profile")}
            style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }}
            aria-label="Your profile"
          >
            <Avatar user={me} size={32} />
          </button>
          <button className="linkish" onClick={onSignOut}>Sign out</button>
        </div>
      </div>
    </header>
  );
}

export function MobileNav({ me, page, go, pendingCount }) {
  const items = navFor(me.role).filter(i => i.mobile);
  return (
    <nav className="mobile-nav" aria-label="Main">
      {items.map(item => (
        <button key={item.id} onClick={() => go(item.id)} aria-current={page === item.id ? "page" : undefined}>
          <span className="mn-icon" aria-hidden="true">{item.icon}</span>
          <span className="mn-label">
            {item.short || item.label}
            {item.id === "approvals" && pendingCount > 0 ? ` (${pendingCount})` : ""}
          </span>
        </button>
      ))}
    </nav>
  );
}
