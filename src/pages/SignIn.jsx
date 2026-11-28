import { useAuth } from "../lib/auth";

const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8a12 12 0 110-24c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7A20 20 0 1024 44c11 0 20-8 20-20 0-1.2-.1-2.3-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8A12 12 0 0124 16c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7A20 20 0 006.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2A11.9 11.9 0 0124 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5A20 20 0 0024 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3a12 12 0 01-4.1 5.6l6.2 5.2C37 40.2 44 35 44 24c0-1.2-.1-2.3-.4-3.5z" />
  </svg>
);

const FEATURES = [
  ["Request in seconds", "Pick your dates, add a note, done. Weekends and company holidays are never deducted."],
  ["Approve from Slack", "Managers get a DM with Approve and Reject buttons — no need to open anything."],
  ["Status set automatically", "Approved leave sets your Slack status to OOO and clears itself when you're back."],
  ["Balances that add up", "See what you've taken, what's pending and what's left, per leave type."],
];

export default function SignIn() {
  const { signIn, busy, error, domain } = useAuth();

  return (
    <main className="signin">
      <section className="signin-pitch">
        <div className="brand" style={{ fontSize: 22 }}>
          <b>Indexed</b>
          <span>LMS</span>
        </div>
        <div>
          <h1 style={{ marginTop: 10 }}>Leave, without the back-and-forth.</h1>
          <p className="lede">The Indexed team's leave management system.</p>
        </div>
        <div className="stack" style={{ gap: 16, marginTop: 8 }}>
          {FEATURES.map(([title, body]) => (
            <div className="signin-feature" key={title}>
              <span className="dot" aria-hidden="true" />
              <span>
                <b style={{ fontWeight: 600 }}>{title}</b>
                <span className="muted small" style={{ display: "block" }}>{body}</span>
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="signin-form">
        <div className="signin-card">
          <div>
            <h2 style={{ fontSize: 24 }}>Sign in</h2>
            <p className="muted small" style={{ marginTop: 6 }}>
              Use your <span className="teal">@{domain}</span> Google account. There's no password to remember.
            </p>
          </div>

          <button className="google-btn" onClick={signIn} disabled={busy}>
            {busy ? <span className="spinner" aria-hidden="true" /> : <GoogleMark />}
            {busy ? "Signing you in…" : "Continue with Google"}
          </button>

          {error && (
            <div className="banner amber" role="alert">
              <span className="small">{error}</span>
            </div>
          )}

          <p className="tiny faint">
            Access is limited to the Indexed workspace. If you've just joined and this doesn't work yet,
            ask an admin to add you to the roster.
          </p>
        </div>
      </section>
    </main>
  );
}
