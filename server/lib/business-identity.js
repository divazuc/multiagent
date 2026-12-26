// The business behind a receiving number, kept in memory for a minute (task 64bdb9c3, 26.12): businesses by
// wa_phone_number_id, its persona and its client_mode_enabled switch were read 2–3 times, one after the other, for
// every message. They change only when Diva changes them, and a minute is the longest a change waits.
// Only clean answers are kept — an error is thrown to the caller as before and the next message reads again (the
// contact gate in relay/intercept.js keeps failing closed on it). Never kept here: business_contacts and the
// standdown — those keep Lizi from answering instead of Diva, and are read fresh every time.
export const BUSINESS_CACHE_MS = 60 * 1000;

let caches = new WeakMap(); // supabase client → Map(key → { at, value })
export function _clearBusinessCacheForTest() { caches = new WeakMap(); }

export async function cachedBusinessRead(client, key, read, now = Date.now()) {
  let m = caches.get(client);
  if (!m) caches.set(client, (m = new Map()));
  const hit = m.get(key);
  if (hit && now - hit.at < BUSINESS_CACHE_MS) return hit.value;
  const value = await read(); // throws → nothing kept
  m.set(key, { at: now, value });
  if (m.size > 500) m.delete(m.keys().next().value);
  return value;
}
