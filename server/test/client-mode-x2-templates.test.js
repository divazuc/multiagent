// The sender (x2-outbox.js) and the submitted templates (x2-templates.js) must
// agree: one param per {{n}}, the same buttons in the same order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { X2_META_TEMPLATES, X2_V2_OF, metaPayload, varCount } from '../lib/client-mode/x2-templates.js';
import { X2_MESSAGES, templateApproved } from '../lib/client-mode/x2-outbox.js';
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
// Every shape twice: the old names (nothing listed), and the _v2 of the rule of 23.12 once they are listed.
for (const env of [{}, { LIZI_X2_TEMPLATES: 'all' }]) {
  for (const def of Object.values(X2_MESSAGES).filter((d) => d.template)) {
    sent.push(def.template(sample, env));
    if (def.template({ ...sample, variant: 2 }, env).name !== sent.at(-1).name) sent.push(def.template({ ...sample, variant: 2 }, env));
    if (def.template({ ...sample, extended: true }, env).name !== sent.at(-1).name) sent.push(def.template({ ...sample, extended: true }, env));
    if (def.template({ ...sample, confirm: true, summary: 'דף נחיתה · צבעים: ירוק' }, env).name !== sent.at(-1).name) sent.push(def.template({ ...sample, confirm: true, summary: 'דף נחיתה · צבעים: ירוק' }, env));
  }
}
// The sketches' v2 template goes out once it is approved (listed in LIZI_X2_TEMPLATES).
sent.push(X2_MESSAGES.x2_sketches_ready.template(sample, { LIZI_X2_TEMPLATES: 'x2_sketches_ready_v2' }));
// The states of a change request (x2_request_received): one template each, 'short' with nothing left its own.
for (const env of [{}, { LIZI_X2_TEMPLATES: 'all' }]) {
  for (const st of [{ state: 'short', units: 3, left: 1 }, { state: 'short', units: 3, left: 2 }, { state: 'short', units: 2, left: 0 }, { state: 'review', units: 0, left: 5 }]) {
    sent.push(X2_MESSAGES.x2_request_received.template({ ...sample, ...st }, env));
  }
  // The add-on's shapes: one-time, yearly, the pack — and "paid" for the pack.
  for (const extra of [{ yearly: true }, { pack: true }]) {
    sent.push(X2_MESSAGES.x2_addon_pay.template({ ...sample, ...extra }, env));
  }
  sent.push(X2_MESSAGES.x2_addon_paid.template({ ...sample, pack: true }, env));
}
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
    assert.doesNotMatch(t.body, /^\s*\{\{|\}\}\s*$/, `${name}: a variable at the start or end`);
    // WhatsApp: no two variables side by side, and every button a different text.
    assert.doesNotMatch(t.body, /\}\}\s*\{\{/, `${name}: two variables side by side`);
    const titles = t.buttons.map((b) => b.qr ?? b.url);
    assert.equal(new Set(titles).size, titles.length, `${name}: two buttons with the same text`);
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

test('the _v2 of the rule of 23.12: the approved wording without the voice line and without "הכל בסדר"', () => {
  assert.equal(X2_V2_OF.size, 18);
  // 9 approved before the rule + x2_sketches_ready_v2 + the 18 = the list of 24.12 without the old names it replaces.
  for (const old of X2_V2_OF) {
    const t = X2_META_TEMPLATES[`${old}_v2`];
    const o = X2_META_TEMPLATES[old];
    assert.doesNotMatch(t.body, /הקלטה|הודעה קולית|להקליט/, old);
    assert.ok(!t.buttons.some((b) => b.qr === 'הכל בסדר'), old);
    assert.equal(t.category, o.category, old);
    assert.equal(t.footer, o.footer, old);
    assert.deepEqual(t.example, o.example, old);
    assert.equal(varCount(t.body), varCount(o.body), old);
    // Only the voice line went: every other line of the old wording is there, in order.
    const rest = o.body.split('\n').filter((l) => l !== 'אפשר גם לכתוב או להקליט הודעה קולית.').join('\n').replace(' אפשר לכתוב או להקליט הודעה קולית.', '');
    assert.equal(t.body, rest, old);
  }
  assert.equal(X2_META_TEMPLATES.x2_paid_confirm_v2.body.split('\n')[3], 'רוצים להוסיף משהו לפני שמתחילים את הסקיצות?');
  assert.deepEqual(X2_META_TEMPLATES.x2_request_queued_v2.buttons, [{ qr: 'תפריט ראשי' }]);
});

test('which name goes out: the _v2 when listed, else the old one when listed, else none (Diva gets the message)', () => {
  const paid = (env) => X2_MESSAGES.x2_paid.template(sample, env);
  assert.equal(paid({ LIZI_X2_TEMPLATES: 'x2_paid,x2_paid_v2' }).name, 'x2_paid_v2');
  assert.equal(paid({ LIZI_X2_TEMPLATES: 'x2_paid_v2' }).name, 'x2_paid_v2');
  assert.equal(paid({ LIZI_X2_TEMPLATES: 'x2_paid' }).name, 'x2_paid');
  const none = paid({});
  assert.equal(none.name, 'x2_paid');
  assert.equal(templateApproved(none.name, {}), false); // deliverX2Message holds it for Diva
  // The buttons follow the version that goes out: "הכל בסדר" only on the old one.
  const q = (env) => X2_MESSAGES.x2_request_started.template(sample, env).buttons.map((b) => b.value);
  assert.deepEqual(q({ LIZI_X2_TEMPLATES: 'x2_request_started' }), ['x2m:menu', 'x2m:ok']);
  assert.deepEqual(q({ LIZI_X2_TEMPLATES: 'x2_request_started_v2' }), ['x2m:menu']);
  // Each variant to its own _v2.
  assert.equal(X2_MESSAGES.x2_materials_daily.template({ ...sample, variant: 2 }, { LIZI_X2_TEMPLATES: 'all' }).name, 'x2_materials_reminder_2_v2');
  assert.equal(X2_MESSAGES.x2_addon_pay.template({ ...sample, yearly: true }, { LIZI_X2_TEMPLATES: 'x2_addon_pay_yearly_v2' }).name, 'x2_addon_pay_yearly_v2');
  // No _v2 of its own: the same name, also when everything is listed.
  assert.equal(X2_MESSAGES.x2_site_ready.template(sample, { LIZI_X2_TEMPLATES: 'all' }).name, 'x2_site_ready');
});
