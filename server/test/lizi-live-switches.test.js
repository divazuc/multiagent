// The live switches (sandbox/live-switches.js) and what a paying express client gets on them (task b7c3e912).
// Diva's live check of 25.12 07:35 failed: live has client_mode_enabled = false and client_shadow = true, and every
// message and button of a paying client got only the site's status. The environments had started from client mode on
// and no shadow, so they passed on a state that does not exist live. Here: (1) no environment drifts from the live
// switches; (2) Diva's exact case; (3) 10 paid statuses × 21 messages and buttons on the live switches; (4) a regular
// contact of Diva's who is not an express client is not changed; (5) a voice note with no transcription (as live).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const guard = await import('../sandbox/guard.js');
guard.install(); // before any of the bot's modules is imported
const live = await import('../sandbox/live-switches.js');
const { createWorld } = await import('../sandbox/world.js');
const { ON } = await import('../sandbox/x2-catalog.js');
const texts = await import('../lib/client-mode/x2-texts.js');

const src = (p) => readFileSync(path.join(SERVER, p), 'utf8');

// ── 1. no environment drifts from the live switches ─────────────────────────
test('live switches: the file holds live as Diva wrote it (25.12) — client mode off, shadow on, a template list', () => {
  assert.deepEqual(live.LIVE_DB, { client_mode_enabled: false, client_shadow: true });
  for (const k of ['LIZI_X2', 'LIZI_X2_MENUS', 'LIZI_X2_CANCEL', 'LIZI_X2_REQUESTS', 'LIZI_X2_ADDONS', 'LIZI_X2_FAQ', 'LIZI_X2_REMINDERS', 'LIZI_BOOSTER_NOTIFY']) {
    assert.equal(live.LIVE_ENV[k], 'on', k);
  }
  assert.notEqual(live.LIVE_ENV.LIZI_X2_TEMPLATES, 'all');
  assert.ok(live.LIVE_ENV.LIZI_X2_TEMPLATES.split(',').every((n) => /^x2_[a-z0-9_]+$/.test(n)));
  assert.deepEqual(live.LIVE_UNSET.sort(), ['CF_ACCOUNT_ID', 'CF_AI_TOKEN', 'CLIENT_STATUS_TEMPLATES', 'PORTAL_URL']);
  assert.deepEqual(live.LIVE_BOOSTER, { express2_lizi_send: true, x2_change_ready_send: true, x2_lizi_events_send: true });
  assert.deepEqual(live.LIVE_ADDONS.map((a) => `${a.key}:${a.price_ils}`), ['extra_sketch:99', 'updates_5:49', 'domain:100']);
});

