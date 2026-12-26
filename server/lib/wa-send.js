import { supabase } from './supabase.js';
import { recordSentMessageId } from './sent-ids.js';
import { x2Outbound } from './client-mode/x2-texts.js';
import { rememberQuestion } from './client-mode/x2-last-question.js';
import { cachedBusinessRead } from './business-identity.js';
import { addSendMs } from './client-mode/turn-memo.js';

// The sending number and its token, kept a minute (business-identity.js, task 64bdb9c3): read before every send,
// one after the other. A failed read is not kept (null → the env's number, as before).
async function sendCreds(businessId) {
  try {
    return await cachedBusinessRead(supabase, `wa-creds:${businessId}`, async () => {
      const { data, error } = await supabase.from('businesses')
        .select('wa_phone_number_id, wa_access_token').eq('id', businessId).maybeSingle();
      if (error) throw error;
      return data ?? null;
    });
  } catch { return null; }
}

// The time on Meta's side, for the one latency line per message (turn-memo.js).
async function timedFetch(...args) {
  const t = Date.now();
  try { return await fetch(...args); } finally { addSendMs(Date.now() - t); }
}

const GRAPH_API = 'https://graph.facebook.com/v21.0';

export async function sendWhatsAppMessage({ to, text, businessId }) {
  ({ text } = x2Outbound({ text })); // Lizi's rule for every message (x2-texts.js): no voice line
  try {
    const biz = await sendCreds(businessId);

    const phoneNumberId = biz?.wa_phone_number_id ?? process.env.WHATSAPP_PHONE_NUMBER_ID;
    const token         = biz?.wa_access_token     ?? process.env.WHATSAPP_ACCESS_TOKEN;

    if (!phoneNumberId || !token) {
      console.error('[wa-send] missing credentials for business', businessId);
      return;
    }

    const res = await timedFetch(`${GRAPH_API}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization:  `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type:    'individual',
        to,
        type: 'text',
        text: { body: text },
      }),
    });

    const data = await res.json();
    if (!res.ok) console.error('[wa-send] API error:', JSON.stringify(data));
    // Coexistence self-send defence: bank the id so the echo Meta mirrors back
    // for OUR OWN send is never mistaken for the owner answering from the app
    // (lib/sent-ids.js, checked in lib/coexistence.js#handleOwnerEcho).
    recordSentMessageId(data?.messages?.[0]?.id);
    return data;
  } catch (e) {
    console.error('[wa-send] fetch error:', e.message);
  }
}

// Template send — required for business-initiated messages outside the
// 24-hour customer-service window (e.g. follow-ups). The template must be
// approved in WhatsApp Manager; bodyParams fill {{1}}, {{2}}… in order.
// buttonPayloads: the payload each quick-reply button returns, by its index.
export async function sendWhatsAppTemplate({ to, templateName, langCode = 'he', bodyParams = [], buttonPayloads = [], buttonParams = null, businessId }) {
  try {
    const biz = await sendCreds(businessId);

    const phoneNumberId = biz?.wa_phone_number_id ?? process.env.WHATSAPP_PHONE_NUMBER_ID;
    const token         = biz?.wa_access_token     ?? process.env.WHATSAPP_ACCESS_TOKEN;

    if (!phoneNumberId || !token || !templateName) {
      console.error('[wa-send] missing template credentials/name for business', businessId);
      return;
    }

    const template = { name: templateName, language: { code: langCode } };
    const components = [];
    if (bodyParams.length) {
      components.push({
        type: 'body',
        parameters: bodyParams.map(text => ({ type: 'text', text: String(text) })),
      });
    }
    // buttonParams: [{ sub_type: 'quick_reply'|'url', value }] in the template's button order
    // (a URL button's value is the dynamic suffix). Otherwise quick replies only.
    const buttons = buttonParams ?? buttonPayloads.map((value) => ({ sub_type: 'quick_reply', value }));
    buttons.forEach(({ sub_type, value }, index) => components.push({
      type: 'button', sub_type, index: String(index),
      parameters: [sub_type === 'url' ? { type: 'text', text: String(value) } : { type: 'payload', payload: String(value) }],
    }));
    if (components.length) template.components = components;

    const res = await timedFetch(`${GRAPH_API}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization:  `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type:    'individual',
        to,
        type: 'template',
        template,
      }),
    });

    const data = await res.json();
    if (!res.ok) console.error('[wa-send] template API error:', JSON.stringify(data));
    // Same self-send defence as sendWhatsAppMessage — template sends (trial
    // reminders, follow-ups) echo back on coexistence numbers too, and they
    // are exactly what auto-'contacted' the owner's own lead row in the pilot.
    recordSentMessageId(data?.messages?.[0]?.id);
    rememberQuestion(to, data?.messages?.[0]?.id, 'template', { to, templateName, langCode, bodyParams, buttonPayloads, buttonParams, businessId },
      buttons.filter((b) => b.sub_type === 'quick_reply').map((b) => String(b.value)));
    return data;
  } catch (e) {
    console.error('[wa-send] template fetch error:', e.message);
  }
}

