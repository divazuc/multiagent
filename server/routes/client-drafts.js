// Shadow-week drafts (spec 2026-11-05 §6.3, stage 5) — the pages behind the
// three Telegram links of a client-mode draft (lib/client-mode/shadow.js).
//
// Public like /meeting and /approve: the one-time token IS the credential
// (32 random bytes, stored only as a SHA-256 hash). GET is side-effect-free
// because Telegram prefetches every link it shows; the actions are POSTs from
// the page's own forms. A forged token, an expired draft (24h) or a draft a
// newer turn replaced gets a plain Hebrew page and nothing happens.
import express, { Router } from 'express';
import { page, sendPage as send, escapeHtml as esc } from '../lib/approvals.js';
import { findDraft, sendDraft, standDraft } from '../lib/client-mode/shadow.js';

const router = Router();
const form = express.urlencoded({ extended: false, limit: '20kb' });

const NOT_VALID = () => page('הקישור לא בתוקף', '<p>הקישור שגוי או שפג תוקפו. שום דבר לא נשלח ללקוח.</p>', 404);
const ALREADY = (row) => page('כבר טופל', row?.status === 'superseded'
  ? '<p>הלקוח כתב עוד, ונשלחה אלייך טיוטה חדשה במקום הזאת.</p>'
  : '<p>הטיוטה הזאת כבר טופלה.</p>');
const OOPS = () => page('משהו השתבש', '<p>לא נשלח כלום. נסי שוב עוד רגע.</p>', 500);

const STYLE = '<style>.bubble{background:#e7f8dc;border-radius:10px;padding:12px 14px;text-align:right;white-space:pre-wrap;margin:8px 0 16px}.in{background:#f0f2f5}textarea{width:100%;box-sizing:border-box;min-height:160px;font:inherit;font-size:16px;padding:10px;border:1px solid #ccd;border-radius:10px;direction:rtl}label{display:block;text-align:right;color:#555;font-size:14px}main{max-width:min(420px,92vw)}</style>';

const bubbles = (row) => [
  STYLE,
  `<label>${esc(row.context?.who ?? 'הלקוח')} כתב/ה:</label><div class="bubble in">${esc(row.client_message || '(קובץ בלי טקסט)')}</div>`,
].join('');

const action = (token, verb, label, cls = 'ok', inner = '') =>
  `<form method="post" action="/client-draft/${encodeURIComponent(token)}/${verb}">${inner}<button class="${cls}" type="submit">${label}</button></form>`;

async function load(req, res) {
  const { state, row } = await findDraft(req.params.token);
  if (state === 'done') { send(res, ALREADY(row)); return null; }
  if (state !== 'ok') { send(res, NOT_VALID()); return null; }
  return row;
}

router.get('/client-draft/:token/:action', async (req, res) => {
  try {
    const row = await load(req, res);
    if (!row) return;
    const t = req.params.token;
    if (req.params.action === 'edit') {
      return send(res, page('לערוך ולשלוח', bubbles(row)
        + action(t, 'send', 'לשלוח ללקוח', 'ok', `<label for="text">התשובה:</label><textarea id="text" name="text" required>${esc(row.draft)}</textarea><br>`)));
    }
    if (req.params.action === 'mine') {
      return send(res, page('אני אענה בעצמי', bubbles(row)
        + '<p>הבוט לא יענה בשיחה הזאת 12 שעות, כמו כשאת עונה מהאפליקציה. הטיוטה לא תישלח.</p>'
        + action(t, 'mine', 'אני אענה')));
    }
    if (req.params.action === 'send') {
      return send(res, page('לשלוח את הטיוטה?', `${bubbles(row)}<label>התשובה:</label><div class="bubble">${esc(row.draft)}</div>`
        + action(t, 'send', 'לשלוח ללקוח') + `<p><a href="/client-draft/${encodeURIComponent(t)}/edit">לערוך קודם</a> · <a href="/client-draft/${encodeURIComponent(t)}/mine">אני אענה בעצמי</a></p>`));
    }
    return send(res, NOT_VALID());
  } catch (e) {
    console.error('[client-drafts] GET failed:', e.message);
    return send(res, OOPS());
  }
});

router.post('/client-draft/:token/send', form, async (req, res) => {
  try {
    const row = await load(req, res);
    if (!row) return;
    const text = typeof req.body?.text === 'string' ? req.body.text : null;
    if (text !== null && !text.trim()) return send(res, page('התשובה ריקה', '<p>לא נשלח כלום. חזרי לקישור וכתבי תשובה.</p>', 400));
    const result = await sendDraft(row, text);
    if (result === 'busy') return send(res, ALREADY(row));
    return send(res, page('נשלח ✓', result === 'edited'
      ? '<p>התשובה שלך נשלחה ללקוח. התיקון נשמר, והבוט ילמד ממנו.</p>'
      : '<p>הטיוטה נשלחה ללקוח.</p>'));
  } catch (e) {
    console.error('[client-drafts] send failed:', e.message);
    return send(res, OOPS());
  }
});

router.post('/client-draft/:token/mine', async (req, res) => {
  try {
    const row = await load(req, res);
    if (!row) return;
    const result = await standDraft(row);
    if (result === 'busy') return send(res, ALREADY(row));
    return send(res, page('הבוט שותק בשיחה הזאת', '<p>12 השעות הקרובות הבוט לא יענה ללקוח הזה. אפשר לענות לו מהאפליקציה.</p>'));
  } catch (e) {
    console.error('[client-drafts] mine failed:', e.message);
    return send(res, OOPS());
  }
});

export default router;
