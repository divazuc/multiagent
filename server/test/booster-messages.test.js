// server/test/booster-messages.test.js
//
// The old booster outbox copy (boosterMessageFor) is gone — Booster no longer
// sends those events (16.12). What is left: the phone helper the meeting
// approval route still uses, and the KB seed script's three clocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { toWaNumber } from '../lib/booster-messages.js';

// ── The three clocks, in the knowledge-base seed script ──────────────────────
//
// scripts/update-divaost-from-spec.mjs seeds the FAQ rows the bot actually
// answers from. Those rows are ALREADY live in Supabase, so editing the script
// changes nothing on its own — but a wrong number left in the file is how it
// comes back the next time anyone re-runs it.
//
// Only ONE of the three clocks moved. Each answer now names the event it
// counts from, because "14" and "30" alone are what let a 30-day post-
// signature window get pasted over a 14-day pre-signature one.
test('the KB seed script keeps the three clocks distinct, each anchored to the event it counts from', () => {
  const src = fs.readFileSync(new URL('../scripts/update-divaost-from-spec.mjs', import.meta.url), 'utf8');

  // Clock 2 — post-signature quote validity. The one that moved to 30, and the
  // only one the owner's "30 יום מרגע שנחתמה" was ever about.
  assert.match(src, /ההצעה בתוקף 30 יום מרגע החתימה/,
    'the 30-day quote window must name the SIGNATURE as its anchor, not a vague "אישור"');
  assert.doesNotMatch(src, /ההצעה בתוקף 30 יום מרגע האישור/,
    '"מרגע האישור" is the ambiguity that caused this — it reads as either clock');

  // Clock 1 — pre-signature link validity. Stays 14 on express, and now says
  // out loud that it is the LINK being measured.
  assert.match(src, /הקישור להצעה בתוקף 14 יום מרגע קבלתו/,
    'the link window stays 14 and must name the link, so it cannot be read as the quote window');

  // Clock 3 — contractual payment deadline. Confirmed unchanged at 14.
  assert.match(src, /בתוקף 14 יום לתשלום/,
    'the contractual payment deadline stays 14 — never blanket-replace it');
});

test('toWaNumber expands a leading Israeli 0 to the international prefix', () => {
  assert.equal(toWaNumber('0521234567'), '972521234567');
});

test('toWaNumber strips punctuation before converting', () => {
  assert.equal(toWaNumber('052-123-4567'), '972521234567');
});

test('toWaNumber leaves an already-international number alone', () => {
  assert.equal(toWaNumber('972521234567'), '972521234567');
});

test('toWaNumber returns a short/empty string unchanged rather than throwing on bad input', () => {
  assert.equal(toWaNumber(''), '');
  assert.equal(toWaNumber(null), '');
});
