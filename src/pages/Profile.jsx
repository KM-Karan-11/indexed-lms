import { useEffect, useMemo, useRef, useState } from "react";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import { Card, Button, Field, Input, Textarea, Avatar, Meter, Spinner } from "../components/ui";
import { balances, LEAVE_META, workingDays, parseHolidays, formatDate } from "../lib/leave";

const PRIVATE_FIELDS = ["birthdate", "mobile", "city", "country", "emergencyName", "emergencyRelation", "emergencyPhone", "bio"];

const blankPrivate = () => Object.fromEntries(PRIVATE_FIELDS.map(f => [f, ""]));

/** Shrink an uploaded photo to something a Firestore document can comfortably hold. */
function resizePhoto(file, max = 256) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Couldn't read that file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That doesn't look like an image"));
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function Profile({ me, users, requests, settings, actions, busy, onSignOut }) {
  const [publicForm, setPublicForm] = useState({
    name: me.name || "",
    jobTitle: me.jobTitle || "",
    department: me.department || "",
    photo: me.photo || "",
  });
  const [priv, setPriv] = useState(blankPrivate);
  const [loadingPriv, setLoadingPriv] = useState(true);
  const [photoError, setPhotoError] = useState("");
  const fileRef = useRef();

  const holidays = useMemo(() => parseHolidays(settings), [settings]);
  const manager = users.find(u => u.id === me.manager);
  const myBalances = useMemo(() => balances(me.id, requests, settings), [me.id, requests, settings]);
  const mine = useMemo(() => requests.filter(r => r.userId === me.id), [requests, me.id]);

  const takenThisYear = myBalances.reduce((sum, b) => sum + b.taken, 0);

  // Personal details live in a restricted subcollection — only this person and
  // admins can read them, so they are fetched separately from the roster doc.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const snap = await getDoc(doc(db, "users", me.id, "private", "details"));
        if (!cancelled) setPriv({ ...blankPrivate(), ...(snap.exists() ? snap.data() : {}) });
      } catch (err) {
        console.warn("Couldn't load private details:", err.message);
      } finally {
        if (!cancelled) setLoadingPriv(false);
      }
    })();
    return () => { cancelled = true; };
  }, [me.id]);

  const savePublic = () => actions.updateOwnProfile({
    name: publicForm.name.trim() || me.name,
    jobTitle: publicForm.jobTitle.trim(),
    department: publicForm.department.trim(),
    photo: publicForm.photo,
  });

  const savePrivate = async () => {
    try {
      await setDoc(doc(db, "users", me.id, "private", "details"), priv, { merge: true });
      actions.toast("Personal details saved.");
    } catch (err) {
      actions.toast("Couldn't save those details.", "error");
    }
  };

  const onPhoto = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError("");
    if (!file.type.startsWith("image/")) return setPhotoError("Pick an image file.");
    if (file.size > 8 * 1024 * 1024) return setPhotoError("That image is over 8MB — try a smaller one.");
    try {
      const resized = await resizePhoto(file);
      setPublicForm(f => ({ ...f, photo: resized }));
    } catch (err) {
      setPhotoError(err.message);
    }
  };

  const preview = { ...me, name: publicForm.name, photo: publicForm.photo };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Profile</div>
          <h1>{me.name}</h1>
          <p className="lede">
            {me.jobTitle ? `${me.jobTitle} · ` : ""}{me.email}
          </p>
        </div>
        <Button onClick={onSignOut}>Sign out</Button>
      </div>

      <div className="layout">
        <div className="stack-lg">
          <Card title="How you appear to the team" sub="Visible to everyone in Indexed LMS">
            <div className="row" style={{ gap: 18, marginBottom: 20, alignItems: "flex-start" }}>
              <Avatar user={preview} size={72} />
              <div className="stack" style={{ gap: 8 }}>
                <div className="row" style={{ gap: 8 }}>
                  <Button size="sm" onClick={() => fileRef.current?.click()} disabled={busy}>Change photo</Button>
                  {publicForm.photo && (
                    <Button size="sm" onClick={() => setPublicForm(f => ({ ...f, photo: "" }))} disabled={busy}>
                      Remove
                    </Button>
                  )}
                </div>
                <span className="tiny faint">Resized to 256px and stored with your profile.</span>
                {photoError && <span className="error-text">{photoError}</span>}
                <input ref={fileRef} type="file" accept="image/*" onChange={onPhoto} style={{ display: "none" }} />
              </div>
            </div>

            <div className="stack">
              <Field label="Display name">
                <Input value={publicForm.name} onChange={e => setPublicForm({ ...publicForm, name: e.target.value })} maxLength={60} />
              </Field>
              <div className="form-row">
                <Field label="Job title">
                  <Input value={publicForm.jobTitle} onChange={e => setPublicForm({ ...publicForm, jobTitle: e.target.value })} placeholder="SEO Strategist" maxLength={60} />
                </Field>
                <Field label="Department">
                  <Input value={publicForm.department} onChange={e => setPublicForm({ ...publicForm, department: e.target.value })} placeholder="Delivery" maxLength={60} />
                </Field>
              </div>
              <div className="row">
                <Button variant="primary" onClick={savePublic} disabled={busy}>Save</Button>
              </div>
            </div>
          </Card>

          <Card
            title="Personal details"
            sub="Only you and an admin can see these"
          >
            {loadingPriv ? (
              <Spinner label="Loading your details…" />
            ) : (
              <div className="stack">
                <div className="form-row">
                  <Field label="Date of birth">
                    <Input type="date" value={priv.birthdate} onChange={e => setPriv({ ...priv, birthdate: e.target.value })} />
                  </Field>
                  <Field label="Mobile">
                    <Input value={priv.mobile} onChange={e => setPriv({ ...priv, mobile: e.target.value })} placeholder="+91…" maxLength={24} />
                  </Field>
                </div>
                <div className="form-row">
                  <Field label="City">
                    <Input value={priv.city} onChange={e => setPriv({ ...priv, city: e.target.value })} maxLength={60} />
                  </Field>
                  <Field label="Country">
                    <Input value={priv.country} onChange={e => setPriv({ ...priv, country: e.target.value })} maxLength={60} />
                  </Field>
                </div>

                <h3 style={{ marginTop: 10 }}>Emergency contact</h3>
                <div className="form-row">
                  <Field label="Name">
                    <Input value={priv.emergencyName} onChange={e => setPriv({ ...priv, emergencyName: e.target.value })} maxLength={60} />
                  </Field>
                  <Field label="Relationship">
                    <Input value={priv.emergencyRelation} onChange={e => setPriv({ ...priv, emergencyRelation: e.target.value })} maxLength={40} />
                  </Field>
                  <Field label="Phone">
                    <Input value={priv.emergencyPhone} onChange={e => setPriv({ ...priv, emergencyPhone: e.target.value })} maxLength={24} />
                  </Field>
                </div>

                <Field label="About you" hint="Optional.">
                  <Textarea value={priv.bio} onChange={e => setPriv({ ...priv, bio: e.target.value })} rows={3} maxLength={400} />
                </Field>

                <div className="row">
                  <Button variant="primary" onClick={savePrivate} disabled={busy}>Save personal details</Button>
                </div>
              </div>
            )}
          </Card>
        </div>

        <aside className="layout-side">
          <Card className="pad-sm" title={`Your ${new Date().getFullYear()}`}>
            <div className="big-number">{takenThisYear}<small> days taken</small></div>
            <div className="stack" style={{ gap: 14, marginTop: 18 }}>
              {myBalances.map(b => (
                <Meter
                  key={b.type}
                  label={b.type}
                  icon={LEAVE_META[b.type]?.icon}
                  taken={b.taken}
                  pending={b.pending}
                  entitled={b.entitled}
                  over={b.over}
                />
              ))}
            </div>
          </Card>

          <Card className="pad-sm" title="Account">
            <table className="data" style={{ fontSize: 14 }}>
              <tbody>
                <tr><td className="muted">Signs in with</td><td className="strong">Google</td></tr>
                <tr><td className="muted">Email</td><td className="strong" style={{ wordBreak: "break-all" }}>{me.email}</td></tr>
                <tr><td className="muted">Role</td><td className="strong" style={{ textTransform: "capitalize" }}>{me.role}</td></tr>
                <tr><td className="muted">Manager</td><td className="strong">{manager?.name || "—"}</td></tr>
                <tr><td className="muted">Requests filed</td><td className="strong">{mine.length}</td></tr>
              </tbody>
            </table>
            <p className="tiny faint" style={{ marginTop: 12 }}>
              There's no password on this account. Access is controlled entirely by your Indexed Google account.
            </p>
          </Card>

          {mine.filter(r => r.status === "approved" && r.endDate >= new Date().toLocaleDateString("en-CA")).length > 0 && (
            <Card className="pad-sm" title="Coming up">
              {mine
                .filter(r => r.status === "approved" && r.endDate >= new Date().toLocaleDateString("en-CA"))
                .sort((a, b) => a.startDate.localeCompare(b.startDate))
                .slice(0, 3)
                .map(r => (
                  <div className="out-row" key={r.id}>
                    <span className="req-icon" aria-hidden="true" style={{ width: 30, height: 30, fontSize: 14 }}>
                      {LEAVE_META[r.type]?.icon}
                    </span>
                    <span className="who">
                      <b>{r.type}</b>
                      <small>
                        {formatDate(r.startDate)} · {workingDays(r.startDate, r.endDate, holidays)} day
                        {workingDays(r.startDate, r.endDate, holidays) === 1 ? "" : "s"}
                      </small>
                    </span>
                  </div>
                ))}
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}
