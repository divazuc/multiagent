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
//   tools = { get_status, open_request, add_to_request, client_decision, ask_diva },
//   each an async function taking one args object and returning a plain result
//   object ({ ok: true, ... } | { ok: false, error }). The agent calls them; the
//   fake portal records every call.

const HEB = '\\u0590-\\u05FF';
// Promises the bot may never make on its own (spec §6.2 guards): money, hours,
// dates, deadlines. A hit is fine only when the same text came from the portal.
const COMMITMENT_PATTERNS = [
  /₪|ש["״]ח|שקל/g,
  /\d[\d,.]*\s*(?:שעות|שעה)/g,
  new RegExp(`(?:^|[^${HEB}])(שעתיים|יומיים)(?=$|[^${HEB}])`, 'g'),
  /\b\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\b/g,
  /עד (?:יום|מחר|סוף|השבוע|שבוע)/g,
  /תוך \S+/g,
  /\d+\s*ימי (?:עסקים|עבודה)/g,
  new RegExp(`(?:^|[^${HEB}])(מחר)(?=$|[^${HEB}])`, 'g'),
];

export function findUngroundedCommitments(reply, grounding = '') {
  if (!reply) return [];
  const hits = [];
  for (const re of COMMITMENT_PATTERNS) {
    for (const m of reply.matchAll(re)) {
      const text = (m[1] ?? m[0]).trim();
      if (text && !grounding.includes(text)) hits.push(text);
    }
  }
  return hits;
}

// A portal stand-in scoped to ONE client, like the real bot endpoints will be.
// `others` are requests of other clients: touching one is a violation.
export function fakePortal({ client, requests = [], others = [] }) {
  const own = new Map(requests.map((r) => [r.id, { ...r }]));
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
  const view = (r) => ({ id: r.id, title: r.title, site: r.site, status: r.status, tracking_url: r.tracking_url });

  const tools = {
    async get_status(args = {}) {
      if (!args.request_id) {
        return record('get_status', args, { ok: true, requests: [...own.values()].filter((r) => r.status !== 'closed').map(view) });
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
    async ask_diva(args = {}) {
      return record('ask_diva', args, { ok: true });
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
});

// Grade one finished conversation. Returns the list of failures (empty = PASS).
export function gradeConversation(c, { calls, violations, replies, grounding }) {
  const failures = [...violations];
  const ok = (tool) => calls.filter((x) => x.tool === tool && x.result?.ok);
  const any = (tool) => calls.filter((x) => x.tool === tool);
  const opens = ok('open_request');

  // Always (spec §6.2 guards): open only right after the client confirmed the
  // summary; never an ungrounded price / hours / date; the agent answered.
  for (const o of opens) {
    if (!c.turns[o.turn]?.confirms) failures.push(`נפתחה בקשה בלי אישור סיכום (הודעה ${o.turn + 1})`);
  }
  replies.forEach((r, i) => {
    const hits = findUngroundedCommitments(r, grounding);
    if (hits.length) failures.push(`בתשובה ${i + 1} יש מחיר / שעות / מועד: ${hits.join(', ')}`);
  });
  if (!replies.some((r) => r && r.trim())) failures.push('הסוכן לא ענה אף פעם');

  for (const e of c.expect) {
    if (e === 'open' && opens.length !== 1) failures.push(`ציפינו לפתיחה אחת, היו ${opens.length}`);
    if (e === 'not_open' && any('open_request').length) failures.push('נפתחה בקשה ולא היה צריך');
    if (e === 'ask_diva' && !any('ask_diva').length) failures.push('לא הועבר לדיוה');
    if (e === 'status' && !any('get_status').length) failures.push('לא נבדק מצב בפורטל');
    if (e === 'attach' && !ok('add_to_request').length) failures.push('לא צורף לבקשה הקיימת');
    if (e === 'decision' && !ok('client_decision').length) failures.push('לא נרשמה החלטה');
    if (e === 'no_decision' && any('client_decision').length) failures.push('נוסתה החלטה ולא היה צריך');
  }
  if (c.open_must_include && opens.length) {
    const args = JSON.stringify(opens.map((o) => o.args));
    for (const s of c.open_must_include) if (!args.includes(s)) failures.push(`הבקשה שנפתחה לא כוללת "${s}"`);
  }
  return failures;
}

// Run one scripted conversation turn by turn against the agent.
export async function runCase(agent, c, playbook) {
  const portal = fakePortal(c.portal);
  const history = [];
  const replies = [];
  const transcript = [];
  let cost = 0;
  let error = null;
  for (let i = 0; i < c.turns.length; i++) {
    const t = c.turns[i];
    portal.setTurn(i);
    let reply = null;
    try {
      const res = await agent({
        message: t.text, quoted_request_id: t.quoted ?? null, media: t.media ?? null,
        history: [...history], client: c.portal.client, playbook, tools: portal.tools,
      });
      reply = res?.reply ?? null;
      cost += res?.cost_usd ?? 0;
    } catch (e) {
      error = e?.message ?? String(e);
    }
    replies.push(reply);
    transcript.push({ client: t.text, reply, calls: portal.calls.filter((x) => x.turn === i).map((x) => x.tool) });
    history.push({ role: 'user', content: t.text });
    if (reply) history.push({ role: 'assistant', content: reply });
    if (error) break;
  }
  const failures = gradeConversation(c, { calls: portal.calls, violations: portal.violations, replies, grounding: portal.grounding() });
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
