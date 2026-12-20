// E2 (LIZI_X2_ADDONS=on): Lizi answers an express client's add-on question
// from Diva's approved price list — matched by aliases and package, in the
// fixed shape, no price in code; anything else → "not sure" + a line to Diva;
// the client's yes → the approval to the portal (or straight to Diva when the
// portal does not take it) + Diva's addon-yes sentence. Scripted model, fake portal.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const { runClientAgent, _setMessagesCreateForTest, agentTools, buildSystemPrompt } = await import('../agents/client.js');
const { normalizePlaybook } = await import('../lib/client-mode/playbook.js');
const { expressPlaybook } = await import('../lib/client-mode/x2-book.js');
const { fakePortal } = await import('../lib/client-mode/eval.js');
const { makePortalTools } = await import('../lib/client-mode/portal-tools.js');
const A = await import('../lib/client-mode/x2-addons.js');
const { VOICE_LINE, X2_UNSURE } = await import('../lib/client-mode/x2-texts.js');

const client = { name: 'מיכל', phone: '972528250088', sites: ['michal.co.il'] };
const NOW = Date.parse('2026-11-10T11:00:00+02:00');
const book = (pkg = 'x2_landing', more = {}) => expressPlaybook(normalizePlaybook(null), { counting: false, addons: true, pkg, ...more });

const SKETCH = { key: 'extra_sketch', name: 'סקיצה נוספת', aliases: ['עוד סקיצה'], builds: ['סקיצה שלישית ומעלה'], price_ils: 99, recurring: 'none', later_use: null, counts_as_request: false, packages: ['x2_landing', 'x2_site'] };
const DOMAIN = { key: 'domain', name: 'כתובת לאתר (דומיין)', aliases: ['דומיין'], builds: ['רכישת הכתובת ורישום שלה'], price_ils: 100, recurring: 'yearly', later_use: 'מתחדש כל שנה', counts_as_request: false, packages: ['x2_landing', 'x2_site'] };
const BLOG = { key: 'blog', name: 'בלוג מאמרים', aliases: ['בלוג'], builds: ['עמוד בלוג באתר', 'תבנית קבועה למאמר'], price_ils: 390, recurring: 'none', later_use: null, counts_as_request: true, packages: ['x2_landing', 'x2_site'] };
const PAGE = { key: 'extra_page', name: 'עמוד נוסף באתר תדמית', aliases: ['עוד עמוד'], builds: ['עמוד שישי ומעלה'], price_ils: 149, recurring: 'none', later_use: null, counts_as_request: true, packages: ['x2_site'] };
const TO_SITE = { key: 'to_site', name: 'מעבר מדף נחיתה', aliases: ['עוד עמודים'], builds: [], price_ils: 0, recurring: 'monthly_change', later_use: null, counts_as_request: false, packages: ['x2_landing'] };

const usage = { input_tokens: 1000, output_tokens: 100 };
const toolUse = (name, input, id = `tu_${name}`) => ({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id, name, input }] });
const text = (t) => ({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: t }] });
function script(...responses) {
  const seen = [];
  _setMessagesCreateForTest(async (params) => { seen.push(structuredClone(params)); return responses.shift() ?? text('...'); });
  return seen;
}
const portalWith = (addons, extra = {}) => fakePortal({ client, addons, ...extra }, NOW);
const run = (portal, input, playbook = book()) => runClientAgent({ client, playbook, tools: portal.tools, history: [], now: NOW, ...input });
const calls = (portal, tool) => portal.calls.filter((c) => c.tool === tool);

// ── pure ─────────────────────────────────────────────────────────────────────

test('cleanAddons keeps only approved, well-formed rows; the price text is "X ₪ + מע"מ" (yearly: "לשנה")', () => {
  const rows = A.cleanAddons({ addons: [SKETCH, { ...BLOG, status: 'proposed' }, { ...PAGE, price_ils: '149' }, { key: 'X Y', name: 'a', price_ils: 1 }, DOMAIN] });
  assert.deepEqual(rows.map((r) => r.key), ['extra_sketch', 'domain']);
  assert.equal(rows[0].price_text, '99 ₪ + מע"מ');
  assert.equal(rows[1].price_text, '100 ₪ + מע"מ לשנה');
  assert.deepEqual(A.cleanAddons(null), []);
});

