import { Avatar } from "./ui";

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

export function Header({ me, page, go, onSignOut, pendingCount }) {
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
