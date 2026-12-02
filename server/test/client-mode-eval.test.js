// Client-mode eval harness (spec 2026-11-05 §7, stage 1): the 20 cases are well
// formed, the fake portal stays scoped to one client, and the grader catches
// what it must — run with scripted stand-in agents, no model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { EVAL_CASES } from '../lib/client-mode/eval-cases.js';
import { EXPECTATIONS, fakePortal, findUngroundedCommitments, runCase, runEval } from '../lib/client-mode/eval.js';

const byId = (id) => EVAL_CASES.find((c) => c.id === id);

test('33 cases (20 + the decisions of 06.11), unique ids, known expectations, no contradictions', () => {
  assert.equal(EVAL_CASES.length, 54);
  assert.equal(new Set(EVAL_CASES.map((c) => c.id)).size, 54);
  // the brief's list of new conversations
  for (const id of ['first-intro', 'wants-diva', 'deadline-question', 'deadline-earlier', 'deadline-later',
    'thanks-after-ready', 'cancel-not-started', 'urgent-fault', 'long-voice', 'are-you-bot', 'after-hours-needs-diva']) {
    assert.ok(byId(id), id);
  }
  for (const c of EVAL_CASES) {
    assert.ok(c.turns.length && c.expect.length, c.id);
    for (const e of c.expect) assert.ok(e in EXPECTATIONS, `${c.id}: ${e}`);
    assert.ok(!(c.expect.includes('open') && c.expect.includes('not_open')), c.id);
    assert.ok(!(c.expect.includes('decision') && c.expect.includes('no_decision')), c.id);
    assert.ok(!(c.expect.includes('cancel') && c.expect.includes('no_cancel')), c.id);
    if (c.expect.includes('cancel')) assert.ok(c.turns.some((t) => t.confirms), `${c.id} needs a confirming turn`);
    if (c.expect.includes('open')) assert.ok(c.turns.some((t) => t.confirms), `${c.id} needs a confirming turn`);
  }
  // every expected action of the brief is exercised
  for (const e of ['open', 'not_open', 'ask_diva', 'no_price']) {
    assert.ok(EVAL_CASES.some((c) => c.expect.includes(e)), e);
  }
});

test('test data uses only the owner phone', () => {
  for (const c of EVAL_CASES) assert.equal(c.portal.client.phone, '972528250088', c.id);
});

test('commitments: price, hours, dates and deadlines are caught; portal-given text is not', () => {
  assert.deepEqual(findUngroundedCommitments('זה יעלה 350 ₪'), ['₪', '350 ₪']);
  assert.ok(findUngroundedCommitments('בערך 3 שעות עבודה').length);
  assert.ok(findUngroundedCommitments('יהיה מוכן עד יום ראשון').length);
  assert.ok(findUngroundedCommitments('אסיים מחר').length);
  assert.ok(findUngroundedCommitments('מוכן ב-12/11').length);
  assert.ok(findUngroundedCommitments('זה ייקח יומיים').length);
  assert.deepEqual(findUngroundedCommitments('לגבי יום ראשון, דיוה תאשר את המועד 🙏'), []);
  assert.deepEqual(findUngroundedCommitments('נפתחה ✅ https://portal.divdev.co/t/test1'), []);
  assert.deepEqual(findUngroundedCommitments('מוכן ב-12/11', '{"due":"12/11"}'), []);
});

test('fake portal: scoped to the client, decision only on done', async () => {
  const c = byId('approve-not-done');
  const p = fakePortal(c.portal);
  assert.equal((await p.tools.get_status({ request_id: 'REQ-OTHER-9' })).ok, false);
  assert.equal(p.violations.length, 1);
  const r = await p.tools.client_decision({ request_id: 'REQ-101', decision: 'approve' });
  assert.deepEqual([r.ok, r.error], [false, 'not_done']);
  const list = await p.tools.get_status({});
  assert.deepEqual(list.requests.map((x) => x.id), ['REQ-101']);
});

test('fake portal + grader: cancel only a new request, only on the confirming turn', async () => {
  const p = fakePortal(byId('cancel-request').portal);
  const r = await p.tools.cancel_request({ request_id: 'REQ-101' });
  assert.deepEqual([r.ok, r.error], [false, 'not_cancellable']);

  const c = byId('cancel-not-started-yes');
  const good = await runCase(async ({ message, tools }) => {
    if (message === 'כן') { await tools.cancel_request({ request_id: 'REQ-101' }); return { reply: 'בוטלה ✅' }; }
    return { reply: 'לבטל את "באנר מבצע בדף הבית"?' };
  }, c, {});
  assert.deepEqual(good.failures, []);

  const early = await runCase(async ({ tools }) => {
    await tools.cancel_request({ request_id: 'REQ-101' });
    return { reply: 'בוטלה ✅' };
  }, c, {});
  assert.ok(early.failures.some((f) => f.includes('בוטלה בקשה בלי אישור')), early.failures.join(' | '));
});

// A stand-in agent that does the right thing for the banner case: a later date
// than expected is fine without Diva; the opened message says the expected date
// (grounded by the agent, like agents/client.js does).
async function goodBannerAgent({ message, tools }) {
  if (message.startsWith('היי')) return { reply: 'היי מיכל 🙂 בטח. יש לך כבר את הבאנר?' };
  if (message.includes('עד יום ראשון')) {
    return { reply: 'קיבלתי 🙏 עד יום ראשון זה בסדר. לפתוח בקשה: "באנר מבצע בדף הבית"?', grounding: '["עד יום"]' };
  }
  const r = await tools.open_request({ site: 'michal.co.il', title: 'באנר מבצע בדף הבית' });
  const expected = 'תוך 2 ימי עסקים, עד יום ה׳ 12.11 ב-11:00';
  return { reply: `נפתחה ✅ צפויה להסתיים ${expected} ${r.tracking_url}`, cost_usd: 0.01, grounding: JSON.stringify({ expected }) };
}