test('match: by name or alias (longest wins), with Hebrew prefixes; package; "move to a business site" always Diva', () => {
  const rows = A.cleanAddons([SKETCH, DOMAIN, BLOG, PAGE, TO_SITE]);
  assert.equal(A.matchAddon(rows, 'אפשר עוד סקיצה?', 'x2_landing').row.key, 'extra_sketch');
  assert.equal(A.matchAddon(rows, 'רוצים להוסיף את הבלוג', 'x2_landing').row.key, 'blog');
  assert.equal(A.matchAddon(rows, 'כמה עולה דומיין', null).row.key, 'domain'); // both packages: safe without knowing his
  assert.deepEqual(A.matchAddon(rows, 'עוד עמוד', 'x2_landing'), { why: 'package' });
  assert.deepEqual(A.matchAddon(rows, 'עוד עמוד', null), { why: 'package' }); // unknown package, a one-package row
  assert.equal(A.matchAddon(rows, 'עוד עמוד', 'x2_site').row.key, 'extra_page');
  assert.deepEqual(A.matchAddon(rows, 'רוצים לעבור לאתר תדמית', 'x2_landing'), { why: 'to_site' });
  assert.deepEqual(A.matchAddon(rows, 'צריך עוד עמודים', 'x2_landing'), { why: 'to_site' }); // a monthly_change row
  assert.deepEqual(A.matchAddon(rows, 'חנות אונליין', 'x2_landing'), { why: 'none' });
});

test('the 5-update pack quote: 60 days from the payment, one pack per payment (Booster 208b5dc7)', () => {
  const pack = { key: 'updates_5', name: 'חבילת 5 עדכונים', price_ils: 49, recurring: 'none', status: 'approved' };
  const withDays = A.quoteText(A.cleanAddons([{ ...pack, builds: ['5 בקשות עדכון נוספות', 'לניצול תוך 60 יום מרגע התשלום'] }])[0]);
  assert.equal(withDays, [
    'כן, אפשר להוסיף חבילת 5 עדכונים.', 'מה כלול:', '• 5 בקשות עדכון נוספות', '• לניצול תוך 60 יום מרגע התשלום',
    'המחיר: 49 ₪ + מע"מ, תשלום חד-פעמי.', 'כל תשלום מוסיף חבילה אחת.', 'להזמין?',
  ].join('\n'));
  const bare = A.quoteText(A.cleanAddons([{ ...pack, builds: ['5 בקשות נוספות'] }])[0]);
  assert.ok(bare.includes('העדכונים לניצול תוך 60 יום מרגע התשלום, וכל תשלום מוסיף חבילה אחת.'));
  assert.deepEqual(A.parseQuote(bare), { name: 'חבילת 5 עדכונים', price_ils: 49 });
});

test('quote: yes · what is included as bullets · the price · later use · "להזמין?" (a choice: no voice line); parse reads it back', () => {
  const [blog, domain] = A.cleanAddons([BLOG, DOMAIN]);
  const q = A.quoteText(blog);
  assert.equal(q, [
    'כן, אפשר להוסיף בלוג מאמרים.', 'מה כלול:', '• עמוד בלוג באתר', '• תבנית קבועה למאמר',
    'המחיר: 390 ₪ + מע"מ, תשלום חד-פעמי.', 'אחר כך, כל שינוי בזה נספר כבקשה מתוך הבקשות של החודש.', 'להזמין?',
  ].join('\n'));
  assert.ok(A.quoteText(domain).includes('המחיר: 100 ₪ + מע"מ לשנה.\nמתחדש כל שנה.'));
  assert.deepEqual(A.parseQuote(q), { name: 'בלוג מאמרים', price_ils: 390 });
  assert.equal(A.parseQuote('כן, אפשר להוסיף משהו.\nבלי מחיר'), null);
  assert.ok(!/אנחנו|חבילות אקספרס/.test(q));
  assert.ok(A.QUOTE_BUTTONS.every((b) => b.title.length <= 20));
});

test('the yes: a plain yes or the button; "לא עכשיו" / "רגע" are not', () => {
  assert.deepEqual(['כן, להזמין', 'כן', 'יאללה', 'לא עכשיו', 'רגע, כמה זה לשנה?', 'מה כלול?'].map(A.ordersAddon), [true, true, true, false, false, false]);
});

test('the line to Diva: client, add-on, sum and a ready message with the link placeholder', () => {
  const [sketch] = A.cleanAddons([SKETCH]);
  const l = A.orderLine('מיכל כהן', sketch, 99);
  assert.ok(l.startsWith('🧩 לקוח אישר תוספת: מיכל כהן · סקיצה נוספת · 99 ₪ + מע"מ'));
  assert.ok(l.includes('שלום מיכל, הנה הקישור לתשלום על סקיצה נוספת:\n‹קישור התשלום›\nהסכום: 99 ₪ + מע"מ, תשלום חד-פעמי.'));
});

