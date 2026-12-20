// Lizi answers an express client's add-on question from Diva's price list
// (spec 2026-12-01 §10א, technical part "מחירון התוספות"; decisions 01.12
// evening; Diva's scripts of 02.12: addon, addon-yes). Off unless LIZI_X2_ADDONS=on.
//
//   the client asks for something to add (a blog, a page, a domain, another
//   sketch…) → the agent calls quote_addon with his words → code matches them
//   to a row of the list Booster pushed to the portal (GET /bot/x/addons, only
//   rows Diva approved) by its name and aliases, and the client's package:
//     match  → the fixed answer: yes · what is included (bullets) · "X ₪ + מע"מ"
//              · how later use counts in the monthly requests · "להזמין?" with buttons
//     no row, a row for another package, a change of the monthly price
//     ("move to a business site"), or the list cannot be read
//            → Diva's "not sure" sentence + a line to Diva. Lizi never guesses a price.
//   the client's yes on that answer → the approval goes to the portal
//   (POST /bot/x/addon-order; Booster pulls it into addon_orders as
//   awaiting_payment and sends Diva the line with the sum and a ready message
//   for the payment link) + Diva's addon-yes sentence. The portal does not take
//   it → the same line goes straight to Diva, so no approval is lost.
//
// No price lives here: every sum comes from the row the portal returned.
import { isPlainYes } from './guards.js';

export const addonsOn = (env = process.env) => env.LIZI_X2_ADDONS === 'on';

const PACKAGES = ['x2_landing', 'x2_site'];

// Hebrew letters and digits only, one space: "הבלוג!" and "בלוג" compare.
const norm = (s) => String(s ?? '').toLowerCase().replace(/[֑-ׇ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function priceText(row) {
  const base = `${Number(row.price_ils).toLocaleString('he-IL')} ₪ + מע"מ`;
  return row.recurring === 'yearly' ? `${base} לשנה` : base;
}

// The rows of the portal's answer that Lizi may quote: approved (when the
// portal says), a key, a name and a whole price. Anything else is dropped.
export function cleanAddons(list) {
  const rows = Array.isArray(list) ? list : Array.isArray(list?.addons) ? list.addons : [];
  return rows.filter((r) => r && typeof r === 'object'
    && /^[a-z0-9_]{2,40}$/.test(String(r.key ?? ''))
    && String(r.name ?? '').trim()
    && Number.isInteger(r.price_ils) && r.price_ils >= 0
    && (r.status === undefined || r.status === 'approved'))
    .map((r) => ({
      key: r.key, name: String(r.name).trim(),
      aliases: (Array.isArray(r.aliases) ? r.aliases : []).map(String).filter((a) => a.trim()),
      builds: (Array.isArray(r.builds) ? r.builds : []).map((b) => String(b).trim()).filter(Boolean),
      price_ils: r.price_ils, recurring: r.recurring ?? 'none',
      later_use: r.later_use ? String(r.later_use).trim() : null,
      counts_as_request: !!r.counts_as_request,
      packages: (Array.isArray(r.packages) && r.packages.length ? r.packages : PACKAGES).map(String),
      price_text: priceText(r),
    }));
}

// "Move to a business site" changes the monthly price: always Diva's (spec §10א).
const TO_SITE = /אתר תדמית|לעבור לאתר|מעבר לאתר/;

// → { row } | { why: 'to_site' | 'none' | 'package' }
export function matchAddon(rows, words, pkg = null) {
  const w = ` ${norm(words)} `;
  if (TO_SITE.test(String(words ?? ''))) return { why: 'to_site' };
  let best = null;
  for (const row of rows) {
    for (const name of [row.name, ...row.aliases]) {
      const a = norm(name);
      if (a.length < 2 || !w.includes(a)) continue;
      if (!best || a.length > best.len) best = { row, len: a.length };
    }
  }
  if (!best) return { why: 'none' };
  const { row } = best;
  if (row.recurring === 'monthly_change') return { why: 'to_site' };
  // The client's package unknown: only a row for both packages is safe to quote.
  const fits = pkg ? row.packages.includes(pkg) : PACKAGES.every((p) => row.packages.includes(p));
  return fits ? { row } : { why: 'package' };
}

const QUOTE_HEAD = 'כן, אפשר להוסיף ';
const QUOTE_ASK = 'להזמין?';

const sentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);

// The 5-update pack (Booster 208b5dc7, Diva 16.12): valid 60 days from the payment, and one payment buys one pack (the
// Morning page is limited to quantity 1). Said once even when the row's own lines already carry the 60 days.
const PACK_KEY = 'updates_5';
const packTerms = (row) => (row.builds.some((b) => b.includes('60 יום'))
  ? 'כל תשלום מוסיף חבילה אחת.'
  : 'העדכונים לניצול תוך 60 יום מרגע התשלום, וכל תשלום מוסיף חבילה אחת.');

// x2_addon_quote: yes · what is included · the price · later use · the question.
export function quoteText(row) {
  const later = row.later_use
    ? sentence(row.later_use)
    : row.key === PACK_KEY ? packTerms(row)
      : row.counts_as_request ? 'אחר כך, כל שינוי בזה נספר כבקשה מתוך הבקשות של החודש.' : null;
  return [
    `${QUOTE_HEAD}${row.name}.`,
    ...(row.builds.length ? ['מה כלול:', ...row.builds.map((b) => `• ${b}`)] : []),
    row.recurring === 'yearly' ? `המחיר: ${priceText(row)}.` : `המחיר: ${priceText(row)}, תשלום חד-פעמי.`,
    ...(later ? [later] : []),
    QUOTE_ASK,
  ].join('\n');
}

// Diva's buttons of the addon script.
export const QUOTE_BUTTONS = [{ id: 'x2a:yes', title: 'כן, להזמין' }, { id: 'x2a:no', title: 'לא עכשיו' }];

// The quote the client saw (also one Diva edited in the shadow week, as long
// as its head and price stayed): { name, price_ils } or null.
export function parseQuote(text) {
  const t = String(text ?? '');
  const head = new RegExp(`^${QUOTE_HEAD}(.+)\\.$`, 'm').exec(t);
  const price = /(\d[\d,]*)\s*₪\s*\+\s*מע"מ/.exec(t);
  if (!head || !price || !t.includes(QUOTE_ASK)) return null;
  return { name: head[1].trim(), price_ils: Number(price[1].replace(/,/g, '')) };
}

// The client's yes on the quote: a plain yes or the button, never "לא עכשיו".
export const ordersAddon = (message) => {
  const t = String(message ?? '').trim();
  return /^כן,? להזמין/.test(t) || (isPlainYes(t) && !/לא עכשיו/.test(t));
};

// The line to Diva when the portal could not take the approval: the client,
// the add-on, the sum, and a ready message for the payment link.
export function orderLine(who, row, price) {
  const sum = priceText({ ...row, price_ils: price });
  const first = String(who ?? '').trim().split(/\s+/)[0];
  return [
    `🧩 לקוח אישר תוספת: ${who} · ${row.name} · ${sum}`,
    'הודעה מוכנה, להדביק בה את קישור התשלום ולשלוח:',
    '',
    `${first ? `שלום ${first}` : 'שלום'}, הנה הקישור לתשלום על ${row.name}:`,
    '‹קישור התשלום›',
    `הסכום: ${sum}${row.recurring === 'yearly' ? '' : ', תשלום חד-פעמי'}.`,
    'מיד אחרי התשלום מתחילים לעבוד על זה.',
  ].join('\n');
}
