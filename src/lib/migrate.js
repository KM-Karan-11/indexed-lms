import { collection, doc, getDocs, setDoc, updateDoc, deleteField, getDoc } from "firebase/firestore";
import { db } from "./firebase";
import { ACCRUAL_PER_MONTH, ANNUAL_ENTITLEMENT, POLICY_START } from "./leave";

/*
 * One-time cleanup of v1 data, run from the Admin page by a signed-in admin.
 *
 * It lives here rather than in a script because an admin in the browser
 * already holds exactly the permissions this needs — so there is no service
 * account, no key and no credential anywhere in the process.
 *
 * Leave requests are never touched.
 */

const PRIVATE_FIELDS = [
  "birthdate", "mobile", "city", "country",
  "emergencyName", "emergencyRelation", "emergencyPhone", "bio",
];
const LIFT_TO_TOP = ["jobTitle", "department", "photo"];

const nonEmpty = obj =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** What would change, without changing it. */
export async function inspect() {
  const snap = await getDocs(collection(db, "users"));
  const users = snap.docs.map(d => ({ id: d.id, ...d.data() }));

  const withPassword = users.filter(u => "password" in u);
  const withProfile = users.filter(u => u.profile && Object.keys(u.profile).length > 0);
  const needsLowercase = users.filter(u => u.email && u.email !== u.email.toLowerCase());
  const needsActive = users.filter(u => u.active === undefined);

  const settingsSnap = await getDoc(doc(db, "settings", "main"));
  const settings = settingsSnap.exists() ? settingsSnap.data() : {};

  return {
    total: users.length,
    withPassword: withPassword.length,
    withProfile: withProfile.length,
    needsLowercase: needsLowercase.length,
    needsActive: needsActive.length,
    needsPolicy: settings.accrualPerMonth === undefined,
    needsAdminList: !Array.isArray(settings.admins) || settings.admins.length === 0,
    required:
      withPassword.length > 0 ||
      withProfile.length > 0 ||
      needsLowercase.length > 0 ||
      needsActive.length > 0 ||
      settings.accrualPerMonth === undefined ||
      !Array.isArray(settings.admins) ||
      settings.admins.length === 0,
  };
}

/**
 * Apply the cleanup. Returns a plain-language log of what happened.
 * Safe to run twice — every step checks before it writes.
 */
export async function run(onProgress = () => {}) {
  const log = [];
  const say = line => { log.push(line); onProgress(line); };

  const snap = await getDocs(collection(db, "users"));
  const users = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  say(`Found ${users.length} people on the roster.`);

  let passwordsRemoved = 0;
  let profilesMoved = 0;

  for (const user of users) {
    const update = {};
    const profile = user.profile || {};

    if ("password" in user) { update.password = deleteField(); passwordsRemoved++; }
    if ("mustChangePassword" in user) update.mustChangePassword = deleteField();

    LIFT_TO_TOP.forEach(field => {
      if (profile[field] && !user[field]) update[field] = profile[field];
    });

    if (!user.name && (profile.firstName || profile.lastName)) {
      update.name = `${profile.firstName || ""} ${profile.lastName || ""}`.trim();
    }
    if (user.email && user.email !== user.email.toLowerCase()) update.email = user.email.toLowerCase();
    if (user.active === undefined) update.active = true;

    const personal = nonEmpty(Object.fromEntries(PRIVATE_FIELDS.map(f => [f, profile[f]])));
    if (Object.keys(personal).length) {
      // Write the personal details somewhere restricted BEFORE dropping the
      // old blob, so an interrupted run can never lose them.
      await setDoc(doc(db, "users", user.id, "private", "details"), personal, { merge: true });
      profilesMoved++;
    }
    if ("profile" in user) update.profile = deleteField();

    if (Object.keys(update).length) {
      await updateDoc(doc(db, "users", user.id), update);
    }
  }

  say(`Removed ${passwordsRemoved} stored password${passwordsRemoved === 1 ? "" : "s"}.`);
  say(`Moved ${profilesMoved} set${profilesMoved === 1 ? "" : "s"} of personal details into restricted storage.`);

  // Settings: seed allowances, and write the admin list the rules read.
  const settingsSnap = await getDoc(doc(db, "settings", "main"));
  const settings = settingsSnap.exists() ? settingsSnap.data() : {};
  const patch = {};

  if (settings.accrualPerMonth === undefined) {
    patch.accrualPerMonth = ACCRUAL_PER_MONTH;
    patch.annualEntitlement = ANNUAL_ENTITLEMENT;
    patch.policyStartDate = POLICY_START;
    say(`Set the leave policy: ${ACCRUAL_PER_MONTH} days a month, ${ANNUAL_ENTITLEMENT} a year, from ${POLICY_START}.`);
  }
  // The old per-type allowances no longer mean anything.
  if (settings.entitlements !== undefined) {
    patch.entitlements = deleteField();
    say("Removed the old per-type allowances.");
  }

  const admins = users
    .filter(u => u.role === "admin" && u.active !== false && u.email)
    .map(u => u.email.toLowerCase());
  if (JSON.stringify(admins) !== JSON.stringify(settings.admins || [])) {
    patch.admins = admins;
    say(`Recorded ${admins.length} admin${admins.length === 1 ? "" : "s"} for the security rules.`);
  }

  if (Object.keys(patch).length) {
    await setDoc(doc(db, "settings", "main"), patch, { merge: true });
  }

  say("Done. Leave requests were not touched.");
  return log;
}
