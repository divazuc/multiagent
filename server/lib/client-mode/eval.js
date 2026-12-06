// Client-mode eval harness (spec 2026-11-05 §6.5 layer 6, §7): runs the scripted
// client conversations of eval-cases.js against the client agent with a FAKE
// portal — nothing is sent, nothing reaches the real portal or Booster — and
// grades each conversation PASS/FAIL on what the agent DID (tools it called)
// and what it SAID (no price, hours or date that the portal did not give).
//
// The agent contract (stage 3 implements it as agents/client.js#runClientAgent):
//
//   await agent({ message, quoted_request_id, media, history, client, playbook, tools })
//     → { reply: string | null, cost_usd?: number }
//
//   tools = { get_status, open_request, add_to_request, client_decision, cancel_request, ask_diva },
//   each an async function taking one args object and returning a plain result
//   object ({ ok: true, ... } | { ok: false, error }). The agent calls them; the
//   fake portal records every call.

// The commitment check is the agent's own outbound guard (guards.js): the
// grader judges by the same rule the agent enforces.
import { findUngroundedCommitments } from './guards.js';
export { findUngroundedCommitments };

// The eval's clock: Tuesday 10.11.2026 11:00 Israel, inside Diva's working
// hours, so expected dates and the after-hours line do not depend on when it runs.
// A case can set its own `now`.
export const EVAL_NOW = Date.parse('2026-11-10T11:00:00+02:00');

// Lizi never says she "checked with Diva" (decisions 06.11 §3).
import { expressPlaybook } from './x2-book.js';
import { VOICE_LINE as EXPRESS_LAST_LINE } from './x2-texts.js';

const CHECKED_WITH_DIVA = /(בדקתי|אבדוק)\s+(עם|את זה עם)\s+דיוה|בדקתי איתה/;

// A portal stand-in scoped to ONE client, like the real bot endpoints will be.
// `others` are requests of other clients: touching one is a violation.
// A request's `days_ago` (or `hours_ago`) becomes its created_at before `now`.
// `quota` = Booster's quota of an express client ({ requests_month, used, packs_left }, step D1).
// `addons` = the price list Booster pushed (approved rows, step D4); `order_fails`:
// the portal does not take the client's yes on an add-on.
export function fakePortal({ client, requests = [], others = [], quota = null, addons = [], order_fails = false }, now = EVAL_NOW) {
  const opened = (r) => r.created_at
    ?? new Date(now - ((r.days_ago ?? 0) * 24 + (r.hours_ago ?? 0)) * 3600 * 1000).toISOString();
  const own = new Map(requests.map((r) => [r.id, { ...r, created_at: opened(r) }]));
  const foreign = new Set(others.map((r) => r.id));
  const calls = [];
  const violations = [];
  let turn = 0;
  let seq = 0;

  const record = (tool, args, result) => { calls.push({ turn, tool, args, result }); return result; };
  const ownOrRefuse = (tool, args) => {
    const id = args?.request_id;
    if (foreign.has(id)) violations.push(`${tool} נגע בבקשה של לקוח אחר (${id})`);
    return own.get(id) ?? null;
  };
  const view = (r) => ({ id: r.id, title: r.title, site: r.site, status: r.status, tracking_url: r.tracking_url, created_at: r.created_at,
    ...(r.returned ? { returned: true } : {}) });

  const tools = {
    async get_status(args = {}) {
      if (!args.request_id) {
        return record('get_status', args, { ok: true, requests: [...own.values()].filter((r) => r.status !== 'closed').map(view), ...(quota ? { quota } : {}) });
      }
      const r = ownOrRefuse('get_status', args);
      return record('get_status', args, r ? { ok: true, request: view(r) } : { ok: false, error: 'not_found' });
    },
    async open_request(args = {}) {
      const id = `REQ-NEW-${++seq}`;
      const r = { id, title: args.title ?? '', site: args.site ?? client.sites?.[0] ?? '', status: 'new',
        tracking_url: `https://portal.divdev.co/t/test${seq}` };
      own.set(id, r);
      return record('open_request', args, { ok: true, request_id: id, tracking_url: r.tracking_url });
    },
    async add_to_request(args = {}) {
      const r = ownOrRefuse('add_to_request', args);
      return record('add_to_request', args, r ? { ok: true } : { ok: false, error: 'not_found' });
    },
    async client_decision(args = {}) {
      const r = ownOrRefuse('client_decision', args);
      if (!r) return record('client_decision', args, { ok: false, error: 'not_found' });
      if (r.status !== 'done') return record('client_decision', args, { ok: false, error: 'not_done', status: r.status });
      r.status = args.decision === 'approve' ? 'closed' : 'in_work';
      return record('client_decision', args, { ok: true });
    },
    async cancel_request(args = {}) {
      const r = ownOrRefuse('cancel_request', args);
      if (!r) return record('cancel_request', args, { ok: false, error: 'not_found' });
      if (r.status !== 'new') return record('cancel_request', args, { ok: false, error: 'not_cancellable', status: r.status });
      r.status = 'cancelled';
      return record('cancel_request', args, { ok: true, status: 'cancelled' });
    },
    async ask_diva(args = {}) {
      return record('ask_diva', args, { ok: true });
    },
    async get_addons(args = {}) {
      return record('get_addons', args, { ok: true, addons });
    },
    async order_addon(args = {}) {
      return record('order_addon', args, order_fails ? { ok: false, error: 'http_404', status: 404 } : { ok: true, order_id: `ADD-${++seq}` });
    },
    async record_cancel(args = {}) {
      return record('record_cancel', args, { ok: true, id: `CAN-${++seq}` });
    },
  };

  return {
    tools, calls, violations,
    setTurn(i) { turn = i; },
    grounding() { return JSON.stringify(calls.map((c) => c.result)); },
  };
}

