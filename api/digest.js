import { botIdToken, listDocs, patchDoc } from "./_lib/fire.js";
import * as slack from "./_lib/slack.js";
import { APP_URL } from "./_lib/email.js";
import * as leave from "./_lib/leave.js";
import { syncLeaveStatuses } from "./_lib/leave-statuses.js";
import { syncToPulse, syncHolidaysToPulse } from "./_lib/pulse.js";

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

/**
 * The holiday run that starts on the next working day, if today is a working day just before it.
 * Friday before a Monday holiday counts; a day that is itself a holiday doesn't (the heads-up already went).
 */
export function upcomingHoliday(holidays, today) {
  const isWeekend = iso => [0, 6].includes(new Date(`${iso}T00:00:00`).getDay());
  if (isWeekend(today) || holidays.some(h => h.date === today)) return null;
  let next = addDays(today, 1);
  while (isWeekend(next)) next = addDays(next, 1);
  const block = holidayBlock(holidays, next);
  return block ? { ...block, start: next } : null;
}

/** The day before a company holiday, a heads-up in the out-of-office channel. */
async function postHolidayHeadsUp(settings, today, target) {
  const h = upcomingHoliday(leave.parseHolidays(settings), today);
  if (!h) return null;
  const when = h.start === addDays(today, 1) ? "Tomorrow" : pretty(h.start, { weekday: "long" });
  const what = h.names.join(" and ");
  const text = `🎉 *${when} is a company holiday: ${what}.* Indexed is closed${h.end > h.start ? ` until ${pretty(h.end)}` : ""}, and everyone's back on ${pretty(h.back, { weekday: "long", day: "numeric", month: "short" })}. Please wrap up anything urgent today and let clients know if they're expecting something.`;
  const posted = await slack.postToChannel(target, text.replace(/\*/g, ""), [{ type: "section", text: { type: "mrkdwn", text } }]);
  return { text, ok: posted.ok };
}

/**
 * The working day before someone's leave (Friday for a Monday start, the day before a holiday break), DM them the
 * "Before you go" checklist. Only on working days, so a holiday doesn't send it twice.
 */
export function startingNextWorkingDay(requests, holidays, today) {
  const skip = new Set(holidays.map(h => h.date));
  const isWorking = d => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) && !skip.has(d);
  if (!isWorking(today)) return [];
  const firstWorking = d => { for (let i = 0; i < 60 && !isWorking(d); i++) d = addDays(d, 1); return d; };
  const next = firstWorking(addDays(today, 1));
  return requests.filter(r => r.status === "approved" && r.endDate >= r.startDate && firstWorking(r.startDate) === next && firstWorking(r.startDate) <= r.endDate);
}