test('live switches: the world, the cases, the full server and the real stack all start from them', async () => {
  const w = await createWorld({});
  assert.deepEqual(
    { client_mode_enabled: w.db.tables.business_profiles[0].client_mode_enabled, client_shadow: w.db.tables.business_profiles[0].client_shadow },
    live.LIVE_DB, 'sandbox/world.js: business_profiles by default');
  for (const [k, v] of Object.entries(live.LIVE_ENV)) assert.equal(process.env[k], v, `sandbox/world.js: ${k}`);
  for (const k of ['CF_ACCOUNT_ID', 'CF_AI_TOKEN', 'CLIENT_STATUS_TEMPLATES']) assert.equal(process.env[k], undefined, `sandbox/world.js: ${k} set`);
  assert.deepEqual(ON, live.LIVE_ENV, 'sandbox/x2-catalog.js: the cases\' ON');
  for (const f of ['sandbox/fullserver/run.mjs', 'sandbox/real/lizi.mjs']) {
    const s = src(f);
    assert.match(s, /from '\.\.\/live-switches\.js'/, `${f}: does not start from the live switches`);
    assert.match(s, /\.\.\.LIVE_ENV/, `${f}: env not from LIVE_ENV`);
    assert.doesNotMatch(s, /LIZI_X2_TEMPLATES: 'all'/, `${f}: 'all' templates`);
    assert.doesNotMatch(s, /client_mode_enabled, client_shadow\) values \('\$\{BIZ\}', true/, `${f}: client mode on by hand`);
    assert.doesNotMatch(s, /LIZI_X2_(?:MENUS|CANCEL|REQUESTS|ADDONS|REMINDERS): '/, `${f}: a switch by hand`);
  }
});

// ── helpers ─────────────────────────────────────────────────────────────────
// The world's clock starts at the real now (the client agent's quiet window runs on real timers); Diva's case had the
// due time 2026-12-24T18:27:46Z and her check at 07:35 the next morning: the due time ~11 hours past.
const T_LIVE = Date.now();
const DUE_PAST = new Date(T_LIVE - 11 * 3600 * 1000).toISOString();
const QUESTIONNAIRE = /הנה הקישור לשאלון|divazuc\.com\/express|מוכן לתשלום|עצרנו לפני|היי, נעים מאוד/;
const DAY_HOUR = /יום (?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת) \d|בשעה \d/;
const texts_ = (w, from) => w.sent.slice(from).map((m) => m.text ?? '');
const STATUS_TEXT = /נמצא עכשיו בשלב \d מתוך 6/;

// ── 2. Diva's exact case (25.12 07:35) — fails on c59e973 ───────────────────
test('Diva\'s case on the live switches: x2_sketch_review, the portal does not know the phone, "היי" then "שליחת חומרים"', async () => {
  const w = await createWorld({ stage: 'paid_by_hand', xState: { status: 'x2_sketch_review', due_at: DUE_PAST }, start: T_LIVE, env: ON });
  assert.equal(await w.say('היי'), true);
  const hi = texts_(w, 0);
  assert.ok(hi.length >= 1, 'silence after "היי"');
  for (const t of hi) { assert.doesNotMatch(t, QUESTIONNAIRE); assert.doesNotMatch(t, DAY_HOUR); }
  const before = w.sent.length;
  assert.equal(await w.say(w.msg.tap('x2m:materials', 'שליחת חומרים')), true);
  const out = texts_(w, before);
  assert.equal(out.at(-1), texts.X2_MATERIALS_SKETCHING, `got: ${out.join(' | ')}`);
  assert.ok(!out.some((t) => STATUS_TEXT.test(t)), 'the site status again for "שליחת חומרים"');
  assert.equal(w.db.tables.client_drafts?.length ?? 0, 0, 'a shadow-week draft for an express client');
});

test('stage 3 on the live switches: no day or hour; past the due time Diva\'s second line, and one line to Diva', async () => {
  texts._clearLateForTest(); // the same phone and due time as Diva's case above
  const w = await createWorld({ stage: 'sketching', xState: { status: 'x2_sketching', stage: 3, due_at: DUE_PAST }, start: T_LIVE, env: ON });
  await w.say(w.msg.row('x2m:status', 'מצב ההזמנה'));
  const t = w.sent.at(-1).text;
  assert.match(t, /• \*הסקיצות בהכנה\*\n/);
  assert.ok(t.includes(texts.X2_SKETCHING_LATE), t);
  assert.doesNotMatch(t, DAY_HOUR);
  await w.say(w.msg.row('x2m:status', 'מצב ההזמנה'));
  assert.equal(w.notes.filter((n) => /המועד של הסקיצות/.test(n.text)).length, 1, 'one line to Diva, once');
  const w2 = await createWorld({ stage: 'sketching', xState: { status: 'x2_sketching', stage: 3, due_at: new Date(T_LIVE + 36 * 3600 * 1000).toISOString() }, start: T_LIVE, env: ON });
  await w2.say(w2.msg.row('x2m:status', 'מצב ההזמנה'));
  assert.ok(w2.sent.at(-1).text.includes(texts.X2_SKETCHING_NOW));
  assert.equal(w2.notes.filter((n) => /המועד של הסקיצות/.test(n.text)).length, 0);
});

// ── 3. 10 paid statuses × 21 messages and buttons, on the live switches ─────
const PAID = ['x2_paid', 'x2_sketching', 'x2_sketch_review', 'x2_sketches_sent', 'x2_revisions', 'x2_building', 'x2_live',
  'x2_payment_failed', 'x2_down', 'x2_cancelled'];
const PERSON = ['נציג', 'אני רוצה לדבר עם נציג', 'תעבירו אותי לנציג', 'אפשר לדבר עם מישהו?', 'בן אדם בבקשה'];
const MESSAGES = [
  ...PERSON.map((t) => ({ name: t, make: (w) => w.msg.text(t), person: true })),
  { name: 'היי', make: (w) => w.msg.text('היי') },
  { name: 'תפריט', make: (w) => w.msg.text('תפריט'), notStatus: true },
  { name: 'מה המצב?', make: (w) => w.msg.text('מה המצב?') },
  { name: 'שאלון', make: (w) => w.msg.text('שאלון') },
  { name: 'לשלם', make: (w) => w.msg.text('לשלם') },
  { name: 'השלמתי את התשלום', make: (w) => w.msg.text('השלמתי את התשלום') },
  { name: 'כמה עולה להוסיף דומיין?', make: (w) => w.msg.text('כמה עולה להוסיף דומיין?'), notStatus: true },
  { name: 'אפשר לשנות את הצבע של הכפתור?', make: (w) => w.msg.text('אפשר לשנות את הצבע של הכפתור?'), notStatus: true },
  { name: 'תמונה', make: (w) => w.msg.image(), notStatus: true },
  { name: 'הקלטה', make: (w) => w.msg.voice(), notStatus: true },
  { name: 'שליחת חומרים', make: (w) => w.msg.tap('x2m:materials', 'שליחת חומרים'), notStatus: true },
  { name: 'בקשת עדכון', make: (w) => w.msg.tap('x2m:request', 'בקשת עדכון'), notStatus: true },
  { name: 'מצב ההזמנה', make: (w) => w.msg.row('x2m:status', 'מצב ההזמנה') },
  { name: 'חיוב וביטול', make: (w) => w.msg.row('x2m:billing', 'חיוב וביטול'), notStatus: true },
  { name: 'יש לי שאלה', make: (w) => w.msg.row('x2m:question', 'יש לי שאלה'), notStatus: true },
  { name: 'הכל בסדר', make: (w) => w.msg.tap('x2m:ok', 'הכל בסדר'), notStatus: true },
];

test('210 states on the live switches: every paid status × 21 messages — answered, never the lead\'s flow, never a shadow draft', async () => {
  assert.equal(PAID.length * MESSAGES.length, 210);
  const wrong = [];
  for (const status of PAID) {
    for (const m of MESSAGES) {
      // The portal does not know the phone (as Diva's case); its express state is Booster's.
      const w = await createWorld({ lead: { status, business: 'עסק בדיקה' }, contact: null, xState: { status, business_name: 'עסק בדיקה' }, start: T_LIVE, env: ON });
      const claimed = await w.say(m.make(w));
      const out = texts_(w, 0);
      const diva = w.notes.length;
      const why = [];
      if (!claimed) why.push('not claimed');
      if (!out.length && !diva) why.push('silence');
      if (out.some((t) => QUESTIONNAIRE.test(t))) why.push('the lead\'s flow');
      if (out.some((t) => DAY_HOUR.test(t))) why.push('a day or an hour');
      if (w.db.tables.client_drafts?.length) why.push('a shadow draft');
      if (m.person && !out.includes(texts.X2_HANDOFF_DIVA)) why.push(`not the handoff: ${out.join(' | ').slice(0, 120)}`);
      if (m.person && !diva) why.push('no line to Diva');
      if (m.notStatus && out.length && out.every((t) => STATUS_TEXT.test(t))) why.push('only the site status');
      if (why.length) wrong.push(`${status} · ${m.name}: ${why.join(', ')}`);
    }
  }
  assert.deepEqual(wrong, [], `${wrong.length}/210 wrong:\n${wrong.join('\n')}`);
});

// ── 4. a regular contact of Diva's, not an express client: nothing changed ──
test('a regular contact (not express) on the live switches: client mode stays off — no client turn, nothing kept as a client message', async () => {
  const w = await createWorld({
    lead: null, xState: null, start: T_LIVE, env: ON,
    contact: { name: 'רונית', clients: [{ client_ref: 'c-regular', client_name: 'לקוח רגיל', contact_name: 'רונית' }] },
  });
  await w.say('היי, מה שלומך? רציתי לשאול משהו על האתר');
  assert.equal(w.db.tables.client_messages?.length ?? 0, 0, 'a regular contact reached client mode');
  assert.equal(w.db.tables.client_drafts?.length ?? 0, 0);
  for (const t of texts_(w, 0)) assert.doesNotMatch(t, STATUS_TEXT);
});

// ── 5. a voice note from a paying client, no transcription (live has no CF_*) ──
test('a voice note from a paying client with no transcription: an approved answer and a line to Diva, never silence', async () => {
  for (const status of ['x2_sketch_review', 'x2_live']) {
    const w = await createWorld({ lead: { status }, contact: null, xState: { status }, start: T_LIVE, env: ON });
    assert.equal(process.env.CF_AI_TOKEN, undefined);
    await w.say(w.msg.voice());
    const out = texts_(w, 0);
    assert.ok(out.length >= 1, `${status}: silence`);
    assert.ok(w.notes.length >= 1, `${status}: no line to Diva`);
    assert.ok(!out.some((t) => /\[תשובת מודל מדומה\]/.test(t)), `${status}: a free model answer to an untranscribed voice note: ${out.join(' | ')}`);
  }
});

// ── 6. "נציג" as the very first message (Duet 25.12 11:25, task d5e9a1b4) — fails on 231d06b ──
// No x2_sessions row yet: a known lead in the questionnaire or after it got the welcome from the start, and a new contact
// got the welcome with not a word about the wish (only Diva got a line). The approved flowchart: '"נציג" מזוהה תמיד'.
// Now the same way as section 2: X2_TALK_DIVA with its button, talk_diva_at, one line to Diva; "לחזור לתהליך" after
// it → a known lead where it stopped, a new contact the welcome (it never got one).
const FIRST = [
  { name: 'x2_filling', lead: { status: 'x2_filling', requiredMissing: ['logo'], price: null, business: 'עסק בדיקה' }, back: /^עצרנו בשאלון של/ },
  { name: 'x2_materials_done', lead: { status: 'x2_materials_done', requiredMissing: [], price: 1490, business: 'עסק בדיקה' }, back: /^השאלון מלא, ונשאר רק התשלום/ },
  { name: 'x2_checkout', lead: { status: 'x2_checkout', requiredMissing: [], price: 1490, business: 'עסק בדיקה' }, back: /^השאלון מלא, ונשאר רק התשלום/ },
  { name: 'איש קשר חדש', lead: null, back: /^היי, נעים מאוד/ },
];
test('"נציג" as the first message on the live switches: the handoff, one line to Diva; "לחזור לתהליך" → where the lead stopped', async () => {
  const wrong = [];
  for (const s of FIRST) {
    for (const say of ['נציג', 'אני רוצה לדבר עם נציג']) {
      const w = await createWorld({ lead: s.lead, contact: null, xState: null, start: T_LIVE, env: ON });
      const tag = `${s.name} · ${say}`;
      if (!(await w.say(w.msg.text(say)))) { wrong.push(`${tag}: not claimed`); continue; }
      const out = w.sent.slice(0);
      if (out.length !== 1 || !out[0].text?.startsWith(texts.X2_TALK_DIVA.slice(0, 60))) wrong.push(`${tag}: not the handoff: ${out.map((m) => m.text).join(' | ').slice(0, 160)}`);
      else if (JSON.stringify((out[0].buttons ?? []).map((b) => b.id)) !== '["x2d:back"]') wrong.push(`${tag}: buttons ${JSON.stringify(out[0].buttons)}`);
      if (out.some((m) => QUESTIONNAIRE.test(m.text ?? ''))) wrong.push(`${tag}: the welcome or the stage`);
      if (w.notes.length !== 1) wrong.push(`${tag}: ${w.notes.length} lines to Diva`);
      const row = (w.db.tables.x2_sessions ?? [])[0];
      if (!row?.talk_diva_at || !row?.welcome_sent_at) wrong.push(`${tag}: session ${JSON.stringify(row ?? null)}`);
      const before = w.sent.length;
      await w.say(w.msg.tap('x2d:back', 'לחזור לתהליך'));
      const back = w.sent.slice(before).map((m) => m.text ?? '');
      if (back.length !== 1 || !s.back.test(back[0])) wrong.push(`${tag}: back → ${back.join(' | ').slice(0, 160)}`);
      if (w.notes.length !== 1) wrong.push(`${tag}: a line to Diva on the way back`);
      if (!(w.db.tables.x2_sessions ?? [])[0] || (w.db.tables.x2_sessions)[0].talk_diva_at) wrong.push(`${tag}: still talking to Diva after the way back`);
    }
  }
  assert.deepEqual(wrong, [], wrong.join('\n'));
});
