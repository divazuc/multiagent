// Client-mode time rules (Lizi's book, decisions 06.11 §5-§6). Pure functions,
// computed in code and never by the model:
//   - a request is expected within 2 business days (Sun-Thu) of its opening,
//     same hour; opened on Fri/Sat → counted from Sunday 09:00;
//   - Diva's working hours (Sun-Thu 09:00-18:00) decide the "next working day"
//     line for whatever needs her out of hours.
// All in Israel wall-clock time; the text is what Lizi says ("יום ב׳ 09.11 ב-15:30").

export const BUSINESS_DAYS = 2;
export const WORK_START_HOUR = 9;
export const WORK_END_HOUR = 18;
const TZ = 'Asia/Jerusalem';
const DAY = 24 * 3600 * 1000;
const DAY_HE = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

// Israel wall clock as a naive UTC date (getUTC* = local fields).
function wall(at) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute));
}

const isWeekend = (w) => w.getUTCDay() === 5 || w.getUTCDay() === 6;
const pad = (n) => String(n).padStart(2, '0');

export function wallText(w) {
  return `יום ${DAY_HE[w.getUTCDay()]} ${pad(w.getUTCDate())}.${pad(w.getUTCMonth() + 1)} ב-${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}`;
}

// The expected end of a request opened (or returned for a fix) at `openedAt`.
export function expectedBy(openedAt) {
  let w = wall(openedAt);
  if (isWeekend(w)) {
    while (isWeekend(w)) w = new Date(w.getTime() + DAY);
    w.setUTCHours(WORK_START_HOUR, 0, 0, 0);
  }
  for (let n = 0; n < BUSINESS_DAYS; n++) {
    w = new Date(w.getTime() + DAY);
    while (isWeekend(w)) w = new Date(w.getTime() + DAY);
  }
  return w;
}

// What Lizi may say about it; also the grounding the outbound guard accepts.
export function expectedText(openedAt) {
  return `תוך ${BUSINESS_DAYS} ימי עסקים, עד ${wallText(expectedBy(openedAt))}`;
}

export function isOverdue(openedAt, now = Date.now()) {
  return expectedBy(openedAt).getTime() <= wall(now).getTime();
}

export function nowText(now = Date.now()) {
  return wallText(wall(now));
}

export function isWorkingHours(now = Date.now()) {
  const w = wall(now);
  const h = w.getUTCHours();
  return !isWeekend(w) && h >= WORK_START_HOUR && h < WORK_END_HOUR;
}
