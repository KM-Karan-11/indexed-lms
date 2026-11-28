import { createContext, useContext, useEffect, useMemo, useState, useCallback } from "react";
import { onAuthStateChanged, signInWithPopup, signOut as fbSignOut } from "firebase/auth";
import { collection, getDocs, query, where, limit } from "firebase/firestore";
import { auth, db, googleProvider, WORKSPACE_DOMAIN } from "./firebase";

/*
 * Sign-in, start to finish:
 *
 *   1. Google popup → Firebase gives us a signed ID token carrying a verified
 *      email address.
 *   2. We check that email is on the workspace domain, then look up the
 *      matching roster record in Firestore.
 *   3. That's it. Firestore's rules read the same email straight off the
 *      token, so there is nothing to mint, exchange or refresh.
 *
 * A Google account that isn't on the roster is signed straight back out with
 * an explanation, so a stray personal address can't sit half-signed-in.
 */

const AuthContext = createContext(null);

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
};

export function AuthProvider({ children }) {
  const [status, setStatus] = useState("loading"); // loading | signedOut | ready
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const findRoster = useCallback(async email => {
    const snap = await getDocs(
      query(collection(db, "users"), where("email", "==", email.toLowerCase()), limit(1))
    );
    if (snap.empty) return null;
    return { id: snap.docs[0].id, ...snap.docs[0].data() };
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, async user => {
      if (!user) {
        setProfile(null);
        setStatus("signedOut");
        setBusy(false);
        return;
      }

      try {
        const email = (user.email || "").toLowerCase();

        if (!email.endsWith(`@${WORKSPACE_DOMAIN}`)) {
          throw new Error(`Indexed LMS is only for @${WORKSPACE_DOMAIN} accounts. You signed in as ${email}.`);
        }

        const me = await findRoster(email);
        if (!me) {
          throw new Error("Your account isn't set up in Indexed LMS yet. Ask an admin to add you.");
        }
        if (me.active === false) {
          throw new Error("This account has been deactivated.");
        }

        setProfile(me);
        setError("");
        setStatus("ready");
      } catch (err) {
        // A rules rejection here means the same thing as a missing record:
        // this Google account has no business in the LMS.
        const message = err.code === "permission-denied"
          ? "Your account isn't set up in Indexed LMS yet. Ask an admin to add you."
          : err.message;
        console.warn("Sign-in refused:", err.code || message);
        setError(message);
        setProfile(null);
        await fbSignOut(auth).catch(() => {});
        setStatus("signedOut");
      } finally {
        setBusy(false);
      }
    });
  }, [findRoster]);

  const signIn = useCallback(async () => {
    setError("");
    setBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      // onAuthStateChanged takes it from here.
    } catch (err) {
      setBusy(false);
      if (["auth/popup-closed-by-user", "auth/cancelled-popup-request"].includes(err.code)) return;
      setError(
        err.code === "auth/popup-blocked"
          ? "Your browser blocked the sign-in popup. Allow popups for this site and try again."
          : err.code === "auth/unauthorized-domain"
            ? "This address isn't on Firebase's authorised domain list yet. An admin needs to add it."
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
