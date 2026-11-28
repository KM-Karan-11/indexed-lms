import { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback } from "react";
import { onAuthStateChanged, signInWithPopup, signOut as fbSignOut } from "firebase/auth";
import { auth, googleProvider, WORKSPACE_DOMAIN } from "./firebase";

/*
 * Sign-in, start to finish:
 *
 *   1. Google popup → Firebase gives us an ID token.
 *   2. POST it to /api/session, which checks the email against the roster and
 *      mints `role` + `docId` custom claims.
 *   3. Force-refresh the ID token so those claims are actually on it.
 *   4. Only then do we let the app mount and open Firestore listeners —
 *      without the claims every read would bounce off the security rules.
 *
 * A Google account that isn't on the roster gets signed straight back out with
 * an explanation, so a stray personal address can't sit in a half-signed-in state.
 */

const AuthContext = createContext(null);

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
};

export function AuthProvider({ children }) {
  const [status, setStatus] = useState("loading"); // loading | signedOut | ready
  const [profile, setProfile] = useState(null);    // roster record + role
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const exchanging = useRef(false);

  /** Trade a Firebase ID token for LMS claims. */
  const establishSession = useCallback(async user => {
    const token = await user.getIdToken();
    const res = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    });

    let payload = {};
    try { payload = await res.json(); } catch { /* non-JSON error page */ }

    if (!res.ok) {
      const message =
        payload.message ||
        (res.status === 403
          ? "Your account isn't set up in Indexed LMS yet. Ask an admin to add you."
          : "We couldn't verify your account. Try again.");
      throw Object.assign(new Error(message), { code: payload.error || `http_${res.status}` });
    }

    // Claims land on the NEXT token, so take a fresh one before reading data.
    if (payload.refreshRequired) await user.getIdToken(true);
    return payload.user;
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, async user => {
      if (!user) {
        setProfile(null);
        setStatus("signedOut");
        return;
      }
      if (exchanging.current) return;
      exchanging.current = true;
      try {
        const me = await establishSession(user);
        setProfile(me);
        setError("");
        setStatus("ready");
      } catch (err) {
        console.warn("Session refused:", err.code || err.message);
        setError(err.message);
        setProfile(null);
        await fbSignOut(auth).catch(() => {});
        setStatus("signedOut");
      } finally {
        exchanging.current = false;
        setBusy(false);
      }
    });
  }, [establishSession]);

  const signIn = useCallback(async () => {
    setError("");
    setBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      // onAuthStateChanged takes it from here.
    } catch (err) {
      setBusy(false);
      if (err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request") return;
      setError(
        err.code === "auth/popup-blocked"
          ? "Your browser blocked the sign-in popup. Allow popups for this site and try again."
          : `Sign-in failed: ${err.code || err.message}`
      );
    }
  }, []);

  const signOut = useCallback(async () => {
    await fbSignOut(auth).catch(() => {});
    setProfile(null);
    setError("");
  }, []);

  const value = useMemo(
    () => ({ status, profile, error, busy, signIn, signOut, domain: WORKSPACE_DOMAIN }),
    [status, profile, error, busy, signIn, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
