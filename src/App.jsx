import { useCallback, useEffect, useMemo, useState } from "react";
import {
  collection,
  doc,
  deleteDoc,
  onSnapshot,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { db, WORKSPACE_DOMAIN } from "./lib/firebase";
import { AuthProvider, useAuth } from "./lib/auth";
import { callApi } from "./lib/api";
import { Header, MobileNav, ViewAsBar, navFor } from "./components/Shell";
import { Toast, Spinner } from "./components/ui";
import SignIn from "./pages/SignIn";
import Dashboard from "./pages/Dashboard";
import RequestLeave from "./pages/RequestLeave";
import Approvals from "./pages/Approvals";
import Team from "./pages/Team";
import Analytics from "./pages/Analytics";
import Holidays from "./pages/Holidays";
import Admin from "./pages/Admin";
import Profile from "./pages/Profile";
import "./styles/indexed.css";

const PAGES = {
  dashboard: Dashboard,
  request: RequestLeave,
  approvals: Approvals,
  team: Team,
  analytics: Analytics,
  holidays: Holidays,
  admin: Admin,
  profile: Profile,
};

function Splash({ label }) {
  return (
    <div className="splash">
      <div className="brand" style={{ fontSize: 22 }}>
        <b>Indexed</b>
        <span>LMS</span>
      </div>
      <Spinner label={label} />
    </div>
  );
}

function Workspace() {
  const { profile, signOut } = useAuth();

  const [users, setUsers] = useState([]);
  const [requests, setRequests] = useState([]);
  const [settings, setSettings] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [page, setPage] = useState("dashboard");
  const [toast, setToast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dataError, setDataError] = useState("");
  const [viewAs, setViewAs] = useState(null); // admin previewing another role

  const notify = useCallback((message, type = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  }, []);

  /* Live data. These only run once the session has LMS claims on its token —
     without them every one of these listeners would be denied by the rules. */
  useEffect(() => {
    const fail = where => err => {
      console.error(`${where} listener failed:`, err.code || err.message);
      setDataError("We couldn't load your data. Refresh the page, and tell an admin if it keeps happening.");
    };

    const stopUsers = onSnapshot(
      collection(db, "users"),
      snap => {
        setUsers(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setLoaded(true);
      },
      fail("users")
    );
    const stopRequests = onSnapshot(
      collection(db, "requests"),
      snap => setRequests(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      fail("requests")
    );
    const stopSettings = onSnapshot(
      doc(db, "settings", "main"),
      snap => setSettings(snap.exists() ? snap.data() : {}),
      fail("settings")
    );

    return () => { stopUsers(); stopRequests(); stopSettings(); };
  }, []);

  // The roster doc is the source of truth for role and manager; the session
  // payload is only the starting point.
  const actual = useMemo(() => {
    const live = users.find(u => u.id === profile.id);
    return live ? { ...profile, ...live } : profile;
  }, [users, profile]);

  const isRealAdmin = actual.role === "admin";

  // Only an admin can preview another role, and only the interface changes:
  // the security rules still see their real identity.
  const me = useMemo(
    () => (isRealAdmin && viewAs ? { ...actual, role: viewAs } : actual),
    [actual, isRealAdmin, viewAs]
  );

  const pendingForMe = useMemo(
    () =>
      requests.filter(
        r => r.status === "pending" && (me.role === "admin" || r.managerId === me.id)
      ).length,
    [requests, me.id, me.role]
  );

  /* ── Actions ───────────────────────────────────────────────────────────
     Firestore writes go direct (the rules police them); notifications go
     through /api, which re-derives recipients server-side. A failed
     notification never rolls back a successful write. */

  const withBusy = fn => async (...args) => {
    setBusy(true);
    try {
      return await fn(...args);
    } finally {
      setBusy(false);
    }
  };

  const actions = useMemo(() => {
    const manager = users.find(u => u.id === me.manager);

    /* firestore.rules decides who is an admin by reading settings/main.admins,
       because rules cannot run a query. Whenever the roster changes we rewrite
       that list from the roster itself, so the two can't drift apart. */
    const syncAdmins = async roster => {
      const admins = roster
        .filter(u => u.role === "admin" && u.active !== false && u.email)
        .map(u => u.email.toLowerCase());
      try {
        await setDoc(doc(db, "settings", "main"), { admins }, { merge: true });
      } catch (err) {
        console.error("Couldn't update the admin list:", err);
        notify("Roster saved, but the admin list didn't update. Tell an admin.", "error");
      }
    };

    return {
      toast: notify,

      submitRequest: withBusy(async ({ type, startDate, endDate, reason, halfDay }) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const request = {
          id,
          userId: me.id,
          userEmail: me.email,
          userName: me.name,
          type,
          startDate,
          endDate,
          reason: reason || "",
          halfDay: startDate === endDate && (halfDay === "morning" || halfDay === "afternoon") ? halfDay : null,
          status: "pending",
          createdAt: new Date().toISOString(),
          managerId: me.manager || null,
          managerEmail: manager?.email || null,
          managerName: manager?.name || null,
        };
        try {
          await setDoc(doc(db, "requests", id), request);
        } catch (err) {
          console.error("Request write failed:", err);
          notify("Couldn't save that request.", "error");
          return false;
        }
        const res = await callApi("notify", { type: "new_request", requestId: id });
        notify(
          manager
            ? `Request sent — ${manager.name} will review it.`
            : "Request saved. No manager is assigned, so an admin will pick it up."
        );
        if (!res.ok) console.warn("Request saved, notification failed:", res.error);
        return true;
      }),

      decide: withBusy(async (request, decision) => {
        try {
          await updateDoc(doc(db, "requests", request.id), {
            status: decision,
            decidedAt: new Date().toISOString(),
            decidedBy: me.id,
          });
        } catch (err) {
          console.error("Decision write failed:", err);
          notify("You're not allowed to action that request.", "error");
          return false;
        }
        await callApi("notify", { type: "decision", requestId: request.id });
        notify(decision === "approved" ? "Approved — they've been told." : "Rejected — they've been told.");
        return true;
      }),

      cancel: withBusy(async request => {
        if (!window.confirm(`Cancel this ${request.type.toLowerCase()}?`)) return false;
        try {
          await updateDoc(doc(db, "requests", request.id), {
            status: "cancelled",
            cancelledAt: new Date().toISOString(),
          });
        } catch (err) {
          console.error("Cancel failed:", err);
          notify("Couldn't cancel that request.", "error");
          return false;
        }
        // Always notify, including when you cancel your own leave: this is what
        // clears the Slack out-of-office status that approval put there.
        await callApi("notify", { type: "decision", requestId: request.id });
        notify("Leave cancelled. Your Slack status has been cleared.");
        return true;
      }),

      addUser: withBusy(async ({ name, email, role, manager: managerId, country, joinedAt }) => {
        const id = `${Date.now()}`;
        try {
          await setDoc(doc(db, "users", id), {
            id,
            name,
            email: email.toLowerCase(),
            role,
            manager: managerId,
            country: country || 'IN',
            joinedAt: joinedAt || null,
            active: true,
            createdAt: new Date().toISOString(),
          });
        } catch (err) {
          console.error("Add user failed:", err);
          notify("Couldn't add them.", "error");
          return false;
        }
        if (role === "admin") {
          await syncAdmins([...users, { id, email: email.toLowerCase(), role, active: true }]);
        }
        await callApi("notify", { type: "invite", userId: id });
        notify(`${name} added — they've been sent a welcome.`);
        return true;
      }),

      updateUser: withBusy(async (id, patch) => {
        try {
          await updateDoc(doc(db, "users", id), patch);
          if ("role" in patch || "active" in patch) {
            await syncAdmins(users.map(u => (u.id === id ? { ...u, ...patch } : u)));
          }
          notify("Saved.");
          return true;
        } catch (err) {
          console.error("Update user failed:", err);
          notify("Couldn't save that change.", "error");
          return false;
        }
      }),

      removeUser: withBusy(async id => {
        try {
          await deleteDoc(doc(db, "users", id));
          await syncAdmins(users.filter(u => u.id !== id));
          notify("Removed from the roster.");
          return true;
        } catch (err) {
          console.error("Remove user failed:", err);
          notify("Couldn't remove them.", "error");
          return false;
        }
      }),

      updateOwnProfile: withBusy(async patch => {
        try {
          await updateDoc(doc(db, "users", me.id), { ...patch, updatedAt: new Date().toISOString() });
          notify("Profile saved.");
          return true;
        } catch (err) {
          console.error("Profile save failed:", err);
          notify("Couldn't save your profile.", "error");
          return false;
        }
      }),

      saveHolidays: withBusy(async list => {
        try {
          await setDoc(doc(db, "settings", "main"), { holidays: JSON.stringify(list) }, { merge: true });
          notify("Holidays updated.");
          return true;
        } catch (err) {
          console.error("Holiday save failed:", err);
          notify("Couldn't save the holidays.", "error");
          return false;
        }
      }),

      savePolicy: withBusy(async patch => {
        try {
          await setDoc(doc(db, "settings", "main"), patch, { merge: true });
          notify("Leave policy updated.");
          return true;
        } catch (err) {
          console.error("Policy save failed:", err);
          notify("Couldn't save the policy.", "error");
          return false;
        }
      }),
    };
  }, [users, me, notify]);

  if (!loaded) return <Splash label="Loading your leave…" />;

  // Guard against deep-linking to a page the role can't see.
  const allowed = navFor(me.role).some(item => item.id === page);
  const activePage = allowed ? page : "dashboard";
  const Page = PAGES[activePage] || Dashboard;

  return (
    <>
      <Header
        me={me}
        page={activePage}
        go={setPage}
        onSignOut={signOut}
        pendingCount={pendingForMe}
        isAdmin={isRealAdmin}
        viewAs={viewAs}
        setViewAs={v => { setViewAs(v); setPage("dashboard"); }}
      />
      <ViewAsBar viewAs={viewAs} onExit={() => { setViewAs(null); setPage("dashboard"); }} />
      <main className="page">
        {dataError && <div className="banner amber" role="alert"><span className="small">{dataError}</span></div>}
        <Page
          me={me}
          users={users}
          requests={requests}
          settings={settings}
          go={setPage}
          actions={actions}
          busy={busy}
          domain={WORKSPACE_DOMAIN}
          onSignOut={signOut}
        />
      </main>
      <MobileNav me={me} page={activePage} go={setPage} pendingCount={pendingForMe} />
      <Toast toast={toast} />
    </>
  );
}

function Gate() {
  const { status } = useAuth();
  if (status === "loading") return <Splash label="Checking your access…" />;
  if (status === "signedOut") return <SignIn />;
  return <Workspace />;
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
