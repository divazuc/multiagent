// Client-mode media (spec 2026-11-05 §6.2, stage 4): WhatsApp photos, files and
// voice notes are fetched, checked like the portal checks them, voice is
// transcribed, and everything goes with the next open_request / add_to_request.
// Fake WhatsApp media fetch + fake transcriber + fake portal; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const media = await import('../lib/client-mode/media.js');
const { makePortalTools } = await import('../lib/client-mode/portal-tools.js');
const h = await import('../lib/client-mode/handler.js');

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
const OGG = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const PDF = Buffer.from('%PDF-1.7 hello world');
const ZIP_EXE = Buffer.from('MZ this is not allowed');
const SECRET = 'bot-secret-for-tests';
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();

// A fake WhatsApp: media id → bytes (or a size over the limit, or a failure).
function fakeWa(files) {
  const calls = [];
  const download = async (id, token) => {
    calls.push({ id, token });
    const f = files[id];
    if (!f) throw new Error('media metadata fetch failed: 404');
    if (f.size > media.MAX_FILE_BYTES) return { too_large: true, size: f.size };
    return { bytes: f.bytes, size: f.bytes.length, mime: f.mime ?? null };
  };
  return { download, calls };
}

test('sniff mirrors the portal: the first bytes decide the type', () => {
  assert.equal(media.sniff(JPG), 'image/jpeg');
  assert.equal(media.sniff(OGG), 'audio/ogg');
  assert.equal(media.sniff(PDF), 'application/pdf');
  assert.equal(media.sniff(Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20])), 'audio/mp4');
  assert.equal(media.sniff(ZIP_EXE), null);
  assert.equal(media.fileName({ type: 'document', filename: 'הצעה.exe' }, 'application/pdf', 1), 'הצעה.pdf');
  assert.equal(media.fileName({ type: 'image' }, 'image/jpeg', 2), 'image-2.jpg');
});

test('prepareMedia: photo ok, voice transcribed, big file not downloaded, bad type, failed fetch, sticker skipped', async () => {
  const rows = [
    { id: 1, direction: 'in', created_at: at(5000), media: [{ type: 'image', id: 'img', caption: 'באנר' }] },
    { id: 2, direction: 'in', created_at: at(4000), media: [{ type: 'audio', id: 'voice', voice: true }] },
    { id: 3, direction: 'in', created_at: at(3000), media: [{ type: 'video', id: 'big' }] },
    { id: 4, direction: 'in', created_at: at(2000), media: [{ type: 'document', id: 'exe', filename: 'setup.exe' }] },
    { id: 5, direction: 'in', created_at: at(1500), media: [{ type: 'document', id: 'gone' }] },
    { id: 6, direction: 'in', created_at: at(1000), media: [{ type: 'sticker', id: 'stk' }] },
  ];
  const wa = fakeWa({ img: { bytes: JPG }, voice: { bytes: OGG }, big: { size: 40 * 1024 * 1024 }, exe: { bytes: ZIP_EXE } });
  const saved = new Map();
  const transcribed = [];
  const cache = await media.prepareMedia(rows, {
    businessId: 'biz', token: async () => 'wa-token', download: wa.download,
    transcribe: async (bytes) => { transcribed.push(bytes); return 'תוסיפי בבקשה באנר של מבצע לדף הבית'; },
    saveMedia: async (id, m) => saved.set(id, structuredClone(m)),
  });
  const m = rows.map((r) => r.media[0]);
  assert.deepEqual(m.map((x) => x.state), ['ok', 'ok', 'too_large', 'file_type', 'failed', 'skipped']);
  assert.equal(m[0].name, 'image-1.jpg');
  assert.equal(m[1].transcript, 'תוסיפי בבקשה באנר של מבצע לדף הבית');
  assert.equal(transcribed.length, 1);
  assert.ok(!wa.calls.some((c) => c.id === 'stk'));
  assert.deepEqual([...cache.keys()], ['img', 'voice']);
  assert.equal(saved.size, 6);
  assert.equal(saved.get(2)[0].transcript, 'תוסיפי בבקשה באנר של מבצע לדף הבית');

  // Checked once: a second pass downloads nothing.
  const before = wa.calls.length;
  await media.prepareMedia(rows, { businessId: 'biz', token: async () => 'wa-token', download: wa.download, transcribe: async () => 'x' });
  assert.equal(wa.calls.length, before);

  // What the agent reads.
  assert.equal(media.mediaLabel(m[0]), '[תמונה: באנר]');
  assert.equal(media.mediaLabel(m[1]), '[הקלטה: "תוסיפי בבקשה באנר של מבצע לדף הבית"]');
  assert.match(media.mediaLabel(m[2]), /גדול מדי.*קישור/);
  assert.match(media.mediaLabel(m[3]), /קובץ setup\.exe.*קישור/);
  assert.match(media.mediaLabel(m[4]), /לשלוח שוב/);
});