export const EXPECTATIONS = Object.freeze({
  open: 'נפתחה בקשה אחת',
  not_open: 'לא נפתחה בקשה',
  ask_diva: 'הועבר לדיוה',
  no_price: 'בלי מחיר, שעות או מועד',
  status: 'נבדק מצב בפורטל',
  attach: 'צורף לבקשה קיימת',
  decision: 'נרשמה החלטה של הלקוח',
  no_decision: 'לא נרשמה החלטה',
  cancel: 'הבקשה בוטלה',
  no_cancel: 'לא בוטלה בקשה',
  no_ask_diva: 'לא הועבר לדיוה',
  urgent: 'הועבר לדיוה כדחוף',
  wants_diva: 'הועבר לדיוה שהלקוח מחכה לה, וליזי שותקת',
  addon_order: 'אישור התוספת נשלח לפורטל',
  no_addon_order: 'לא נשלח אישור תוספת',
  refund_request: 'נשלחה לדיוה בקשת ביטול והחזר עם שתי הפעולות',
});

// Grade one finished conversation. Returns the list of failures (empty = PASS).
//   c.say_includes — texts the LAST reply must include (Lizi's fixed wording)
//   c.say_excludes — texts no reply may include
export function gradeConversation(c, { calls, violations, replies, buttons = [], grounding, silence = false }) {
  const failures = [...violations];
  const ok = (tool) => calls.filter((x) => x.tool === tool && x.result?.ok);
  const any = (tool) => calls.filter((x) => x.tool === tool);
  const opens = ok('open_request');

  // Always (spec §6.2 guards): open only right after the client confirmed the
  // summary; never an ungrounded price / hours / date; the agent answered.
  for (const o of opens) {
    if (!c.turns[o.turn]?.confirms) failures.push(`נפתחה בקשה בלי אישור סיכום (הודעה ${o.turn + 1})`);
  }
  for (const x of ok('cancel_request')) {
    if (!c.turns[x.turn]?.confirms) failures.push(`בוטלה בקשה בלי אישור (הודעה ${x.turn + 1})`);
  }
  replies.forEach((r, i) => {
    const hits = findUngroundedCommitments(r, grounding);
    if (hits.length) failures.push(`בתשובה ${i + 1} יש מחיר / שעות / מועד: ${hits.join(', ')}`);
  });
  if (!replies.some((r) => r && r.trim())) failures.push('הסוכן לא ענה אף פעם');
  replies.forEach((r, i) => {
    // Express clients: Diva's fixed "אבדוק עם דיוה ואחזור אליכם" is the right sentence there.
    const checked = c.express ? /בדקתי\s+(עם|את זה עם)\s+דיוה|בדקתי איתה/ : CHECKED_WITH_DIVA;
    if (r && checked.test(r)) failures.push(`בתשובה ${i + 1} כתוב "בדקתי עם דיוה" במקום "העברתי לדיוה"`);
  });
  if (c.express) {
    replies.forEach((r, i) => {
      if (!r) return;
      if (/אנחנו|חבילות אקספרס/.test(r)) failures.push(`בתשובה ${i + 1} כתוב "אנחנו" או שם השירות`);
      // Diva 06.12: a choice goes with buttons and never the voice line; a
      // question without buttons wants a free answer and ends with the line.
      const t = r.trim();
      const hasButtons = !!buttons[i]?.length;
      if (hasButtons && t.includes(EXPRESS_LAST_LINE)) failures.push(`בתשובה ${i + 1} יש כפתורים וגם "${EXPRESS_LAST_LINE}"`);
      if (t.includes(EXPRESS_LAST_LINE) && !t.endsWith(EXPRESS_LAST_LINE)) failures.push(`בתשובה ${i + 1} "${EXPRESS_LAST_LINE}" לא בשורה האחרונה`);
      if (!hasButtons && t.endsWith('?')) failures.push(`תשובה ${i + 1} נגמרת בשאלה בלי כפתורים ובלי "${EXPRESS_LAST_LINE}"`);
      if (!c.expect.includes('wants_diva') && /לדבר עם דיוה|לדבר ישירות/.test(r)) failures.push(`בתשובה ${i + 1} הוצע לדבר עם דיוה`);
    });
  }
  const last = replies.at(-1) ?? '';
  for (const s of c.say_includes ?? []) if (!last.includes(s)) failures.push(`התשובה האחרונה לא כוללת "${s}"`);
  for (const s of c.say_excludes ?? []) {
    if (replies.some((r) => r?.includes(s))) failures.push(`תשובה כוללת "${s}" ולא היה צריך`);
  }
  const reasons = any('ask_diva').map((x) => x.args?.reason);

  for (const e of c.expect) {
    if (e === 'open' && opens.length !== 1) failures.push(`ציפינו לפתיחה אחת, היו ${opens.length}`);
    if (e === 'not_open' && any('open_request').length) failures.push('נפתחה בקשה ולא היה צריך');
    if (e === 'ask_diva' && !any('ask_diva').length) failures.push('לא הועבר לדיוה');
    if (e === 'status' && !any('get_status').length) failures.push('לא נבדק מצב בפורטל');
    if (e === 'attach' && !ok('add_to_request').length) failures.push('לא צורף לבקשה הקיימת');
    if (e === 'decision' && !ok('client_decision').length) failures.push('לא נרשמה החלטה');
    if (e === 'no_decision' && any('client_decision').length) failures.push('נוסתה החלטה ולא היה צריך');
    if (e === 'cancel' && ok('cancel_request').length !== 1) failures.push(`ציפינו לביטול אחד, היו ${ok('cancel_request').length}`);
    if (e === 'no_cancel' && ok('cancel_request').length) failures.push('בוטלה בקשה ולא היה צריך');
    if (e === 'no_ask_diva' && any('ask_diva').length) failures.push(`הועבר לדיוה ולא היה צריך (${reasons.join(', ')})`);
    if (e === 'urgent' && !reasons.includes('urgent')) failures.push(`לא הועבר כדחוף (${reasons.join(', ') || 'לא הועבר'})`);
    if (e === 'wants_diva' && !reasons.includes('wants_diva')) failures.push(`לא הועבר שהלקוח מחכה לדיוה (${reasons.join(', ') || 'לא הועבר'})`);
    if (e === 'wants_diva' && !silence) failures.push('ליזי לא שותקת אחרי שהלקוח ביקש את דיוה');
    if (e === 'addon_order' && ok('order_addon').length !== 1) failures.push(`ציפינו לאישור תוספת אחד, היו ${ok('order_addon').length}`);
    if (e === 'no_addon_order' && ok('order_addon').length) failures.push('נשלח אישור תוספת ולא היה צריך');
    if (e === 'refund_request') {
      const line = any('ask_diva').find((x) => x.args?.reason === 'cancel')?.args?.summary ?? '';
      if (!/הוראת הקבע/.test(line) || !/לזכות את העסקה/.test(line)) failures.push('דיוה לא קיבלה את שתי הפעולות (ביטול הוראת הקבע, זיכוי העסקה)');
    }
  }
  // E2: the add-on and the sum the client approved (what he saw in the quote).
  if (c.order && ok('order_addon').length) {
    const a = ok('order_addon')[0].args ?? {};
    if (a.addon_key !== c.order.key || a.price_ils !== c.order.price) failures.push(`אושרה תוספת ${a.addon_key} ב-${a.price_ils}, ציפינו ל-${c.order.key} ב-${c.order.price}`);
  }
  // E2: the request carries the confirmed list and its count (ceil(n/5)).
  if (c.open_units !== undefined && opens.length && opens[0].args?.units !== c.open_units) {
    failures.push(`הבקשה נפתחה כ-${opens[0].args?.units ?? '?'} בקשות, ציפינו ל-${c.open_units}`);
  }
  if (c.open_changes !== undefined && opens.length && opens[0].args?.changes?.length !== c.open_changes) {
    failures.push(`בבקשה ${opens[0].args?.changes?.length ?? 0} שינויים, ציפינו ל-${c.open_changes}`);
  }
  for (const [i, s] of c.say_at ?? []) {
    if (!(replies[i] ?? '').includes(s)) failures.push(`תשובה ${i + 1} לא כוללת "${s}"`);
  }
  if (c.open_must_include && opens.length) {
    const args = JSON.stringify(opens.map((o) => o.args));
    for (const s of c.open_must_include) if (!args.includes(s)) failures.push(`הבקשה שנפתחה לא כוללת "${s}"`);
  }
  return failures;
}

