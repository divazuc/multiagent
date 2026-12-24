// The sender (x2-outbox.js) and the submitted templates (x2-templates.js) must
// agree: one param per {{n}}, the same buttons in the same order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { X2_META_TEMPLATES, metaPayload, varCount } from '../lib/client-mode/x2-templates.js';
import { X2_MESSAGES } from '../lib/client-mode/x2-outbox.js';
import { X2_BUTTONS, X2_SITE_FIX, WELCOME_BUTTONS } from '../lib/client-mode/x2-texts.js';

// Several buttons share one reply id (x2:start), so check title → id, which is unique.
const idOf = Object.fromEntries(Object.values(X2_BUTTONS).map((b) => [b.title, b.id]));
const sample = {
  name: 'דנה', business: 'סטודיו', missing: ['לוגו', 'צבע'], link: 'https://x', pay_url: 'https://p', pay_token: 'tok',
  package_name: 'דף נחיתה', price: 199, date: 'יום ראשון 28.12', days_left: 5, due: 'יום רביעי 17.12', url: 'https://u', title: 'שינוי',
  state: 'queued', units: 1, left: 9, pay_url: 'https://pay', until: '2027-02-14T21:59:59.000Z', addon: 'סקיצה נוספת',
};
// A title that two buttons share: "יש לי תיקונים" under "האתר מוכן" is its own id (x2w:fix), not the sketch's.
const idOfIn = { x2_site_ready: { [X2_SITE_FIX.title]: X2_SITE_FIX.id }, x2_start_reminder: { [WELCOME_BUTTONS[0].title]: WELCOME_BUTTONS[0].id } };
const sent = [];
// x2_diva_answered has no template (the stage's buttons change): outside the window it waits for Diva.
for (const def of Object.values(X2_MESSAGES).filter((d) => d.template)) {
  sent.push(def.template(sample));
  if (def.template({ ...sample, variant: 2 }).name !== sent.at(-1).name) sent.push(def.template({ ...sample, variant: 2 }));
  if (def.template({ ...sample, extended: true }).name !== sent.at(-1).name) sent.push(def.template({ ...sample, extended: true }));
  if (def.template({ ...sample, confirm: true, summary: 'דף נחיתה · צבעים: ירוק' }).name !== sent.at(-1).name) sent.push(def.template({ ...sample, confirm: true, summary: 'דף נחיתה · צבעים: ירוק' }));
}
// The sketches' v2 template goes out once it is approved (listed in LIZI_X2_TEMPLATES).
sent.push(X2_MESSAGES.x2_sketches_ready.template(sample, { LIZI_X2_TEMPLATES: 'x2_sketches_ready_v2' }));
// The states of a change request (x2_request_received): one template each, 'short' with nothing left its own.
for (const st of [{ state: 'short', units: 3, left: 1 }, { state: 'short', units: 3, left: 2 }, { state: 'short', units: 2, left: 0 }, { state: 'review', units: 0, left: 5 }]) {
  sent.push(X2_MESSAGES.x2_request_received.template({ ...sample, ...st }));
}

// The add-on's shapes: one-time, yearly, the pack — and "paid" for the pack.
for (const extra of [{ yearly: true }, { pack: true }]) {
  sent.push(X2_MESSAGES.x2_addon_pay.template({ ...sample, ...extra }));
}
sent.push(X2_MESSAGES.x2_addon_paid.template({ ...sample, pack: true }));
// [חדש 12], sent by x2-followups.js (not a Booster event): its params and buttons as there.
sent.push({ name: 'x2_confirm_reminder', params: ['דנה', 'סטודיו'], buttons: [X2_BUTTONS.confirmStart, X2_BUTTONS.addMore].map((b) => ({ sub_type: 'quick_reply', value: b.id })) });
// [חדש 39], sent by x2-followups.js (Diva's wordings of 24.12): the opening's buttons, and the sketches' three.
sent.push({ name: 'x2_start_reminder', params: [], buttons: WELCOME_BUTTONS.map((b) => ({ sub_type: 'quick_reply', value: b.id })) });
sent.push({ name: 'x2_sketches_reminder', params: ['סטודיו', 'https://u/variation-1', 'https://u/variation-2'], buttons: [X2_BUTTONS.sketch1, X2_BUTTONS.sketch2, X2_BUTTONS.sketchExtra].map((b) => ({ sub_type: 'quick_reply', value: b.id })) });

test('every approved template is sent, and only approved ones', () => {
  assert.deepEqual([...new Set(sent.map((s) => s.name))].sort(), Object.keys(X2_META_TEMPLATES).sort());
});

