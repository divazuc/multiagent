// Pure slot computation for the calendar module. All Dates in here are
// IL WALL CLOCK (same convention as isWithinWorkingHours in index.js);
// conversion to real UTC happens only at the Google API boundary.
const IL_TZ = 'Asia/Jerusalem';
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function utcToIlWall(d) {
  return new Date(d.toLocaleString('en-US', { timeZone: IL_TZ }));
}

// IL wall-clock of a UTC instant, expressed as if it were UTC — machine-tz
// independent (unlike new Date(localeString), which parses in machine tz).
function ilWallAsUtc(ms) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IL_TZ, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const g = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour % 24, +g.minute, +g.second);
}

export function ilWallToUtc(dateStr, timeStr) {
  const naive = new Date(`${dateStr}T${timeStr}:00Z`).getTime(); // wall time pretending UTC
  let offset = ilWallAsUtc(naive) - naive;   // IL offset at ~that instant
  let utc = naive - offset;
  offset = ilWallAsUtc(utc) - utc;           // second pass nails DST boundaries
  return new Date(naive - offset);
}

const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const atTime = (day, t) => { const [h, m] = t.split(':').map(Number); const d = new Date(day); d.setHours(h, m, 0, 0); return d; };

export function computeSlots({ settings, busy, now, holidays }) {
  const {
    duration_min = 30, buffer_min = 0, horizon_days = 14, min_notice_hours = 3,
    weekly = {}, overrides = {}, jewish_holidays_closed = true,
  } = settings ?? {};
  const durMs = duration_min * 60000;
  const stepMs = (duration_min + buffer_min) * 60000;
  const earliest = new Date(now.getTime() + min_notice_hours * 3600000);
  const slots = [];

  for (let dayOffset = 0; dayOffset <= horizon_days; dayOffset++) {
    const day = new Date(now); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() + dayOffset);
    const key = dateKey(day);
    if (jewish_holidays_closed && holidays?.has(key)) continue;
    const windows = key in overrides ? overrides[key] : (weekly[WEEKDAYS[day.getDay()]] ?? []);
    for (const w of windows ?? []) {
      const wStart = atTime(day, w.from).getTime();
      const wEnd = atTime(day, w.to).getTime();
      for (let start = wStart; start + durMs <= wEnd; start += stepMs) {
        const end = start + durMs;
        if (start < earliest.getTime()) continue;
        const blocked = (busy ?? []).some(b => start < b.end.getTime() && end > b.start.getTime());
        if (blocked) continue;
        slots.push({ date: key, from: hhmm(new Date(start)), to: hhmm(new Date(end)) });
      }
    }
  }
  slots.sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from));
  return slots;
}

import { hebDateDMY } from '../../heb-date.js';

const HEB_DAYS = ['יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת'];
const MAX_CONTEXT_SLOTS = 40;

export function formatSlotsContext(slots, settings) {
  if (!slots?.length) {
    return `## תיאום פגישות\nאין כרגע מועדים פנויים ביומן. אם הלקוח מבקש פגישה — בקש/י שם וטלפון והסבר/י שנציג יחזור לתאם ידנית. אין להמציא מועדים.`;
  }
  const byDay = new Map();
  for (const s of slots.slice(0, MAX_CONTEXT_SLOTS)) {
    if (!byDay.has(s.date)) byDay.set(s.date, []);
    byDay.get(s.date).push(s.from);
  }
  const lines = [...byDay.entries()].map(([date, times]) => {
    const d = new Date(`${date}T00:00:00`);
    // The customer-facing form first; the ISO key in brackets is what calendar.book takes.
    return `- ${HEB_DAYS[d.getDay()]} ${hebDateDMY(date)} [${date}]: ${times.join(', ')}`;
  });
  return `## תיאום פגישות (משך פגישה: ${settings.duration_min ?? 30} דק')
מועדים פנויים אמיתיים ביומן — אלה המועדים היחידים שמותר להציע (לעולם אל תמציא/י מועד אחר):
${lines.join('\n')}
כללים: הצע/י קודם את המועד הפנוי המוקדם ביותר. אם הלקוח מבקש יום/שעה אחרים — בחר/י מהרשימה בלבד.
ציין/י את התאריך והיום בדיוק כפי שהם מופיעים ברשימה למעלה. אל תחשב/י בעצמך איזה יום בשבוע חל בתאריך.
כשכותבים תאריך ללקוח — תמיד בפורמט 31/08/2026 (יום/חודש/שנה), לעולם לא בצורה שבסוגריים המרובעים; הצורה שבסוגריים היא רק בשביל השורה של calendar.book.
כאשר הלקוח אישר מועד — ואם שמו כבר ידוע לך מהקשר העסק (למשל "שם הלקוח ידוע") אל תשאל/י אותו שוב, השתמש/י בו — הוסף/י בסוף התשובה שורה נפרדת בפורמט המדויק:
<<ACTION:calendar.book{"slot":"YYYY-MM-DDTHH:MM","name":"שם הלקוח","phone":"טלפון אם ידוע"}>>
אל תבטיח/י שהפגישה נקבעה לפני שקיבלת אישור מועד + שם. אל תציג/י את השורה הזאת ללקוח כטקסט רגיל.
כשאת/ה שולח/ת ACTION — התשובה שלך מסתיימת בבקשת האישור בלבד. אל תכתוב/י "נתראה", "נקבע", "מחכה לך" או כל ניסוח שמשתמע ממנו שהפגישה כבר סגורה; המערכת מוסיפה הודעת אישור אוטומטית אחרי הביצוע, ולעיתים המועד נתפס בינתיים והבקשה נדחית — הכרזה מוקדמת תסתור את ההודעה שתגיע מיד אחריה.
אל תמציא/י פרטים על הפגישה שלא מופיעים כאן: לא מיקום, לא זום או לינק, לא משך אחר, ולא "אשלח פרטים בהמשך". אם הלקוח שואל איפה מתקיימת הפגישה ואין לך את המידע — אמור/י שנעדכן בהמשך, בלי לנחש.`;
}

// The slot offer sent to the client when the owner releases a tentative
// booking ("שינוי מועד" in the approval message) — real computed slots
// ([{date, from, to}]), at most 3 days × 3 times. Null when there is nothing
// real to offer, so the caller says "we'll get back to you" instead of
// inventing availability. Moved here from the old express meeting layer
// (lib/booster-meeting.js, removed 12.2026) — it never was express-specific.
const MAX_OFFER_DAYS = 3;
const MAX_TIMES_PER_DAY = 3;
export function formatSlotOffer(slots) {
  if (!Array.isArray(slots) || slots.length === 0) return null;
  const byDay = new Map();
  for (const s of slots) {
    if (!s?.date || !s?.from) continue;
    if (!byDay.has(s.date)) {
      if (byDay.size >= MAX_OFFER_DAYS) break; // slots arrive date-sorted
      byDay.set(s.date, []);
    }
    const times = byDay.get(s.date);
    if (times.length < MAX_TIMES_PER_DAY) times.push(s.from);
  }
  if (!byDay.size) return null;
  const lines = [...byDay.entries()].map(([date, times]) => {
    const day = HEB_DAYS[new Date(`${date}T00:00:00`).getDay()]; // NaN index → undefined
    return `- ${day ? `${day} ` : ''}${hebDateDMY(date)}: ${times.join(', ')}`;
  });
  return `יש לי כמה מועדים פנויים לפגישה:\n${lines.join('\n')}\nאיזה מועד נוח לך? אפשר פשוט לענות לי כאן 🙂`;
}