// ── the book and the tool list ──────────────────────────────────────────────

test('switch: quote_addon only with addons on; the book marks addon / addon-yes as sent by code', () => {
  assert.equal(A.addonsOn({}), false);
  assert.equal(A.addonsOn({ LIZI_X2_ADDONS: 'on' }), true);
  const on = book();
  assert.ok(agentTools(on).some((t) => t.name === 'quote_addon'));
  assert.ok(!agentTools(book('x2_landing', { addons: false })).some((t) => t.name === 'quote_addon'));
  assert.ok(on.scripts.includes('### addon (נשלח מהמערכת, לידיעה)'));
  assert.ok(buildSystemPrompt(on).includes('quote_addon מיד'));
  assert.ok(!buildSystemPrompt(book('x2_landing', { addons: false })).includes('quote_addon'));
  assert.equal(book('weird').pkg, null);
});

// ── the agent ────────────────────────────────────────────────────────────────

test('an approved add-on → the fixed quote from the portal row, with buttons; no model text, nothing to Diva', async () => {
  const portal = portalWith([SKETCH, DOMAIN]);
  const seen = script(toolUse('quote_addon', { words: 'עוד סקיצה' }));
  const res = await run(portal, { message: 'אפשר עוד סקיצה?' });
  assert.equal(seen.length, 1);
  assert.ok(res.reply.startsWith('כן, אפשר להוסיף סקיצה נוספת.'));
  assert.ok(res.reply.includes('99 ₪ + מע"מ'));
  assert.deepEqual(res.buttons.map((b) => b.title), ['כן, להזמין', 'לא עכשיו']);
  assert.equal(calls(portal, 'ask_diva').length, 0);
  assert.equal(calls(portal, 'order_addon').length, 0);
  assert.ok(res.grounding.includes('99 ₪'));
});

test('the model\'s words miss, the client\'s message matches → quoted', async () => {
  const portal = portalWith([DOMAIN]);
  script(toolUse('quote_addon', { words: 'כתובת חדשה' }));
  const res = await run(portal, { message: 'רוצים לקנות דומיין' });
  assert.ok(res.reply.includes('100 ₪ + מע"מ לשנה'));
});

for (const [name, addons, message, pkg, reason] of [
  ['a proposed row (not pushed / dropped)', [SKETCH, { ...BLOG, status: 'proposed' }], 'כמה עולה בלוג?', 'x2_landing', 'price'],
  ['no row at all', [SKETCH], 'אפשר חנות באתר?', 'x2_landing', 'price'],
  ['a row for another package', [PAGE], 'עוד עמוד', 'x2_landing', 'price'],
  ['move to a business site', [TO_SITE], 'לעבור לאתר תדמית', 'x2_landing', 'scope'],
]) {
  test(`${name} → the "not sure" sentence with its buttons + a line to Diva, no price`, async () => {
    const portal = portalWith(addons);
    script(toolUse('quote_addon', { words: message }));
    const res = await run(portal, { message }, book(pkg));
    assert.ok(res.reply.startsWith(X2_UNSURE));
    assert.ok(!/₪/.test(res.reply));
    assert.deepEqual(res.buttons.map((b) => b.id), ['x2u:add', 'x2u:wait']);
    const asked = calls(portal, 'ask_diva');
    assert.equal(asked.length, 1);
    assert.equal(asked[0].args.reason, reason);
    assert.ok(asked[0].args.summary.includes('מיכל'));
  });
}

test('the list cannot be read → Diva, never a guessed price', async () => {
  const portal = portalWith([]);
  portal.tools.get_addons = async () => ({ ok: false, error: 'http_404' });
  script(toolUse('quote_addon', { words: 'בלוג' }));
  const res = await run(portal, { message: 'בלוג?' });
  assert.ok(res.reply.startsWith(X2_UNSURE));
  assert.ok(calls(portal, 'ask_diva')[0].args.summary.includes('המחירון לא נקרא'));
});

const quoted = (row) => [{ role: 'user', content: 'עוד סקיצה?' }, { role: 'assistant', content: A.quoteText(A.cleanAddons([row])[0]) }];

