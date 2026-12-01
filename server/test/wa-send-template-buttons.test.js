// sendWhatsAppTemplate's buttonParams: a URL button's dynamic suffix and quick
// replies, in the template's button order (express templates, x2-outbox.js).
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';
process.env.WHATSAPP_PHONE_NUMBER_ID = 'pnid-test';
process.env.WHATSAPP_ACCESS_TOKEN = 'tok-test';

const calls = [];
globalThis.fetch = async (url, init) => {
  if (String(url).includes('graph.facebook.com')) {
    calls.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });
  }
  return new Response(JSON.stringify(null), { status: 200, headers: { 'content-type': 'application/json' } });
};
const { sendWhatsAppTemplate } = await import('../lib/wa-send.js');

test('buttonParams: url suffix and quick replies by position; buttonPayloads unchanged', async () => {
  await sendWhatsAppTemplate({ to: '972528250088', templateName: 'x2_pay_reminder', bodyParams: ['דיוה', 'סטודיו'],
    buttonParams: [{ sub_type: 'url', value: 'tok1' }, { sub_type: 'quick_reply', value: 'x2:question' }], businessId: 'b' });
  const comps = calls[0].template.components;
  assert.deepEqual(comps.slice(1), [
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'tok1' }] },
    { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'x2:question' }] },
  ]);
  await sendWhatsAppTemplate({ to: '972528250088', templateName: 'request_done', bodyParams: ['a'], buttonPayloads: ['c:yes'], businessId: 'b' });
  assert.deepEqual(calls[1].template.components[1], { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'c:yes' }] });
});
