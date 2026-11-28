import { useEffect } from "react";
import { STATUS_LABEL } from "../lib/leave";

/* Small presentational building blocks. Everything here styles itself through
   classes in styles/indexed.css — no inline colour literals, so a brand tweak
   is a one-file change. */

export function Avatar({ user, size = 34 }) {
  const name = user?.name || user?.email || "?";
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };

  if (user?.photo) {
    return <img className="avatar" src={user.photo} alt="" style={style} referrerPolicy="no-referrer" />;
  }
  const initials = name
    .split(/\s+/)
    .map(part => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <span className="avatar" style={style} aria-hidden="true">
      {initials || "?"}
    </span>
  );
}

const STATUS_CLASS = {
  approved: "tag",
  pending: "tag plain",
  rejected: "tag amber",
  cancelled: "tag grey",
};

export const StatusTag = ({ status }) => (
  <span className={STATUS_CLASS[status] || "tag plain"}>{STATUS_LABEL[status] || status}</span>
);

export function Button({ children, variant = "", size = "", className = "", ...props }) {
  const classes = ["btn", variant && `btn-${variant}`, size && `btn-${size}`, className]
    .filter(Boolean)
    .join(" ");
  return (
    <button type="button" className={classes} {...props}>
      {children}
    </button>
  );
}

export function Card({ children, className = "", title, sub, actions, ...props }) {
  return (
    <section className={`card ${className}`.trim()} {...props}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {sub && <div className="sub">{sub}</div>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, hint, error, children }) {
  return (
    <label className="field">
      {label && <span>{label}</span>}
      {children}
      {hint && !error && <span className="tiny muted">{hint}</span>}
      {error && <span className="error-text">{error}</span>}
    </label>
  );
}

export const Input = props => <input className="input" {...props} />;

export const Select = ({ children, ...props }) => (
  <select className="input select" {...props}>
    {children}
  </select>
);

export const Textarea = props => <textarea className="input" {...props} />;

export function Modal({ children, onClose, labelledBy }) {
  useEffect(() => {
    const onKey = e => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => e.target === e.currentTarget && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
    >
      <div className="modal">{children}</div>
    </div>
  );
}

export const Toast = ({ toast }) =>
  toast ? (
    <div className={`toast ${toast.type === "error" ? "error" : ""}`} role="status" aria-live="polite">
      {toast.message}
    </div>
  ) : null;

export const EmptyState = ({ title, children }) => (
  <div className="empty-state">
    <b>{title}</b>
    {children}
  </div>
);

export const Spinner = ({ label }) => (
  <span className="row" style={{ gap: 10 }}>
    <span className="spinner" aria-hidden="true" />
    {label && <span className="muted small">{label}</span>}
  </span>
);

/**
 * The pooled leave balance, as the policy frames it: days earned so far this
 * year, days taken, and what's left. A negative balance is normal and shown
 * plainly rather than as an error — later months fill the gap.
 */
export function Balance({ position, compact = false }) {
  const { accrued, taken, pending, balance, projected, fullYear, negative, accrues } = position;

  // Part-time contractors, freelancers and interns aren't on the accrual
  // policy — their time off is set by their own agreement.
  if (accrues === false) {
    return (
      <div>
        <p className="small">Your time off is set by your own agreement, not by the accrual policy.</p>
        <table className="data" style={{ fontSize: 14, marginTop: 12 }}>
          <tbody>
            <tr><td className="muted">Days taken this year</td><td className="strong right">{taken}</td></tr>
            {pending > 0 && <tr><td className="muted">Awaiting approval</td><td className="strong right">{pending}</td></tr>}
          </tbody>
        </table>
      </div>
    );
  }
  const used = Math.min(taken, accrued || taken || 1);
  const pct = n => `${Math.max(0, Math.min(100, (n / Math.max(accrued, taken, 1)) * 100))}%`;

  return (
    <div>
      <div className="row" style={{ alignItems: "baseline", gap: 8 }}>
        <span className="big-number" style={negative ? { color: "var(--amber)" } : undefined}>
          {balance > 0 ? balance : balance}
        </span>
        <span className="muted">day{Math.abs(balance) === 1 ? "" : "s"} {negative ? "overdrawn" : "left"}</span>
      </div>

      <div className="bar thick" style={{ marginTop: 12 }}>
        <span style={{ width: pct(used), background: negative ? "var(--amber)" : "var(--teal)" }} />
        {pending > 0 && (
          <span style={{ width: pct(pending), background: "var(--teal-dark)", opacity: 0.5 }} />
        )}
      </div>

      {!compact && (
        <table className="data" style={{ fontSize: 14, marginTop: 14 }}>
          <tbody>
            <tr>
              <td className="muted">Earned so far</td>
              <td className="strong right">{accrued}</td>
            </tr>
            <tr>
              <td className="muted">Taken</td>
              <td className="strong right">{taken}</td>
            </tr>
            {pending > 0 && (
              <tr>
                <td className="muted">Awaiting approval</td>
                <td className="strong right">{pending}</td>
              </tr>
            )}
            <tr>
              <td className="muted">By 31 December</td>
              <td className="strong right">{fullYear}</td>
            </tr>
          </tbody>
        </table>
      )}

      {pending > 0 && (
        <p className="tiny faint" style={{ marginTop: 10 }}>
          {projected < 0
            ? `If all pending leave is approved you'd be ${Math.abs(projected)} day(s) overdrawn.`
            : `${projected} day(s) would be left if all pending leave is approved.`}
        </p>
      )}
    </div>
  );
}

/** One line per leave type — information, not an allowance. */
export function TypeBreakdown({ byType, meta }) {
  const rows = byType.filter(t => t.taken > 0 || t.pending > 0);
  if (!rows.length) return <p className="muted small">No leave taken yet this year.</p>;
  return (
    <table className="data" style={{ fontSize: 14 }}>
      <tbody>
        {rows.map(t => (
          <tr key={t.type}>
            <td>{meta?.[t.type]?.icon} {t.type}</td>
            <td className="right strong">
              {t.taken}
              {t.pending > 0 && <span className="muted"> +{t.pending} pending</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
