// One handling of one client message (task 64bdb9c3, 26.12): the gate and everything behind it read Booster's lead
// (by-ref) and the portal's express state ONCE, and every later step of the same handling gets that result. Nothing
// is kept between messages: a new message (or the client agent's turn after the quiet window) starts a new handling,
// so after a payment or an approval the answer is by the new state. A write to Booster for this phone forgets the
// lead, so a read after it in the same handling is fresh.
//
// Also the handling's timing for the one latency line per message (no phone, no name, no content).
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();

export function inHandling(fn, timing = {}) {
  return als.run({ memo: new Map(), sendMs: 0, timing }, fn);
}

// A timer that must not belong to the handling that set it (the quiet window: the turn is a handling of its own).
export function outsideHandling(fn) {
  return als.exit(fn);
}

export function current() {
  return als.getStore() ?? null;
}

// The first call of `key` in this handling runs fn; the next ones share its promise (its error too — one failure is
// not tried again inside the same handling). Outside a handling: fn, as before.
export function once(key, fn) {
  const store = als.getStore();
  if (!store) return fn();
  if (!store.memo.has(key)) {
    const p = Promise.resolve().then(fn);
    p.catch(() => {}); // a prefetch nobody awaits must not be an unhandled rejection
    store.memo.set(key, p);
  }
  return store.memo.get(key);
}

// Starts `once(key, fn)` without waiting (a read the next steps will need, in parallel with the others).
export function prefetch(key, fn) {
  if (!als.getStore()) return;
  once(key, fn);
}

export function forget(key) {
  als.getStore()?.memo.delete(key);
}

export const leadKey = (phone) => `booster-lead:${phone}`;
export const xStateKey = (phone) => `portal-xstate:${phone}`;

// The time spent sending to WhatsApp in this handling (wa-send.js adds to it).
export function addSendMs(ms) {
  const store = als.getStore();
  if (store) store.sendMs += ms;
}

// One line per message: the message type and where the time went, nothing about the client.
export function latencyLine({ type, metaMs = null, gateMs, waitMs = 0, prepMs = 0, sendMs = 0, totalMs, path }) {
  const n = (v) => (Number.isFinite(v) ? Math.max(0, Math.round(v)) : '-');
  return `[latency] path=${path} type=${type ?? '-'} meta_ms=${n(metaMs)} gate_ms=${n(gateMs)} wait_ms=${n(waitMs)} prep_ms=${n(prepMs)} send_ms=${n(sendMs)} total_ms=${n(totalMs)}`;
}
