import { botIdToken, listDocs } from "./_lib/fire.js";
import * as slack from "./_lib/slack.js";
import { APP_URL } from "./_lib/email.js";
import * as leave from "./_lib/leave.js";

/*
 * The daily out-of-office digest.
 *
 * Posted to #indexed-out-of-office on weekday mornings: who is off today,
 * who is back today, and what is coming in the next seven days. People are
 * tagged by their Slack id so the post reaches them, which also means a
 * missing Slack account degrades to a plain name rather than breaking.
 *
 * Triggered by the Vercel cron in vercel.json. CRON_SECRET, which Vercel
 * sends as a bearer token, keeps the endpoint from being a public spam
 * button — exactly the hole the old /api/notify had.
 *
 * Nothing is posted on a quiet day. A channel that says "nobody is off"
 * every morning is a channel people mute.
 */

const CRON_SECRET = process.env.CRON_SECRET;
const CHANNEL = process.env.SLACK_OOO_CHANNEL || "#indexed-out-of-office";

const LEAVE_EMOJI = {
  "Personal Leave": "🌴",
  "Sick Leave": "🤒",
  "Unpaid Leave": "💸",
  Others: "✨",
};

const todayISO = () => new Date().toLocaleDateString("en-CA");
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
};
const pretty = (iso, opts = { weekday: "short", day: "numeric", month: "short" }) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", opts);

/** `<@U123>` if we can find them in Slack, otherwise just their name. */
async function mention(user) {
  if (!user?.email) return user?.name || "Someone";
  const id = await slack.lookupUserId(user.email);
  return id ? `<@${id}>` : `*${user.name}*`;
}


/**
 * Split approved leave into the three groups the digest reports.
 * Exported so the date boundaries can be tested without Slack or Firestore.
 */
export function selectLeave(requests, today, horizonDays = 7) {
  const approved = requests.filter(r => r.status === "approved");
  const weekEnd = addDays(today, horizonDays);
  return {
    // Covers today, inclusive of both ends.
    offToday: approved
      .filter(r => r.startDate <= today && r.endDate >= today)
      .sort((a, b) => a.endDate.localeCompare(b.endDate)),
    // Their last day off was yesterday, so today is their first day back.
    backToday: approved.filter(r => r.endDate === addDays(today, -1)),
    // Starts after today, within the horizon.
    comingUp: approved
      .filter(r => r.startDate > today && r.startDate <= weekEnd)
      .sort((a, b) => a.startDate.localeCompare(b.startDate)),
  };
}

/**
 * If today is a company holiday, the run of days off it starts or sits in: the holidays plus any
 * weekend straight after, so a Thursday–Friday Diwali is off until Sunday and everyone is back Monday.
 * Exported so the dates can be tested without Slack or Firestore.
 */
export function holidayBlock(holidays, today) {
  const byDate = new Map(holidays.map(h => [h.date, h]));
  if (!byDate.has(today)) return null;
  const isWeekend = iso => [0, 6].includes(new Date(`${iso}T00:00:00`).getDay());
  const names = [];
  let end = today;
  for (let d = today; byDate.has(d) || isWeekend(d); d = addDays(d, 1)) {
    const name = byDate.get(d)?.name.replace(/\s*\(in lieu[^)]*\)/i, "").trim(); // keep the status short
    if (name && !names.includes(name)) names.push(name);
    end = d;
  }
  return { names, end, back: addDays(end, 1) };
}

/** On a company holiday, everyone's Slack status shows it until the holiday (and any weekend after) is over. */
async function setHolidayStatuses(users, settings, today) {
  const block = holidayBlock(leave.parseHolidays(settings), today);
  if (!block) return null;
  const text = `Public holiday – ${block.names.join(", ")} · back ${pretty(block.back)}`;
  const expiry = Math.floor(new Date(`${block.end}T23:59:59+05:30`).getTime() / 1000);
  const result = { text, set: 0, skipped: [] };
  for (const u of users.filter(x => x.active !== false && x.email)) {
    const err = await slack.setHolidayStatus(u.email, text, expiry);
    if (err) result.skipped.push(`${u.name}: ${err}`); else result.set++;
  }
  console.log(`Holiday status "${text}" set for ${result.set}; skipped:`, result.skipped.join("; ") || "none");
  return result;
}