for (const s of sent) {
  test(`${s.name}: params and buttons match the submitted template`, () => {
    const t = X2_META_TEMPLATES[s.name];
    assert.equal(s.params.length, varCount(t.body));
    s.params.forEach((v) => assert.doesNotMatch(String(v), /\n/));
    assert.deepEqual(
      s.buttons.map((b) => (b.sub_type === 'url' ? 'url' : b.value)),
      t.buttons.map((b) => (b.url ? 'url' : idOfIn[s.name]?.[b.qr] ?? idOf[b.qr] ?? `no button titled ${b.qr}`)),
    );
  });
}

test('Meta limits: names, button titles, footer, example per variable', () => {
  for (const [name, t] of Object.entries(X2_META_TEMPLATES)) {
    assert.match(name, /^[a-z0-9_]{1,512}$/);
    assert.ok(t.body.length <= 1024, name);
    assert.ok(t.buttons.length <= 10, name); // Meta: up to 10 buttons, at most 2 of them URL buttons
    assert.ok(t.buttons.filter((b) => b.url).length <= 2, name);
    t.buttons.forEach((b) => assert.ok((b.qr ?? b.url).length <= 20, `${name}: ${b.qr ?? b.url}`));
    if (t.footer) assert.ok(t.footer.length <= 60);
    assert.equal(t.example.length, varCount(t.body), name);
    assert.doesNotMatch(t.body, /^\{\{|\}\}$/, `${name}: a variable at the start or end`);
    // "שאנחנו עדיין באמצע התהליך" is Diva's own wording of x2_start_reminder (approved 24.12 09:28).
    if (name !== 'x2_start_reminder') assert.doesNotMatch(t.body, /אנחנו|חבילות אקספרס/);
    else assert.doesNotMatch(t.body, /חבילות אקספרס/);
    const p = metaPayload(name);
    assert.equal(p.language, 'he');
  }
});

test('x2_sketches_ready_v2: Diva\'s wording of 22.12, both sketch links, the three buttons', () => {
  const s = X2_MESSAGES.x2_sketches_ready.template({ ...sample, url: 'https://s-a7k2q9.divdev.co/' }, { LIZI_X2_TEMPLATES: 'x2_sketches_ready_v2' });
  assert.equal(s.name, 'x2_sketches_ready_v2');
  assert.deepEqual(s.params, ['סטודיו', 'https://s-a7k2q9.divdev.co/variation-1', 'https://s-a7k2q9.divdev.co/variation-2']);
  assert.deepEqual(s.buttons.map((b) => b.value), ['x2s:1', 'x2s:2', 'x2s:extra']);
  const t = X2_META_TEMPLATES.x2_sketches_ready_v2;
  assert.match(t.body, /^שתי הסקיצות של \{\{1\}\} מוכנות!\n\nסקיצה 1: \{\{2\}\}\nסקיצה 2: \{\{3\}\}\n\n/);
  assert.match(t.body, /עם עד 3 סבבי תיקונים\.\n\nבמידה ואף אחת מהן לא מדברת אליכם, אפשר להזמין סקיצה נוספת ב-99 ₪ \+ מע"מ, בתשלום חד-פעמי\.$/);
  assert.ok(!t.buttons.some((b) => /תיקונים/.test(b.qr)), 'no changes button before a choice');
  // Not approved yet: the approved x2_sketches_ready with the chooser link, as before.
  const old = X2_MESSAGES.x2_sketches_ready.template({ ...sample, url: 'https://s-a7k2q9.divdev.co' }, {});
  assert.equal(old.name, 'x2_sketches_ready');
  assert.equal(old.params[2], 'https://s-a7k2q9.divdev.co');
});

test('x2_sketch3_ready: three sketch links and the three choice buttons, no "סקיצה נוספת"', () => {
  const s = X2_MESSAGES.x2_sketch3_ready.template({ ...sample, url: 'https://s-a7k2q9.divdev.co/' });
  assert.equal(s.name, 'x2_sketch3_ready');
  assert.deepEqual(s.params, ['סטודיו', 'https://s-a7k2q9.divdev.co/variation-1', 'https://s-a7k2q9.divdev.co/variation-2', 'https://s-a7k2q9.divdev.co/variation-3']);
  assert.deepEqual(s.buttons.map((b) => b.value), ['x2s:1', 'x2s:2', 'x2s:3']);
  const t = X2_META_TEMPLATES.x2_sketch3_ready;
  assert.match(t.body, /^הסקיצה הנוספת של \{\{1\}\} מוכנה!\n\nסקיצה 1: \{\{2\}\}\nסקיצה 2: \{\{3\}\}\nסקיצה 3: \{\{4\}\}\n\n/);
  assert.ok(!t.buttons.some((b) => /נוספת|תיקונים/.test(b.qr)));
});