test('prepareMedia: no transcription key → the voice note is still ok, without a transcript', async () => {
  const rows = [{ id: 1, direction: 'in', created_at: at(1000), media: [{ type: 'audio', id: 'v' }] }];
  const wa = fakeWa({ v: { bytes: OGG } });
  await media.prepareMedia(rows, { businessId: 'b', token: async () => 't', download: wa.download, transcribe: (b) => media.transcribeReal(b, { env: {} }) });
  assert.equal(rows[0].media[0].state, 'ok');
  assert.equal(rows[0].media[0].transcript, null);
  assert.equal(media.mediaLabel(rows[0].media[0]), '[הקלטה]');
});

test('transcribeReal: Cloudflare Workers AI Whisper, Hebrew, base64 audio', async () => {
  let call;
  const text = await media.transcribeReal(OGG, {
    env: { CF_ACCOUNT_ID: 'acc', CF_AI_TOKEN: 'tok' },
    fetchFn: async (url, init) => { call = { url, init }; return new Response(JSON.stringify({ result: { text: ' שלום ' }, success: true })); },
  });
  assert.equal(text, 'שלום');
  assert.equal(call.url, 'https://api.cloudflare.com/client/v4/accounts/acc/ai/run/@cf/openai/whisper-large-v3-turbo');
  assert.equal(call.init.headers.Authorization, 'Bearer tok');
  const body = JSON.parse(call.init.body);
  assert.equal(body.language, 'he');
  assert.deepEqual(Buffer.from(body.audio, 'base64'), OGG);
});

test('downloadMetaMediaReal: a file over 16MB is never downloaded', async () => {
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(url);
    if (url.includes('graph.facebook.com')) return new Response(JSON.stringify({ url: 'https://cdn.invalid/x', file_size: 20 * 1024 * 1024, mime_type: 'video/mp4' }));
    return new Response(JPG);
  };
  const r = await media.downloadMetaMediaReal('m1', 't', { fetchFn });
  assert.equal(r.too_large, true);
  assert.equal(urls.length, 1);
});

test('partsOf: at most 5 files and 30MB a call', () => {
  const f = (n) => ({ bytes: { length: n } });
  assert.deepEqual(media.partsOf([f(1), f(1), f(1), f(1), f(1), f(1), f(1)]).map((p) => p.length), [5, 2]);
  const big = 15 * 1024 * 1024;
  assert.deepEqual(media.partsOf([f(big), f(big), f(big)]).map((p) => p.length), [2, 1]);
});

// ── the portal side ──────────────────────────────────────────────────────────

// A fake portal that checks the signature over the raw bytes, like portal_divdev/src/bridge.ts.
function fakePortal({ refuseFiles = false } = {}) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const raw = init.body === undefined ? Buffer.alloc(0) : Buffer.from(init.body);
    const ts = init.headers['x-bridge-timestamp'];
    const nonce = init.headers['x-bridge-nonce'];
    const mac = crypto.createHmac('sha256', SECRET).update(Buffer.concat([Buffer.from(`${ts}.${nonce}.`), raw])).digest('hex');
    assert.equal(init.headers['x-bridge-signature'], mac, 'signature over the raw bytes');
    const type = init.headers['content-type'] ?? '';
    let data = {};
    let files = [];
    if (type.startsWith('multipart/form-data')) {
      const form = await new Response(raw, { headers: { 'content-type': type } }).formData();
      data = JSON.parse(form.get('data'));
      files = await Promise.all(form.getAll('files').map(async (x) => ({ name: x.name, type: x.type, bytes: Buffer.from(await x.arrayBuffer()) })));
    } else if (raw.length) data = JSON.parse(raw.toString());
    const path = new URL(url).pathname;
    calls.push({ method: init.method, path, data, files });
    if (refuseFiles && files.length) return new Response(JSON.stringify({ error: 'file_type' }), { status: 400 });
    if (init.method === 'GET') return new Response(JSON.stringify({ sites: [{ id: 's1', name: 'michal.co.il', url: 'https://michal.co.il' }], requests: [] }));
    if (path === '/bot/request') return new Response(JSON.stringify({ id: 'REQ-1', track_url: 'https://portal.divdev.co/t/abc' }));
    return new Response(JSON.stringify({ ok: true }));
  };
  return { fetchFn, calls };
}

