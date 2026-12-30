// Task 4c08b70c (found in the real run of 15d8f57f, 27.12): on the live switches (client mode off) a paying express
// client past the confirm — the sketches in the works, the sketches at the client, the revisions, the site live — who
// wrote or recorded "אני רוצה לבטל את המנוי" got "העברתי לדיוה" and a line to Diva; only the menu's "לבטל את המנוי"
// asked the cancel question. Now the typed or recorded wish gets exactly what the menu's row gets (x2-confirm.js
// cancelAsMenu, x2-cancel.js wantsToCancel). The site's own cancels stay content; Diva in the chat → silence; already
// cancelled and a client the portal does not know → as before. Fails on 2522beb.

import test from 'node:test';
import assert from 'node:assert/strict';

const guard = await import('../sandbox/guard.js');
guard.install(); // before any of the bot's modules is imported
const { createWorld, FROM, BIZ } = await import('../sandbox/world.js');
const { ON } = await import('../sandbox/x2-catalog.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const C = await import('../lib/client-mode/x2-cancel.js');

const T = Date.now();
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
// After the confirm (x2_sketching), the sketches at the client, the revisions, the site live.
const STAGES = ['x2_sketching', 'x2_sketches_sent', 'x2_revisions', 'x2_live'];
// Inside the 30 days, after them, the refund used.
const WINDOWS = {
  inside: { paid_at: iso(T - 5 * DAY), refund_until: iso(T + 25 * DAY) },
  after: { paid_at: iso(T - 40 * DAY), refund_until: iso(T - 10 * DAY) },
  used: { paid_at: iso(T - 5 * DAY), refund_until: iso(T + 25 * DAY), refund_used: true },
};
const WISHES = ['אני רוצה לבטל את המנוי', 'התחרטתי, תבטלו לי ותחזירו לי את הכסף', 'ביטול המנוי בבקשה'];
const CONTENT = ['תבטלו את התמונה השנייה', 'בלי ביטול תורים באתר', 'להוסיף את מדיניות הביטולים שלנו'];

function world({ status, win = 'inside', who = 'contact', extra = {} }) {
  const x = { status, business_name: 'עסק בדיקה', ...WINDOWS[win], ...extra };
  // A portal contact, or a client the portal knows by phone only (its x_state).
  const contact = who === 'contact' ? { name: 'דיוה', clients: [{ client_ref: 'c-sandbox', client_name: 'עסק בדיקה', contact_name: 'דיוה' }] } : null;
  return createWorld({ lead: { status, business: 'עסק בדיקה', ...WINDOWS[win] }, xState: x, contact, start: T, env: ON });
}
const out = (w, from = 0) => w.sent.slice(from).map((m) => ({ text: m.text ?? '', ids: (m.buttons ?? []).map((b) => b.id) }));

test('after the confirm, client mode off: a typed or recorded wish to cancel gets the menu\'s "לבטל את המנוי" — never "העברתי לדיוה"', async () => {
  const wrong = [];
  for (const status of STAGES) {
    for (const win of Object.keys(WINDOWS)) {
      for (const who of ['contact', 'phone']) {
        // What the menu's row answers, in the same state.
        const m = await world({ status, win, who });
        await m.say(m.msg.row('x2m:bill:cancel', 'לבטל את המנוי'));
        const menu = out(m);
        const tag0 = `${status} · ${win} · ${who}`;
        if (menu.length !== 1) { wrong.push(`${tag0}: the menu's row got ${JSON.stringify(menu)}`); continue; }
        const want = win === 'inside' ? C.REFUND_TEXT : null;
        if (want && menu[0].text !== want) wrong.push(`${tag0}: the menu's row is not the refund question`);
        if (!want && JSON.stringify(menu[0].ids) !== '["x2x:yes","x2x:no"]') wrong.push(`${tag0}: the menu's row is not the cancel question`);
        for (const say of [...WISHES, 'voice']) {
          const w = await world({ status, win, who });
          if (say === 'voice') w.state.transcript = 'היי, אני רוצה לבטל את המנוי ולקבל את הכסף בחזרה';
          const tag = `${tag0} · ${say}`;
          assert.equal(await w.say(say === 'voice' ? w.msg.voice() : w.msg.text(say)), true, tag);
          const got = out(w);
          if (JSON.stringify(got) !== JSON.stringify(menu)) wrong.push(`${tag}: ${JSON.stringify(got).slice(0, 160)} ≠ the menu's ${JSON.stringify(menu).slice(0, 80)}`);
          if (got.some((g) => g.text === texts.X2_HANDOFF_DIVA || /^העברתי לדיוה/.test(g.text))) wrong.push(`${tag}: "העברתי לדיוה"`);
          if (w.notes.length) wrong.push(`${tag}: ${w.notes.length} lines to Diva`);
        }
      }
    }
  }
  assert.deepEqual(wrong, [], `${wrong.length} wrong:\n${wrong.join('\n')}`);
});

test('the cancel question\'s "כן, לבטל ולקבל החזר" after a typed cancel: the same as after the menu\'s row', async () => {
  for (const status of STAGES) {
    for (const who of ['contact', 'phone']) {
      const run = async (first) => {
        const w = await world({ status, who });
        await w.say(first(w));
        await w.say(w.msg.tap('x2x:yes', 'כן, לבטל ולקבל החזר'));
        return { sent: out(w), notes: w.notes.map((n) => n.text), portal: w.portal.filter((p) => !/lookup|xState/i.test(p.fn)).map((p) => p.fn) };
      };
      const menu = await run((w) => w.msg.row('x2m:bill:cancel', 'לבטל את המנוי'));
      const typed = await run((w) => w.msg.text('אני רוצה לבטל את המנוי'));
      assert.equal(typed.sent[0]?.text, C.REFUND_TEXT, `${status} · ${who}`);
      assert.deepEqual(typed, menu, `${status} · ${who}`);
    }
  }
});

test('the site\'s own cancels stay content: never the cancel question', async () => {
  for (const status of STAGES) {
    for (const say of CONTENT) {
      const w = await world({ status });
      await w.say(w.msg.text(say));
      assert.ok(!w.sent.some((m) => m.text === C.REFUND_TEXT || (m.buttons ?? []).some((b) => /^x2x:/.test(b.id))), `${status} · ${say}: the cancel question`);
    }
  }
});

test('an open update list: the site\'s own cancels are updates; a wish to cancel is not, and gets the cancel question', async () => {
  const w = await world({ status: 'x2_live', who: 'phone' }); // the list is a phone-only client's (x2-collect.js collects)
  await w.say(w.msg.tap('x2m:request', 'בקשת עדכון'));
  for (const say of CONTENT) {
    const before = w.sent.length;
    await w.say(w.msg.text(say));
    assert.ok(!w.sent.slice(before).some((m) => m.text === C.REFUND_TEXT), `${say}: the cancel question`);
    assert.ok(w.sent.slice(before).some((m) => /קיבלתי/.test(m.text ?? '')), `${say}: not kept as an update: ${w.sent.slice(before).map((m) => m.text).join(' | ')}`);
  }
  const before = w.sent.length;
  await w.say(w.msg.text('אני רוצה לבטל את המנוי'));
  assert.equal(w.sent.slice(before).at(-1)?.text, C.REFUND_TEXT);
});

test('Diva in the chat: Lizi is quiet', async () => {
  const w = await world({ status: 'x2_live' });
  w.db.tables.sessions = [{ session_id: FROM, business_id: BIZ, coexistence_standdown_until: iso(T + DAY) }];
  await w.say(w.msg.text('אני רוצה לבטל את המנוי'));
  assert.equal(w.sent.length, 0);
});

test('already cancelled: never the cancel question again (as today)', async () => {
  const w = await world({ status: 'x2_cancelled' });
  await w.say(w.msg.text('אני רוצה לבטל את המנוי'));
  assert.ok(!w.sent.some((m) => m.text === C.REFUND_TEXT || (m.buttons ?? []).some((b) => /^x2x:/.test(b.id))), JSON.stringify(out(w)));
});

test('the portal does not know the client (Booster\'s state only): nothing is promised, and Diva gets a line', async () => {
  const w = await createWorld({ lead: { status: 'x2_live', business: 'עסק בדיקה', ...WINDOWS.inside }, contact: null, xState: null, start: T, env: ON });
  await w.say(w.msg.text('אני רוצה לבטל את המנוי'));
  assert.ok(!w.sent.some((m) => m.text === C.REFUND_TEXT || /החזר/.test(m.text ?? '')), JSON.stringify(out(w)));
  assert.ok(w.notes.length >= 1, 'no line to Diva');
});
