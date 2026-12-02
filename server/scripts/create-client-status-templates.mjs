// Submit the 4 Meta UTILITY templates of client-mode status updates
// (lib/client-mode/updates.js, spec 2026-11-05 §6.6): request_in_work,
// request_done, request_reminder, request_delay — Diva's approved wording (06.11), verbatim
// from TEMPLATES; the last two with the two quick replies of CLOSE_BUTTONS.
//
//   node --env-file=.env.local scripts/create-client-status-templates.mjs <waba_id> [template_name ...]
//
// With names, only those are submitted (e.g. `... <waba_id> request_delay`, so the
// three already PENDING/APPROVED are not re-submitted). Uses the PLATFORM WhatsApp token (WHATSAPP_ACCESS_TOKEN, as
// create-trial-reminder-template.mjs). Meta reviews them asynchronously, so
// expect PENDING. Once all three are APPROVED, set CLIENT_STATUS_TEMPLATES=on
// on Railway — until then an update outside the 24h window goes to Diva in
// Telegram instead. Rerunning is safe: an existing name is reported, not doubled.
import { TEMPLATES, CLOSE_BUTTONS } from '../lib/client-mode/updates.js';

const GRAPH_API = 'https://graph.facebook.com/v21.0';
const EXAMPLE = [['החלפת תמונה בדף הבית', 'https://portal.divdev.co/t/abc123']];
const WITH_BUTTONS = new Set(['request_done', 'request_reminder']);
const EXAMPLES = { request_delay: [['החלפת תמונה בדף הבית', 'יום א׳ 10.11 ב-12:00']] };

const wabaId = process.argv[2];
if (!wabaId) {
  console.error('usage: node scripts/create-client-status-templates.mjs <waba_id> [template_name ...]');
  process.exit(1);
}
const only = process.argv.slice(3);
const unknown = only.filter((n) => !(n in TEMPLATES));
if (unknown.length) {
  console.error(`unknown template: ${unknown.join(', ')} (known: ${Object.keys(TEMPLATES).join(', ')})`);
  process.exit(1);
}
const token = process.env.WHATSAPP_ACCESS_TOKEN;
if (!token) {
  console.error('WHATSAPP_ACCESS_TOKEN is not set (run with --env-file=.env.local)');
  process.exit(1);
}

let failed = 0;
for (const [name, text] of Object.entries(TEMPLATES)) {
  if (only.length && !only.includes(name)) continue;
  const components = [{ type: 'BODY', text, example: { body_text: EXAMPLES[name] ?? EXAMPLE } }];
  if (WITH_BUTTONS.has(name)) {
    components.push({ type: 'BUTTONS', buttons: CLOSE_BUTTONS.map((b) => ({ type: 'QUICK_REPLY', text: b.title })) });
  }
  const res = await fetch(`${GRAPH_API}/${wabaId}/message_templates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, language: 'he', category: 'UTILITY', components }),
  });
  const body = await res.json();
  if (!res.ok) {
    failed++;
    console.error(`[client-status-templates] ${name}: Graph error:`, JSON.stringify(body?.error ?? body));
    continue;
  }
  console.log(`[client-status-templates] ${name}: id=${body.id} status=${body.status ?? 'UNKNOWN'}`);
}
console.log('[client-status-templates] when all of them are APPROVED, set CLIENT_STATUS_TEMPLATES=on on Railway.');
process.exit(failed ? 1 : 0);