const toolsWith = (portal, attachments) => makePortalTools({
  phone: '0528250088', clientRef: 'c-1', attachments, fetchFn: portal.fetchFn, env: { BOT_SECRET: SECRET },
});

function rowsWithFiles(n, extra = []) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({ id: i + 1, direction: 'in', created_at: at(60_000 - i), media: [{ type: 'image', id: `img${i}`, state: 'ok', mime: 'image/jpeg', name: `image-${i}.jpg` }] });
  }
  return [...rows, ...extra];
}

test('open_request with the photo sent BEFORE "כן": multipart, signed, attached once and marked with the request', async () => {
  const rows = [
    { id: 1, direction: 'in', created_at: at(120_000), media: [{ type: 'image', id: 'img', state: 'ok', mime: 'image/jpeg', name: 'image-1.jpg' }] },
    { id: 2, direction: 'out', created_at: at(100_000) },
    { id: 3, direction: 'in', created_at: at(1000), text: 'כן', media: null },
  ];
  const saved = new Map();
  const wa = fakeWa({ img: { bytes: JPG } }); // not in the turn cache → downloaded again
  const att = media.turnAttachments(rows, { businessId: 'b', token: async () => 't', download: wa.download, saveMedia: async (id, m) => saved.set(id, m) });
  assert.equal(att.count, 1);
  const portal = fakePortal();
  const tools = toolsWith(portal, att);
  const res = await tools.open_request({ title: 'באנר מבצע', details: 'באנר בדף הבית', site: 'michal.co.il' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.files, { attached: 1, of: 1 });
  const open = portal.calls.find((c) => c.path === '/bot/request');
  assert.equal(open.data.title, 'באנר מבצע');
  assert.equal(open.data.site, 's1');
  assert.equal(open.files.length, 1);
  assert.deepEqual(open.files[0].bytes, JPG);
  assert.equal(open.files[0].name, 'image-1.jpg');
  assert.equal(saved.get(1)[0].request_id, 'REQ-1');
  // The same turn's next call has nothing left to attach.
  await tools.add_to_request({ request_id: 'REQ-1', text: 'ועוד משהו' });
  assert.equal(portal.calls.at(-1).files.length, 0);
  assert.equal(media.pendingMedia(rows).length, 0);
});

test('open_request with a voice note: transcript goes in the request; 7 files → 5 with it, 2 as a note', async () => {
  const voice = { id: 9, direction: 'in', created_at: at(1000), media: [{ type: 'audio', id: 'v', state: 'ok', mime: 'audio/ogg', name: 'audio-1.ogg', transcript: 'צריך לשנות את הטלפון בפוטר' }] };
  const rows = rowsWithFiles(6, [voice]);
  const cache = new Map(rows.map((r) => [r.media[0].id, { bytes: r.media[0].type === 'audio' ? OGG : JPG, mime: r.media[0].mime, name: r.media[0].name }]));
  const att = media.turnAttachments(rows, { cache, saveMedia: async () => {} });
  const portal = fakePortal();
  const res = await toolsWith(portal, att).open_request({ title: 'טלפון בפוטר', details: 'לשנות טלפון' });
  assert.deepEqual(res.files, { attached: 7, of: 7 });
  const [open, note] = portal.calls.filter((c) => c.method === 'POST');
  assert.equal(open.files.length, 5);
  assert.equal(note.path, '/bot/request/REQ-1/note');
  assert.equal(note.files.length, 2);
  // The voice note is the 7th file: its transcript travels with the part it is in.
  assert.equal(open.data.transcript, undefined);
  assert.equal(note.data.text, 'תמלול ההקלטה: צריך לשנות את הטלפון בפוטר');
  assert.ok(rows.every((r) => r.media[0].request_id === 'REQ-1'));
});

test('add_to_request with a voice note: the transcript is part of the note text', async () => {
  const rows = [{ id: 1, direction: 'in', created_at: at(1000), media: [{ type: 'audio', id: 'v', state: 'ok', mime: 'audio/ogg', name: 'audio-1.ogg', transcript: 'גם להחליף את התמונה' }] }];
  const att = media.turnAttachments(rows, { cache: new Map([['v', { bytes: OGG, mime: 'audio/ogg', name: 'audio-1.ogg' }]]) });
  const portal = fakePortal();
  const res = await toolsWith(portal, att).add_to_request({ request_id: 'REQ-7', text: 'הלקוחה שלחה הקלטה' });
  assert.equal(res.ok, true);
  const note = portal.calls.at(-1);
  assert.equal(note.path, '/bot/request/REQ-7/note');
  assert.equal(note.data.text, 'הלקוחה שלחה הקלטה\n\nתמלול ההקלטה: גם להחליף את התמונה');
  assert.equal(note.files[0].type, 'audio/ogg');
});

test('the portal refuses the files → the request still opens without them, and the files stay pending', async () => {
  const rows = rowsWithFiles(1);
  const att = media.turnAttachments(rows, { cache: new Map([['img0', { bytes: JPG, mime: 'image/jpeg', name: 'image-0.jpg' }]]) });
  const portal = fakePortal({ refuseFiles: true });
  const res = await toolsWith(portal, att).open_request({ title: 'x', details: 'y' });
  assert.equal(res.ok, true);
  assert.equal(res.request_id, 'REQ-1');
  assert.deepEqual(res.files, { attached: 0, refused: 'file_type' });
  assert.equal(rows[0].media[0].request_id, undefined);
  assert.equal(att.count, 1);
});

test('no files → plain JSON, as before', async () => {
  const portal = fakePortal();
  const res = await toolsWith(portal, media.turnAttachments([])).open_request({ title: 'x', details: 'y' });
  assert.equal(res.files, undefined);
  assert.equal(portal.calls.at(-1).files.length, 0);
  assert.equal(portal.calls.at(-1).data.title, 'x');
});

test('pendingMedia: only files of the last day', () => {
  const rows = [
    { direction: 'in', created_at: at(2 * 24 * 3600 * 1000), media: [{ id: 'old', state: 'ok' }] },
    { direction: 'in', created_at: at(1000), media: [{ id: 'new', state: 'ok' }] },
  ];
  assert.deepEqual(media.pendingMedia(rows).map((x) => x.m.id), ['new']);
});

// ── the turn ─────────────────────────────────────────────────────────────────

test('answerTurn: the voice note of the burst reaches the agent as text, and its verdict is saved', async () => {
  const rows = [
    { id: 1, direction: 'in', handled: 'client_mode', created_at: at(3000), text: 'היי', media: null },
    { id: 2, direction: 'in', handled: 'client_mode', created_at: at(2000), text: null, message_type: 'audio', media: [{ type: 'audio', id: 'v', voice: true }] },
    { id: 3, direction: 'in', handled: 'client_mode', created_at: at(1000), text: null, message_type: 'image', media: [{ type: 'image', id: 'img' }] },
  ];
  const saved = [];
  const agentCalls = [];
  h._setDbForTest({
    async recentRows() { return rows; },
    async requestOfSent() { return null; },
    async saveMedia(id, m) { saved.push([id, structuredClone(m)]); },
    async saveOut() {},
  });
  const wa = fakeWa({ v: { bytes: OGG }, img: { bytes: JPG } });
  h._setDepsForTest({
    standdown: async () => false,
    shadow: { isShadow: async () => false },
    send: async () => ({ messages: [{ id: 'wamid.X' }] }),
    sendTelegram: async () => true,
    tools: {},
    playbook: { voice: {} },
    media: { token: async () => 't', download: wa.download, transcribe: async () => 'באנר מבצע לדף הבית' },
    agent: async (input) => { agentCalls.push(input); return { reply: 'קיבלתי 🙏' }; },
  });
  const contact = { clients: [{ client_ref: 'c-1', client_name: 'מיכל', contact_name: 'מיכל' }] };
  await h.answerTurn({ businessId: 'biz', from: '972528250088', contact });
  h._setDepsForTest(null);
  assert.equal(agentCalls.length, 1);
  assert.equal(agentCalls[0].message, 'היי\n[הקלטה: "באנר מבצע לדף הבית"]\n[תמונה]');
  assert.equal(agentCalls[0].pending_files, 2);
  assert.deepEqual(saved.map(([id]) => id), [2, 3]);
  assert.equal(saved[0][1][0].transcript, 'באנר מבצע לדף הבית');
});
