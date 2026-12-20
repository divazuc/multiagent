// The reply pipeline's module-action step, lifted out of index.js so it can be
// tested for what it DOES rather than pinned by source-text greps.
//
// The old express meeting layer (the one-meeting gate, the characterization
// title, the meeting notes — lib/booster-meeting.js) was removed in 12.2026:
// the old express flow is gone from Booster. What stays: run the action the
// model asked for, and compose the outbound text so the caller sends exactly
// one message.
import { executeModuleAction } from './modules/engine.js';

// Test seam — lets a test drive the step with an arbitrary module outcome
// (notably: a failure text nobody has seen before) without inventing a module.
let execute = executeModuleAction;
export function _setExecutorForTest(fn) { execute = fn ?? executeModuleAction; }

/**
 * @returns {{text: string, moduleText: string|null, booking: object|null}}
 *   text — the full outbound reply, ready to send as ONE message.
 */
export async function runModuleActionStep({
  business, action, session_id, profile_name = null, finalResponse = '',
}) {
  if (!action) return { text: finalResponse, moduleText: null, booking: null };

  // profile_name is the sender's WhatsApp display name (lib/normalize.js). It
  // travels on sessionCtx for the same reason the phone does — it is known by
  // the CHANNEL, not by the model — and is only set when there is one, so a
  // module reads `sessionCtx.profile_name` as absent rather than as "".
  const sessionCtx = { session_id };
  if (profile_name) sessionCtx.profile_name = profile_name;
  const exec = await execute(business, action, sessionCtx);
  const moduleText = exec.text;
  const booking = exec.result ?? null;

  // An action may claim the whole reply instead of being appended to it.
  // Pinned copy such as the callback line must not arrive stapled under a
  // model answer that contradicts it
  // ("בטח, אשריין לך שלישי ב-10" + "דיוה תחזור אליך בהקדם 🙂").
  const text = moduleText
    ? (exec.replaceResponse ? moduleText : `${finalResponse}\n${moduleText}`.trim())
    : finalResponse;
  return { text, moduleText, booking };
}
