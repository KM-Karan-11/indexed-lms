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

/** Horizontal usage meter for a leave balance. */
export function Meter({ label, icon, taken, pending, entitled, over }) {
  const cap = entitled ?? Math.max(taken + pending, 1);
  const pct = n => `${Math.min(100, (n / cap) * 100)}%`;

  return (
    <div className={`meter ${over ? "over" : ""}`.trim()}>
      <div className="meter-top">
        <span className="meter-label">
          {icon && <span aria-hidden="true">{icon}</span>}
          {label}
        </span>
        <span className="meter-val">
          {taken}
          {pending > 0 && <span className="muted"> +{pending}</span>}
          <small> / {entitled ?? "∞"}</small>
        </span>
      </div>
      <div className="bar">
        <span style={{ width: pct(taken), background: over ? "var(--amber)" : "var(--teal)" }} />
        {pending > 0 && <span style={{ width: pct(pending), background: "var(--teal-dark)", opacity: 0.55 }} />}
      </div>
    </div>
  );
}
