const RESEND_API_KEY = process.env.RESEND_API_KEY;
const FROM = process.env.EMAIL_FROM || "Indexed LMS <lms@joinindexed.com>";

export const APP_URL = (process.env.APP_URL || "https://indexed-lms.vercel.app").replace(/\/$/, "");

/* Indexed brand — near-black canvas, teal accent, Barlow.
 * Email clients strip <style> unpredictably, so every rule that matters is
 * also inlined on the element itself. */
const BRAND = {
  bg: "#0A0A0A",
  surface: "#141414",
  surface2: "#101010",
  line: "#262626",
  line2: "#3A3A3A",
  text: "#F2F2F2",
  text2: "#C8C8C8",
  muted: "#A3A3A3",
  teal: "#57D7E2",
  tealDark: "#20B0BC",
  tealWash: "#101A1C",
  amber: "#F0A35E",
  font: "'Barlow','Helvetica Neue',Helvetica,Arial,sans-serif",
};

export const STATUS_COLOUR = {
  approved: BRAND.teal,
  rejected: BRAND.amber,
  cancelled: BRAND.muted,
  pending: BRAND.text2,
};

/** Key/value rows inside a dark panel. */
export function detailTable(rows) {
  const cells = rows
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(
      ([label, value], i) => `
      <tr>
        <td style="padding:9px 0;${i ? `border-top:1px solid ${BRAND.line};` : ""}font-size:14px;color:${BRAND.muted};font-family:${BRAND.font};">${label}</td>
        <td style="padding:9px 0;${i ? `border-top:1px solid ${BRAND.line};` : ""}font-size:14px;color:${BRAND.text};font-weight:600;text-align:right;font-family:${BRAND.font};">${value}</td>
      </tr>`
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.surface2};border:1px solid ${BRAND.line};border-radius:10px;padding:6px 18px;margin:20px 0;">${cells}</table>`;
}

export function button(label, href = APP_URL) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 6px;"><tr><td style="border-radius:8px;background:${BRAND.teal};">
    <a href="${href}" style="display:inline-block;padding:13px 26px;font-family:${BRAND.font};font-size:15px;font-weight:600;color:#0A0A0A;text-decoration:none;">${label}</a>
  </td></tr></table>`;
}

/** Wraps body content in the Indexed shell. */
export function layout({ eyebrow, heading, body, accent = BRAND.teal }) {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">
<link href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:0;background:${BRAND.bg};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.bg};padding:32px 16px;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${BRAND.surface};border:1px solid ${BRAND.line};border-radius:12px;overflow:hidden;">
    <tr><td style="padding:22px 32px;border-bottom:1px solid ${BRAND.line};">
      <span style="font-family:${BRAND.font};font-size:20px;font-weight:700;color:${BRAND.text};letter-spacing:-0.01em;">Indexed</span>
      <span style="font-family:${BRAND.font};font-size:20px;font-weight:600;color:${BRAND.teal};margin-left:6px;">LMS</span>
    </td></tr>
    <tr><td style="padding:32px;">
      ${eyebrow ? `<div style="font-family:${BRAND.font};font-size:14px;font-weight:600;color:${accent};margin-bottom:6px;">${eyebrow}</div>` : ""}
      <h1 style="margin:0 0 14px;font-family:${BRAND.font};font-size:26px;font-weight:600;color:${BRAND.text};letter-spacing:-0.01em;line-height:1.2;">${heading}</h1>
      <div style="font-family:${BRAND.font};font-size:15px;line-height:1.6;color:${BRAND.text2};">${body}</div>
    </td></tr>
    <tr><td style="padding:18px 32px;border-top:1px solid ${BRAND.line};background:${BRAND.surface2};">
      <span style="font-family:${BRAND.font};font-size:13px;color:${BRAND.muted};">Indexed LMS · <a href="${APP_URL}" style="color:${BRAND.teal};text-decoration:none;">${APP_URL.replace(/^https?:\/\//, "")}</a></span>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

export async function sendEmail(to, subject, html) {
  if (!RESEND_API_KEY) {
    console.warn("RESEND_API_KEY not set — skipping email to", to);
    return null;
  }
  if (!to) return null;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${RESEND_API_KEY}`,
      },
      body: JSON.stringify({ from: FROM, to, subject, html }),
    });
    const data = await res.json();
    if (!res.ok) console.warn("Resend rejected message:", data?.message || res.status);
    return data;
  } catch (err) {
    console.error("Email send failed:", err.message);
    return null;
  }
}

export { BRAND };
