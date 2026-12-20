// The old express outbox copy (signed summary, meeting reminder, payment,
// expiry, materials, review deadline...) was removed on 16.12: Booster no
// longer sends those events, and Express 2.0 messages arrive as x2_message
// (lib/client-mode/x2-outbox.js).

// Booster leads store phones as 05XXXXXXXX; Graph API wants international.
export const toWaNumber = (phone) => String(phone ?? '').replace(/\D/g, '').replace(/^0/, '972');
