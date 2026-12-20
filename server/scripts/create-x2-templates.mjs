// Submit the Meta templates of Lizi's express messages (lib/client-mode/x2-templates.js:
// the 12 of Diva's wording approved 02.12, version 3, and the 5 request updates of 16.12 —
// submit those by name, after Diva approved their wording).
//
//   node --env-file=.env.local scripts/create-x2-templates.mjs <waba_id> [template_name ...]
//   node scripts/create-x2-templates.mjs --dry      (prints the request bodies, sends nothing)
//
// Uses the PLATFORM WhatsApp token (WHATSAPP_ACCESS_TOKEN), like
// create-client-status-templates.mjs. Meta reviews asynchronously, so expect
// PENDING. An existing name is reported by Meta, not doubled. Once APPROVED, list
// the names in LIZI_X2_TEMPLATES on Railway (or 'all').
import { X2_META_TEMPLATES, metaPayload } from '../lib/client-mode/x2-templates.js';

const GRAPH_API = 'https://graph.facebook.com/v21.0';
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const [wabaId, ...only] = args.filter((a) => a !== '--dry');
const names = Object.keys(X2_META_TEMPLATES).filter((n) => !only.length || only.includes(n));
const unknown = only.filter((n) => !(n in X2_META_TEMPLATES));
if (unknown.length) {
  console.error(`unknown template: ${unknown.join(', ')}`);
  process.exit(1);
}
if (dry) {
  for (const n of names) console.log(JSON.stringify(metaPayload(n)));
  process.exit(0);
}
if (!wabaId) {
  console.error('usage: node scripts/create-x2-templates.mjs <waba_id> [template_name ...] | --dry');
  process.exit(1);
}
const token = process.env.WHATSAPP_ACCESS_TOKEN;
if (!token) {
  console.error('WHATSAPP_ACCESS_TOKEN is not set (run with --env-file=.env.local)');
  process.exit(1);
}

let failed = 0;
for (const name of names) {
  const res = await fetch(`${GRAPH_API}/${wabaId}/message_templates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(metaPayload(name)),
  });
  const body = await res.json();
  if (!res.ok) {
    failed++;
    console.error(`[x2-templates] ${name}: Graph error:`, JSON.stringify(body?.error ?? body));
    continue;
  }
  console.log(`[x2-templates] ${name}: id=${body.id} status=${body.status ?? 'UNKNOWN'} category=${body.category ?? '?'}`);
}
console.log('[x2-templates] when APPROVED, add the names to LIZI_X2_TEMPLATES on Railway.');
process.exit(failed ? 1 : 0);