async function sendBeforeYouGo(requests, byId, settings, today) {
  const sent = [];
  for (const r of startingNextWorkingDay(requests, leave.parseHolidays(settings), today)) {
    const u = byId[r.userId];
    if (!u?.email || u.active === false) continue;
    const span = r.startDate === r.endDate ? pretty(r.startDate) : `${pretty(r.startDate)} – ${pretty(r.endDate)}`;
    const half = leave.isHalfDay(r) ? ` (${leave.halfDayText(r)})` : "";
    // Pulse weeks run Saturday to Friday and lock on Friday night. If they're off on this week's Friday, the week
    // locks while they're away, so it has to be submitted before they go (the week has started, so Pulse allows it).
    const thisFriday = addDays(today, (5 - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7);
    const offOnLockDay = r.startDate <= thisFriday && r.endDate >= thisFriday;
    // In December, Pulse lets a later week be submitted early once every working day in it is filled (leave included).
    const laterFridays = [];
    for (let f = addDays(thisFriday, 7); f <= r.endDate; f = addDays(f, 7)) if (addDays(f, -6).slice(5, 7) === "12" && today.slice(5, 7) === "12") laterFridays.push(f);
    const text = [
      `:airplane: *Before you go* — your leave starts ${pretty(r.startDate, { weekday: "long" })}: ${span}${half}.`,
      "",
      "Work through this before you log off today:",
      "• *Slack status* — set automatically, check it looks right",
      "• *Post in <#C0CMRJRUXTN>* with your dates and who's covering",
      "• *Block Google Calendar* as Out of office",
      "• *Turn on your Gmail auto-reply* and update your signature",
      "• *Hand over open client work*",
      "• *Indexed Pulse* — your leave days are added as Leave automatically",
      ...(offOnLockDay
        ? ["", `:warning: *You're off on ${pretty(thisFriday)}, when your timesheet locks. Submit this week's timesheet in <https://indexedpulse.up.railway.app|Indexed Pulse> today, before you go.*`]
        : []),
      ...(laterFridays.length
        ? [`:warning: *You're also off when the ${laterFridays.length === 1 ? "week" : "weeks"} ending ${laterFridays.map(f => pretty(f)).join(" and ")} ${laterFridays.length === 1 ? "locks" : "lock"}. Your leave is already filled in, so submit ${laterFridays.length === 1 ? "that week" : "those weeks"} in Pulse today too (open the week and click Submit week).*`]
        : []),
    ].join("\n");
    const res = await slack.dm(u.email, "Before you go: your leave starts soon", [
      { type: "section", text: { type: "mrkdwn", text } },
      { type: "context", elements: [{ type: "mrkdwn", text: `<${APP_URL}|View in Indexed LMS>` }] },
    ]);
    sent.push(`${u.name}${res?.ok === false ? ` (failed: ${res.error})` : ""}`);
  }
  if (sent.length) console.log("Before you go sent to:", sent.join(", "));
  return sent;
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
    // What the last post said, so an unchanged week doesn't repeat itself.
    const lastPost = settingsDocs.find(s => s.id === "digest") || {};

    const today = todayISO();
    const byId = Object.fromEntries(users.map(u => [u.id, u]));
    const { offToday, backToday, comingUp } = selectLeave(requests, today);
    const holidayStatus = isPreview ? null : await setHolidayStatuses(users, settings, today);
    const holidayHeadsUp = await postHolidayHeadsUp(settings, today, target);
    // Once a day, make sure everyone on leave (or about to be) has the right status, in case a run was missed.
    const leaveStatuses = isPreview ? null : await syncLeaveStatuses({ users, requests, settings, full: true });
    // Keep Pulse in step: every approved leave that hasn't ended yet is (re)sent, so anything approved before the
    // sync existed, or missed, is filled in before the person goes. Pulse replaces a request's days, so this is safe to repeat.
    if (!isPreview) await syncHolidaysToPulse(leave.parseHolidays(settings));
    if (!isPreview) {
      for (const r of requests.filter(x => x.status === "approved" && x.endDate >= today)) {
        const u = byId[r.userId];
        if (u?.email) await syncToPulse(r, u.email, leave.holidaysFor(u, settings));
      }
    }
    const beforeYouGo = isPreview ? null : await sendBeforeYouGo(requests, byId, settings, today);

    // Company holidays today or in the next seven days, for the digest.
    const holidaysSoon = leave.parseHolidays(settings)
      .filter(h => h.date >= today && h.date <= addDays(today, 7))
      .sort((a, b) => a.date.localeCompare(b.date));

    const isMonday = new Date(`${today}T00:00:00Z`).getUTCDay() === 1;

    /*
     * Two kinds of thing go in this post, and they do not repeat the same way.
     *
     *   Who is off today — every day. It is today's state, and the team needs
     *   it on Thursday even if Wednesday said the same names.
     *
     *   What is coming up — the whole week's leave and company holidays on
     *   Monday, and after that only what Monday did not already say. Someone
     *   who books on Wednesday gets announced on Thursday; everyone Monday
     *   already covered stays quiet.
     *
     * settings/digest remembers which requests Monday announced. A baseline
     * from a previous week is ignored, so a missed Monday starts clean.
     */
    const mondayOf = addDays(today, -(((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)));
    const baselineIsCurrent = lastPost.baselineWeekOf === mondayOf;
    const announced = new Set(isMonday || !baselineIsCurrent ? [] : lastPost.announced || []);

    const comingUpShown = isMonday ? comingUp : comingUp.filter(r => !announced.has(r.id));
    // Mid-week, a company holiday is only news on the day itself; Monday lists the week.
    const holidaysShown = isMonday ? holidaysSoon : holidaysSoon.filter(h => h.date === today);

    const nothingToSay =
      !offToday.length && !backToday.length && !comingUpShown.length && !holidaysShown.length;

    if (nothingToSay && !isMonday) {
      console.log("Nobody off today and nothing new since Monday — not posting.");
      if (isPreview) {
        await slack.postToChannel(
          target,
          "Digest preview: nobody is off today and nothing has been booked since Monday, so on a real weekday morning this would post nothing at all."
        );
      }
      return res.status(200).json({
        ok: true, posted: false, reason: "nothing new since Monday",
        preview: isPreview, holidayStatus, holidayHeadsUp,
      });
    }

    const quiet = nothingToSay;

    const lines = [];

    if (quiet) lines.push("✅ Nobody's off this week, and there are no company holidays coming up.");

    if (offToday.length) {
      lines.push(`*Off today*`);
      for (const r of offToday) {
        const who = await mention(byId[r.userId]);
        const emoji = LEAVE_EMOJI[r.type] || "📋";
        if (leave.isHalfDay(r)) { lines.push(`${emoji} ${who} — ${leave.halfDayText(r)}`); continue; }
        const back = pretty(addDays(r.endDate, 1));
        lines.push(`${emoji} ${who} — back ${back}`);
      }
      lines.push("");
    }

    if (comingUpShown.length) {
      lines.push(isMonday ? `*Off in the next week*` : `*Just booked*`);
      for (const r of comingUpShown) {
        const who = await mention(byId[r.userId]);
        const emoji = LEAVE_EMOJI[r.type] || "📋";
        const holidays = leave.holidaysFor(byId[r.userId], settings);
        const days = leave.requestDays(r, holidays);
        const span =
          r.startDate === r.endDate
            ? pretty(r.startDate)
            : `${pretty(r.startDate)} – ${pretty(r.endDate)}`;
        lines.push(`${emoji} ${who} — ${span} (${leave.isHalfDay(r) ? leave.halfDayText(r) : leave.daysText(days)})`);
      }
      lines.push("");
    }

    if (holidaysShown.length) {
      lines.push(`*Company holidays*`);
      for (const h of holidaysShown) lines.push(`🎉 ${h.date === today ? "Today" : pretty(h.date)} — ${h.name}`);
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

    const summary = quiet
      ? "nobody off this week"
      : [
          offToday.length ? `${offToday.length} off today` : null,
          comingUpShown.length
            ? isMonday ? `${comingUpShown.length} coming up` : `${comingUpShown.length} just booked`
            : null,
          holidaysShown.length ? `${holidaysShown.length} company holiday${holidaysShown.length === 1 ? "" : "s"}` : null,
        ].filter(Boolean).join(", ") || "team update";

    const posted = await slack.postToChannel(target, `${heading} — ${summary}`, blocks);

    if (!posted.ok) {
      console.error("Digest not posted:", posted.error);
      return res.status(502).json({ ok: false, error: posted.error });
    }

    if (!isPreview) {
      // Monday sets the week's baseline; later days add whatever they announced.
      const nowAnnounced = isMonday
        ? comingUp.map(r => r.id)
        : [...announced, ...comingUpShown.map(r => r.id)];
      await patchDoc(
        "settings",
        "digest",
        { announced: nowAnnounced, baselineWeekOf: mondayOf, postedOn: today, summary },
        token
      ).catch(err => console.warn("Couldn't record what was announced:", err.message));
    }

    console.log(`Digest posted: ${summary}`);
    return res.status(200).json({
      ok: true,
      posted: true,
      offToday: offToday.length,
      comingUp: comingUp.length,
      backToday: backToday.length,
      holidayStatus,
      holidayHeadsUp,
    });
  } catch (err) {
    console.error("digest failed:", err);
    return res.status(500).json({ error: "internal_error", message: err.message });
  }
}