export default async function handler(req, res) {
  // Vercel's scheduler sends the secret; anyone else is turned away.
  const auth = req.headers.authorization || "";
  if (!CRON_SECRET || auth !== `Bearer ${CRON_SECRET}`) {
    return res.status(401).json({ error: "unauthorised" });
  }

  // `?to=` sends this run somewhere else — a Slack user id delivers it as a
  // DM. For checking a change before the whole team sees it. Only reachable
  // with the cron secret, so it cannot be used to spam anyone.
  const target = (req.query?.to || "").trim() || CHANNEL;
  const isPreview = target !== CHANNEL;

  try {
    const token = await botIdToken();
    const [users, requests, settingsDocs] = await Promise.all([
      listDocs("users", token),
      listDocs("requests", token),
      listDocs("settings", token),
    ]);
    const settings = settingsDocs.find(s => s.id === "main") || {};

    const today = todayISO();
    const byId = Object.fromEntries(users.map(u => [u.id, u]));
    const { offToday, backToday, comingUp } = selectLeave(requests, today);
    const holidayStatus = isPreview ? null : await setHolidayStatuses(users, settings, today);

    if (!offToday.length && !comingUp.length && !backToday.length) {
      console.log("Nobody off or returning — not posting.");
      if (isPreview) {
        await slack.postToChannel(
          target,
          "Digest preview: nobody is off today and nobody is off in the next week, so on a real weekday morning this would post nothing at all."
        );
      }
      return res.status(200).json({ ok: true, posted: false, reason: "quiet day", preview: isPreview, holidayStatus });
    }

    const lines = [];

    if (offToday.length) {
      lines.push(`*Off today*`);
      for (const r of offToday) {
        const who = await mention(byId[r.userId]);
        const emoji = LEAVE_EMOJI[r.type] || "📋";
        const back = pretty(addDays(r.endDate, 1));
        lines.push(`${emoji} ${who} — back ${back}`);
      }
      lines.push("");
    }

    if (comingUp.length) {
      lines.push(`*Off in the next week*`);
      for (const r of comingUp) {
        const who = await mention(byId[r.userId]);
        const emoji = LEAVE_EMOJI[r.type] || "📋";
        const holidays = leave.holidaysFor(byId[r.userId], settings);
        const days = leave.workingDays(r.startDate, r.endDate, holidays);
        const span =
          r.startDate === r.endDate
            ? pretty(r.startDate)
            : `${pretty(r.startDate)} – ${pretty(r.endDate)}`;
        lines.push(`${emoji} ${who} — ${span} (${days} day${days === 1 ? "" : "s"})`);
      }
      lines.push("");
    }

    if (backToday.length) {
      const names = [];
      for (const r of backToday) names.push(await mention(byId[r.userId]));
      lines.push(`👋 Back today: ${names.join(", ")}`);
      lines.push("");
    }

    const heading = `🌴 Who's off — ${pretty(today, { weekday: "long", day: "numeric", month: "long" })}`;

    const blocks = [
      { type: "header", text: { type: "plain_text", text: heading } },
      { type: "section", text: { type: "mrkdwn", text: lines.join("\n").trim() } },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: isPreview
              ? `:test_tube: Preview, sent only to you. The real one goes to ${CHANNEL} on weekdays at 10:00 IST.`
              : `Book or check your own leave in <${APP_URL}|Indexed LMS>. Heading off? Post your cover here too.`,
          },
        ],
      },
    ];

    const summary =
      offToday.length
        ? `${offToday.length} off today` + (comingUp.length ? `, ${comingUp.length} coming up` : "")
        : `${comingUp.length} off in the next week`;

    const posted = await slack.postToChannel(target, `${heading} — ${summary}`, blocks);

    if (!posted.ok) {
      console.error("Digest not posted:", posted.error);
      return res.status(502).json({ ok: false, error: posted.error });
    }

    console.log(`Digest posted: ${summary}`);
    return res.status(200).json({
      ok: true,
      posted: true,
      offToday: offToday.length,
      comingUp: comingUp.length,
      backToday: backToday.length,
      holidayStatus,
    });
  } catch (err) {
    console.error("digest failed:", err);
    return res.status(500).json({ error: "internal_error", message: err.message });
  }
}
