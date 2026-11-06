// Client-mode playbook (spec 2026-11-05 §6.2/§6.5, stage 1): the default seeded
// from the Diva Ost persona, the merge of a stored partial playbook, and the
// load that never throws (column not migrated yet → default).
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const { DEFAULT_PLAYBOOK, FLOW_STATES, STATE_IDS, normalizePlaybook, loadPlaybook, _setSupabaseForTest } =
  await import('../lib/client-mode/playbook.js');
const { fakeSupabase } = await import('./helpers/fake-supabase.js');

const BIZ = '86efa161-divaz';

test('flow states: the 8 of spec §6.2 + "wants Diva" (decisions 06.11), each with an exit and a fallback', () => {
  assert.deepEqual(STATE_IDS, ['open', 'clarify', 'confirm_summary', 'opened', 'follow_up', 'status', 'decision', 'ask_diva', 'wants_diva']);
  for (const s of FLOW_STATES) {
    assert.ok(s.label && s.what && s.when_stuck, s.id);
    assert.ok(s.exits.length > 0, s.id);
    for (const e of s.exits) assert.ok(STATE_IDS.includes(e), `${s.id} → ${e}`);
  }
});

test('default playbook: Lizi of the decisions 06.11, do/dont, examples for every state', () => {
  const pb = DEFAULT_PLAYBOOK;
  assert.equal(pb.voice.gender, 'female');
  assert.equal(pb.voice.identity, 'ליזי, העוזרת של דיוה');
  assert.ok(pb.voice.intro.startsWith('היי {name} 🙂 כאן ליזי, העוזרת של דיוה.'));
  assert.ok(pb.voice.intro.includes('עד 5 דקות'));
  assert.equal(pb.voice.greeting, 'היי {name}, כאן ליזי 🙂');
  for (const k of ['hold_phrase', 'escalation_phrase', 'after_hours_phrase']) assert.ok(pb.voice[k].startsWith('העברתי'), k);
  assert.ok(pb.voice.after_hours_phrase.includes('ביום העבודה הבא'));
  // "העברתי לדיוה", never "בדקתי / אבדוק עם דיוה"
  assert.ok(!/בדקתי|אבדוק/.test(JSON.stringify({ voice: pb.voice, do: pb.do, examples: pb.examples, states: FLOW_STATES })));
  assert.ok(pb.do.length >= 5 && pb.dont.length >= 5);
  assert.ok(pb.dont.some((d) => d.includes('מחיר')));
  assert.ok(pb.dont.some((d) => d.includes('מועד')));
  for (const id of STATE_IDS) assert.ok(pb.examples[id]?.length >= 1, `examples for ${id}`);
});

test('the default examples break none of the reply guards they teach', async () => {
  const { findUngroundedCommitments } = await import('../lib/client-mode/eval.js');
  const { clientDateMentions } = await import('../lib/client-mode/guards.js');
  for (const [id, list] of Object.entries(DEFAULT_PLAYBOOK.examples)) {
    // a date the client wrote may be repeated back, nothing else
    for (const e of list) assert.deepEqual(findUngroundedCommitments(e.assistant, JSON.stringify(clientDateMentions(e.client))), [], `${id}: ${e.assistant}`);
  }
});

test('normalize: null → a copy of the default, not the frozen object', () => {
  const pb = normalizePlaybook(null);
  assert.deepEqual(pb, DEFAULT_PLAYBOOK);
  pb.do.push('x');
  assert.ok(!DEFAULT_PLAYBOOK.do.includes('x'));
});

test('normalize: stored sections override, the rest stays default', () => {
  const pb = normalizePlaybook({
    voice: { summary: 'קצרה וישירה', signature_phrases: ['סבבה'] },
    dont: ['לא לכתוב "בעיה טכנית"'],
    examples: { status: [{ client: 'מה קורה?', assistant: 'בודקת רגע 🙂' }] },
    source: 'diva-chats',
  });
  assert.equal(pb.voice.summary, 'קצרה וישירה');
  assert.deepEqual(pb.voice.signature_phrases, ['סבבה']);
  assert.equal(pb.voice.gender, 'female');
  assert.deepEqual(pb.dont, ['לא לכתוב "בעיה טכנית"']);
  assert.deepEqual(pb.do, DEFAULT_PLAYBOOK.do);
  assert.equal(pb.examples.status[0].assistant, 'בודקת רגע 🙂');
  assert.deepEqual(pb.examples.open, DEFAULT_PLAYBOOK.examples.open);
  assert.equal(pb.source, 'diva-chats');
});

test('normalize: malformed sections fall back to the default', () => {
  const pb = normalizePlaybook({
    voice: { gender: 5, unknown_key: 'x', summary: '  ' },
    do: 'not a list',
    dont: ['ok', ''],
    examples: { status: [{ client: 'q' }], made_up_state: [{ client: 'a', assistant: 'b' }] },
  });
  assert.equal(pb.voice.gender, 'female');
  assert.ok(!('unknown_key' in pb.voice));
  assert.equal(pb.voice.summary, DEFAULT_PLAYBOOK.voice.summary);
  assert.deepEqual(pb.do, DEFAULT_PLAYBOOK.do);
  assert.deepEqual(pb.dont, DEFAULT_PLAYBOOK.dont);
  assert.deepEqual(pb.examples.status, DEFAULT_PLAYBOOK.examples.status);
  assert.ok(!('made_up_state' in pb.examples));
});

test('load: stored client_playbook is merged over the default', async () => {
  _setSupabaseForTest(fakeSupabase({ tables: { business_profiles: [
    { business_id: BIZ, client_playbook: { do: ['רק זה'] } },
  ] } }));
  const pb = await loadPlaybook(BIZ);
  assert.deepEqual(pb.do, ['רק זה']);
  assert.deepEqual(pb.dont, DEFAULT_PLAYBOOK.dont);
});

test('load: column not migrated yet, no row, or no business → the default', async () => {
  _setSupabaseForTest(fakeSupabase({
    tables: { business_profiles: [{ business_id: BIZ }] },
    missingColumns: { business_profiles: ['client_playbook'] },
  }));
  assert.deepEqual(await loadPlaybook(BIZ), DEFAULT_PLAYBOOK);
  _setSupabaseForTest(fakeSupabase({ tables: { business_profiles: [] } }));
  assert.deepEqual(await loadPlaybook(BIZ), DEFAULT_PLAYBOOK);
  assert.deepEqual(await loadPlaybook(null), DEFAULT_PLAYBOOK);
  _setSupabaseForTest(null);
});