test('the yes on the quote → one order to the portal with the approved row\'s sum, Diva\'s addon-yes sentence, no model call', async () => {
  const portal = portalWith([SKETCH]);
  const seen = script();
  const res = await run(portal, { message: 'כן, להזמין', history: quoted(SKETCH) });
  assert.equal(seen.length, 0);
  assert.deepEqual(calls(portal, 'order_addon').map((c) => c.args), [{ addon_key: 'extra_sketch', price_ils: 99 }]);
  assert.ok(res.reply.startsWith('הבקשה נשלחה לדיוה לאישור.'));
  assert.ok(res.reply.includes('קישור לתשלום'));
  assert.deepEqual(res.buttons.map((b) => b.id), ['x2u:add', 'x2u:wait']);
  assert.equal(calls(portal, 'ask_diva').length, 0); // Booster tells Diva when it pulls the order
});

test('the portal does not take the order → the same sentence to the client, and Diva gets the line with the ready message', async () => {
  const portal = portalWith([SKETCH], { order_fails: true });
  script();
  const res = await run(portal, { message: 'כן', history: quoted(SKETCH) });
  assert.ok(res.reply.startsWith('הבקשה נשלחה לדיוה לאישור.'));
  const line = calls(portal, 'ask_diva')[0].args.summary;
  assert.ok(line.includes('🧩 לקוח אישר תוספת: מיכל · סקיצה נוספת · 99 ₪ + מע"מ'));
  assert.ok(line.includes('‹קישור התשלום›'));
});

test('the sum he saw is not the approved sum now (list changed, or an edited draft) → no order, Diva gets both sums', async () => {
  const portal = portalWith([{ ...SKETCH, price_ils: 120 }]);
  script();
  const res = await run(portal, { message: 'כן', history: quoted(SKETCH) });
  assert.ok(res.reply.startsWith('הבקשה נשלחה לדיוה לאישור.'));
  assert.equal(calls(portal, 'order_addon').length, 0);
  const line = calls(portal, 'ask_diva')[0].args.summary;
  assert.ok(line.includes('הלקוח ראה 99 ₪ + מע"מ, ובמחירון עכשיו 120 ₪ + מע"מ'));
});

test('the row is gone from the approved list by the yes → "not sure" + Diva, no order', async () => {
  const portal = portalWith([DOMAIN]);
  script();
  const res = await run(portal, { message: 'כן', history: quoted(SKETCH) });
  assert.ok(res.reply.startsWith(X2_UNSURE));
  assert.equal(calls(portal, 'order_addon').length, 0);
  assert.equal(calls(portal, 'ask_diva').length, 1);
});

test('"לא עכשיו" on the quote goes to the model; addons off → a yes after a quote is not an order', async () => {
  const portal = portalWith([SKETCH]);
  const seen = script(text(`אין בעיה. צריך עוד משהו?\n${VOICE_LINE}`));
  await run(portal, { message: 'לא עכשיו', history: quoted(SKETCH) });
  assert.equal(seen.length, 1);
  assert.equal(calls(portal, 'order_addon').length, 0);
  const off = portalWith([SKETCH]);
  script(text(`מעולה. צריך עוד משהו?\n${VOICE_LINE}`));
  await run(off, { message: 'כן', history: quoted(SKETCH) }, book('x2_landing', { addons: false }));
  assert.equal(calls(off, 'order_addon').length, 0);
});

// ── the portal calls ─────────────────────────────────────────────────────────

test('portal tools: GET /bot/x/addons and POST /bot/x/addon-order, signed, with the phone and client', async () => {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null, signed: !!Object.keys(init.headers).find((h) => /sig/i.test(h)) });
    if (url.endsWith('/bot/x/addons')) return new Response(JSON.stringify({ addons: [SKETCH] }), { status: 200 });
    return new Response(JSON.stringify({ id: 'ord1' }), { status: 200 });
  };
  const tools = makePortalTools({ phone: '972528250088', clientRef: 'c1', fetchFn, env: { BOT_SECRET: 's', PORTAL_URL: 'https://p.invalid' } });
  assert.deepEqual(await tools.get_addons(), { ok: true, addons: [SKETCH] });
  assert.deepEqual(await tools.order_addon({ addon_key: 'extra_sketch', price_ils: 99 }), { ok: true, order_id: 'ord1' });
  assert.equal(seen[0].url, 'https://p.invalid/bot/x/addons');
  assert.equal(seen[1].url, 'https://p.invalid/bot/x/addon-order');
  assert.deepEqual(seen[1].body, { phone_norm: '972528250088', client_ref: 'c1', addon_key: 'extra_sketch', price_ils: 99 });
  assert.ok(seen.every((s) => s.signed));
});