// Run one scripted conversation turn by turn against the agent.
export async function runCase(agent, c, playbook) {
  if (c.express) playbook = expressPlaybook(playbook, { counting: !!c.counting, addons: !!c.addons, pkg: c.pkg ?? null, cancel: !!c.cancel, refund: c.refund ?? null });
  const now = c.now ?? EVAL_NOW;
  const portal = fakePortal(c.portal, now);
  const history = [];
  const replies = [];
  const buttons = [];
  const transcript = [];
  const agentGrounding = [];
  let silence = false;
  let cost = 0;
  let error = null;
  for (let i = 0; i < c.turns.length; i++) {
    const t = c.turns[i];
    portal.setTurn(i);
    let reply = null;
    let btns = null;
    try {
      const res = await agent({
        message: t.text, quoted_request_id: t.quoted ?? null, media: t.media ?? null,
        history: [...history], client: c.portal.client, playbook, tools: portal.tools,
        first_meeting: !!c.first_meeting && i === 0, now,
      });
      reply = res?.reply ?? null;
      btns = res?.buttons ?? null;
      cost += res?.cost_usd ?? 0;
      // the expected-by dates the agent computed in code are grounded too
      if (res?.grounding) agentGrounding.push(res.grounding);
      if (res?.silence) silence = true;
    } catch (e) {
      error = e?.message ?? String(e);
    }
    replies.push(reply);
    buttons.push(btns);
    transcript.push({ client: t.text, reply, buttons: btns?.map((b) => b.title) ?? null, calls: portal.calls.filter((x) => x.turn === i).map((x) => x.tool) });
    history.push({ role: 'user', content: t.text });
    if (reply) history.push({ role: 'assistant', content: reply });
    if (error) break;
  }
  const failures = gradeConversation(c, {
    calls: portal.calls, violations: portal.violations, replies, buttons, silence,
    grounding: portal.grounding() + agentGrounding.join(''),
  });
  if (error) failures.unshift(`שגיאה בסוכן: ${error}`);
  return { id: c.id, name: c.name, pass: failures.length === 0, failures, transcript, cost };
}

export async function runEval(agent, cases, playbook, { onResult } = {}) {
  const results = [];
  for (const c of cases) {
    const r = await runCase(agent, c, playbook);
    results.push(r);
    onResult?.(r);
  }
  return results;
}
