import { auth, db, verifyCaller, userByEmail } from "./_lib/admin.js";

/*
 * Exchange a verified Google sign-in for LMS authorisation.
 *
 * The browser signs in with Google (Firebase Auth) and posts the resulting ID
 * token here. This function is the ONLY place that grants `role` and `docId`
 * custom claims, and it grants them only when the verified email matches an
 * active roster document. Firestore rules trust nothing else, so a Google
 * account that nobody has provisioned gets a token with no claims — which
 * opens exactly nothing.
 *
 * The client must call getIdToken(true) afterwards: claims land on the next
 * minted token, not the one it just sent.
 */
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const decoded = await verifyCaller(req);
  if (!decoded) {
    return res.status(401).json({ error: "unauthenticated", message: "Sign in with your Indexed Google account." });
  }

  const user = await userByEmail(decoded.email);
  if (!user) {
    // Known Google identity, but not on the roster. Strip any stale claims so
    // a removed employee cannot keep an old token alive.
    await auth().setCustomUserClaims(decoded.uid, null).catch(() => {});
    return res.status(403).json({
      error: "not_provisioned",
      message: "Your account isn't set up in Indexed LMS yet. Ask an admin to add you.",
    });
  }

  if (user.active === false) {
    await auth().setCustomUserClaims(decoded.uid, null).catch(() => {});
    return res.status(403).json({ error: "deactivated", message: "This account has been deactivated." });
  }

  const desired = { role: user.role || "member", docId: user.id };
  const current = decoded.role === desired.role && decoded.docId === desired.docId;

  if (!current) await auth().setCustomUserClaims(decoded.uid, desired);

  // Keep the roster pointing at the live Google identity.
  await db()
    .collection("users")
    .doc(user.id)
    .set(
      {
        uid: decoded.uid,
        lastLoginAt: new Date().toISOString(),
        ...(user.name ? {} : { name: decoded.name || decoded.email.split("@")[0] }),
        ...(user.photo || !decoded.picture ? {} : { photo: decoded.picture }),
      },
      { merge: true }
    );

  return res.status(200).json({
    ok: true,
    refreshRequired: !current,
    user: { id: user.id, name: user.name, email: user.email, role: desired.role, manager: user.manager ?? null },
  });
}