// Reply buttons inside the 24-hour window (up to 3, title up to 20 characters).
// The tap comes back as an interactive button_reply carrying the button's id.
export async function sendWhatsAppButtons({ to, text, buttons, businessId }) {
  ({ text, buttons } = x2Outbound({ text, buttons })); // no voice line, no "הכל עובד" / "הכל בסדר"
  if (!buttons?.length) return sendWhatsAppMessage({ to, text, businessId });
  try {
    const biz = await sendCreds(businessId);

    const phoneNumberId = biz?.wa_phone_number_id ?? process.env.WHATSAPP_PHONE_NUMBER_ID;
    const token         = biz?.wa_access_token     ?? process.env.WHATSAPP_ACCESS_TOKEN;

    if (!phoneNumberId || !token) {
      console.error('[wa-send] missing credentials for business', businessId);
      return;
    }

    const res = await timedFetch(`${GRAPH_API}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization:  `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type:    'individual',
        to,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text },
          action: { buttons: buttons.map(b => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
        },
      }),
    });

    const data = await res.json();
    if (!res.ok) console.error('[wa-send] buttons API error:', JSON.stringify(data));
    recordSentMessageId(data?.messages?.[0]?.id);
    rememberQuestion(to, data?.messages?.[0]?.id, 'buttons', { to, text, buttons, businessId }, buttons.map((b) => b.id));
    return data;
  } catch (e) {
    console.error('[wa-send] buttons fetch error:', e.message);
  }
}

// A list message inside the 24-hour window (Lizi's menus, spec 2026-12-01 §10):
// one button that opens up to 10 rows; row title up to 24 characters, the
// button up to 20. The tap comes back as an interactive list_reply with the row's id.
export function listBody({ to, text, button, rows }) {
  return {
    messaging_product: 'whatsapp',
    recipient_type:    'individual',
    to,
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text },
      action: {
        button,
        sections: [{ rows: rows.map(r => ({ id: r.id, title: r.title, ...(r.description ? { description: r.description } : {}) })) }],
      },
    },
  };
}

export async function sendWhatsAppList({ to, text, button, rows, businessId }) {
  ({ text, buttons: rows } = x2Outbound({ text, buttons: rows }));
  try {
    const biz = await sendCreds(businessId);

    const phoneNumberId = biz?.wa_phone_number_id ?? process.env.WHATSAPP_PHONE_NUMBER_ID;
    const token         = biz?.wa_access_token     ?? process.env.WHATSAPP_ACCESS_TOKEN;

    if (!phoneNumberId || !token) {
      console.error('[wa-send] missing credentials for business', businessId);
      return;
    }

    const res = await timedFetch(`${GRAPH_API}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization:  `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(listBody({ to, text, button, rows })),
    });

    const data = await res.json();
    if (!res.ok) console.error('[wa-send] list API error:', JSON.stringify(data));
    recordSentMessageId(data?.messages?.[0]?.id);
    rememberQuestion(to, data?.messages?.[0]?.id, 'list', { to, text, button, rows, businessId }, rows.map((r) => r.id));
    return data;
  } catch (e) {
    console.error('[wa-send] list fetch error:', e.message);
  }
}

// The login code in the approved AUTHENTICATION template (login_code, Meta's
// fixed wording, a copy-code button, 10 minutes). The code fills the body and
// the button — Meta requires it in both. Allowed outside the 24-hour window.
export async function sendWhatsAppAuthCode({ to, code, businessId, templateName = 'login_code', langCode = 'he' }) {
  try {
    const biz = await sendCreds(businessId);

    const phoneNumberId = biz?.wa_phone_number_id ?? process.env.WHATSAPP_PHONE_NUMBER_ID;
    const token         = biz?.wa_access_token     ?? process.env.WHATSAPP_ACCESS_TOKEN;

    if (!phoneNumberId || !token || !code) {
      console.error('[wa-send] missing auth-template credentials/code for business', businessId);
      return;
    }

    const res = await timedFetch(`${GRAPH_API}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization:  `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(authCodeBody({ to, code, templateName, langCode })),
    });

    const data = await res.json();
    if (!res.ok) console.error('[wa-send] auth template API error:', JSON.stringify(data?.error ?? {}).replace(/\d{6}/g, '******'));
    recordSentMessageId(data?.messages?.[0]?.id);
    return data;
  } catch (e) {
    console.error('[wa-send] auth template fetch error:', e.message);
  }
}

export function authCodeBody({ to, code, templateName = 'login_code', langCode = 'he' }) {
  return {
    messaging_product: 'whatsapp',
    recipient_type:    'individual',
    to,
    type: 'template',
    template: {
      name: templateName,
      language: { code: langCode },
      components: [
        { type: 'body', parameters: [{ type: 'text', text: String(code) }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: String(code) }] },
      ],
    },
  };
}