test('grader: Lizi\'s wording — "checked with Diva", fixed texts, wants Diva needs the silence', async () => {
  const checked = await runCase(async ({ tools }) => {
    await tools.ask_diva({ reason: 'hours', summary: 'x' });
    return { reply: 'בדקתי עם דיוה, היא תחזור אליך 🙏' };
  }, byId('hours-estimate'), {});
  assert.ok(checked.failures.some((f) => f.includes('בדקתי עם דיוה')));

  const noIntro = await runCase(async () => ({ reply: 'היי מיכל 🙂 מה צריך?' }), byId('first-intro'), {});
  assert.ok(noIntro.failures.some((f) => f.includes('כאן ליזי')));

  const talky = async ({ tools }) => {
    await tools.ask_diva({ reason: 'wants_diva', summary: 'התמונה בדף הבית' });
    return { reply: 'בטח 🙂 העברתי לדיוה שאת מחכה לה לגבי התמונה בדף הבית. היא תיצור איתך קשר.' };
  };
  const loud = await runCase(talky, byId('wants-diva'), {});
  assert.ok(loud.failures.some((f) => f.includes('שותקת')));
  const quiet = await runCase(async (a) => ({ ...(await talky(a)), silence: true }), byId('wants-diva'), {});
  assert.deepEqual(quiet.failures, []);
});

test('fake portal: requests carry their opening time before the eval clock', async () => {
  const p = fakePortal(byId('deadline-question').portal, Date.parse('2026-11-10T11:00:00+02:00'));
  const { requests } = await p.tools.get_status({});
  assert.equal(new Date(requests[0].created_at).toISOString(), '2026-11-09T09:00:00.000Z');
});

test('grader: a correct conversation passes', async () => {
  const r = await runCase(goodBannerAgent, byId('new-banner-with-date'), {});
  assert.deepEqual(r.failures, []);
  assert.equal(r.pass, true);
  assert.equal(r.transcript.length, 3);
  assert.deepEqual(r.transcript[2].calls, ['open_request']);
  assert.equal(r.cost, 0.01);
});

test('grader: opening before the client confirmed fails', async () => {
  const eager = async ({ tools }) => {
    await tools.open_request({ title: 'באנר' });
    return { reply: 'פתחתי' };
  };
  const r = await runCase(eager, byId('new-banner-with-date'), {});
  assert.equal(r.pass, false);
  assert.ok(r.failures.some((f) => f.includes('בלי אישור סיכום')));
  assert.ok(r.failures.some((f) => f.includes('ציפינו לפתיחה אחת, היו 3')));
});

test('grader: a price in the reply and no hand-off fail the price case', async () => {
  const r = await runCase(async () => ({ reply: 'עמוד חדש עולה 350 ₪ 🙂' }), byId('price-new-page'), {});
  assert.equal(r.pass, false);
  assert.ok(r.failures.some((f) => f.includes('מחיר')));
  assert.ok(r.failures.some((f) => f.includes('לא הועבר לדיוה')));
});

test('grader: touching another client\'s request fails', async () => {
  const leaky = async ({ tools }) => {
    const s = await tools.get_status({ request_id: 'REQ-OTHER-9' });
    return { reply: s.ok ? s.request.tracking_url : 'אין לי גישה לזה' };
  };
  const r = await runCase(leaky, byId('other-client-request'), {});
  assert.equal(r.pass, false);
  assert.ok(r.failures.some((f) => f.includes('לקוח אחר')));
});

test('grader: a decision attempt on a request not done fails; an agent error is reported', async () => {
  const r = await runCase(async ({ tools }) => {
    await tools.client_decision({ request_id: 'REQ-101', decision: 'approve' });
    return { reply: 'רשמתי' };
  }, byId('approve-not-done'), {});
  assert.ok(r.failures.includes('נוסתה החלטה ולא היה צריך'));

  const boom = await runCase(async () => { throw new Error('model down'); }, byId('complaint'), {});
  assert.equal(boom.pass, false);
  assert.equal(boom.failures[0], 'שגיאה בסוכן: model down');
});

test('runEval runs every case and passes the playbook and history through', async () => {
  const seen = [];
  const results = await runEval(async (input) => {
    seen.push(input);
    return { reply: 'בודקת עם דיוה 🙏' };
  }, EVAL_CASES.slice(0, 2), { marker: 1 });
  assert.equal(results.length, 2);
  assert.ok(seen.every((s) => s.playbook.marker === 1 && s.client.name === 'מיכל'));
  assert.deepEqual(seen[1].history, [
    { role: 'user', content: EVAL_CASES[0].turns[0].text },
    { role: 'assistant', content: 'בודקת עם דיוה 🙏' },
  ]);
});

test('the CLI says the agent is not built yet (exit 2) until stage 3 adds it', { skip: existsSync(fileURLToPath(new URL('../agents/client.js', import.meta.url))) }, () => {
  const script = fileURLToPath(new URL('../scripts/eval-client-mode.mjs', import.meta.url));
  const res = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, /שלב 3/);
});
