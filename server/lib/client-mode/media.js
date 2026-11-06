// Client-mode media (spec 2026-11-05 §6.2, stage 4): photos, files and voice
// notes a client sends go with the request, the way Diva would keep them.
//
//   At turn time (handler.js), every new media item of the burst is fetched
//   from WhatsApp once (pattern: lib/payment-proof.js) and checked like the
//   portal checks it (lib portal_divdev src/requests.ts botFileOk: first bytes
//   decide the type, up to 16MB). A voice note is transcribed (Cloudflare
//   Workers AI Whisper) and the transcript is stored on the row, so the agent
//   reads it as text and it goes to the request.
//   The verdict is stored on the row's media item: state ok | too_large |
//   file_type | failed, plus size / name / transcript. A file over 16MB is
//   never downloaded: the agent asks for a link instead.
//
//   Attaching: every 'ok' item not yet attached is pending. The first
//   open_request / add_to_request of a turn sends the pending files with it
//   (portal-tools.js), in parts of at most 5 files / 30MB, and marks them with
//   the request id. A photo sent before "כן" on the summary is attached when
//   the request opens.
//
// Never throws to the caller: a failed download or transcription is a state,
// and the turn goes on.

export const MAX_FILES = 5;                    // portal: per call
export const MAX_FILE_BYTES = 16 * 1024 * 1024; // portal: BOT_MAX_FILE_BYTES
export const MAX_PART_BYTES = 30 * 1024 * 1024; // portal: 32MB per call, with room for the form
export const WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';
const GRAPH_API = 'https://graph.facebook.com/v21.0';
const SKIP_TYPES = new Set(['sticker', 'reaction', 'location', 'contacts']);

// ── the portal's file check, mirrored (so one bad file never sinks a request) ─
const EXT = {
  'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'video/mp4': 'mp4',
};
const startsWith = (b, sig, at = 0) => sig.every((x, i) => b[at + i] === x);
export function sniff(b) {
  if (!b || b.length < 4) return null;
  if (startsWith(b, [0x4f, 0x67, 0x67, 0x53])) return 'audio/ogg';
  if (startsWith(b, [0x66, 0x74, 0x79, 0x70], 4)) return startsWith(b, [0x4d, 0x34, 0x41], 8) ? 'audio/mp4' : 'video/mp4';
  if (startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  if (startsWith(b, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'application/msword';
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return null;
}

const NAME_HE = { image: 'תמונה', audio: 'הקלטה', video: 'וידאו', document: 'קובץ' };
export function fileName(m, mime, n) {
  const base = String(m.filename ?? '').replace(/[\u0000-\u001f/\\]/g, '').trim().replace(/\.[^.]*$/, '').slice(-100)
    || `${m.type ?? 'file'}-${n}`;
  return `${base}.${EXT[mime] ?? 'bin'}`;
}

// ── real WhatsApp + Cloudflare calls (seams in tests) ────────────────────────

// Two hops like payment-proof.js, but the size is checked before the binary is
// fetched: a 90MB video is never pulled into memory.
export async function downloadMetaMediaReal(mediaId, token, { fetchFn = fetch, maxBytes = MAX_FILE_BYTES } = {}) {
  const metaRes = await fetchFn(`${GRAPH_API}/${mediaId}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!metaRes.ok) throw new Error(`media metadata fetch failed: ${metaRes.status}`);
  const meta = await metaRes.json();
  if (!meta?.url) throw new Error('media metadata missing url');
  const size = Number(meta.file_size ?? 0);
  if (size > maxBytes) return { too_large: true, size, mime: meta.mime_type ?? null };
  const fileRes = await fetchFn(meta.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!fileRes.ok) throw new Error(`media download failed: ${fileRes.status}`);
  const bytes = Buffer.from(await fileRes.arrayBuffer());
  if (bytes.length > maxBytes) return { too_large: true, size: bytes.length, mime: meta.mime_type ?? null };
  return { bytes, size: bytes.length, mime: meta.mime_type ?? null };
}

// Voice notes up to 5 minutes (decisions 06.11 §6). WhatsApp gives no duration,
// so it is read from the file: an Ogg/Opus voice note's last page holds its
// length in 48kHz samples. Anything else (m4a): by size, ~64kbps.
export const MAX_VOICE_SECONDS = 5 * 60;
const M4A_BYTES_PER_SECOND = 8000;

export function oggSeconds(bytes) {
  const b = Buffer.from(bytes ?? []);
  const at = b.lastIndexOf(Buffer.from('OggS'));
  if (at < 0 || at + 14 > b.length) return null;
  const samples = Number(b.readBigInt64LE(at + 6)); // -1 = no position on that page
  return samples > 0 ? samples / 48_000 : null;
}

export function isLongVoice(bytes, mime) {
  const secs = mime === 'audio/ogg' ? oggSeconds(bytes) : null;
  if (secs != null) return secs > MAX_VOICE_SECONDS;
  return (bytes?.length ?? 0) > MAX_VOICE_SECONDS * M4A_BYTES_PER_SECOND;
}

// null when transcription is not configured (CF_ACCOUNT_ID / CF_AI_TOKEN):
// the voice note is still attached, just without a transcript.
export async function transcribeReal(bytes, { fetchFn = fetch, env = process.env } = {}) {
  const account = env.CF_ACCOUNT_ID;
  const token = env.CF_AI_TOKEN;
  if (!account || !token) return null;
  const res = await fetchFn(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${WHISPER_MODEL}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ audio: Buffer.from(bytes).toString('base64'), language: 'he', vad_filter: true }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`whisper ${res.status}`);
  const data = await res.json();
  return String(data?.result?.text ?? '').trim() || null;
}

export async function waTokenReal(businessId) {
  const { supabase } = await import('../supabase.js');
  const { data } = await supabase.from('businesses').select('wa_access_token').eq('id', businessId).maybeSingle();
  return data?.wa_access_token ?? process.env.WHATSAPP_ACCESS_TOKEN ?? null;
}

// ── turn time ────────────────────────────────────────────────────────────────

const mediaOf = (rows) => rows.filter((r) => r.direction === 'in' && Array.isArray(r.media))
  .flatMap((r) => r.media.map((m) => ({ row: r, m })));

// Checks (and transcribes) the media of `rows` that were not checked yet.
// Saves the verdict on each row; returns a cache media id → { bytes, mime, name }
// so attaching in the same turn does not download again.
export async function prepareMedia(rows, { businessId, saveMedia, download = downloadMetaMediaReal, transcribe = transcribeReal, token = waTokenReal } = {}) {
  const cache = new Map();
  const fresh = mediaOf(rows).filter(({ m }) => !m.state && m.id);
  if (!fresh.length) return cache;
  let wa = null;
  try { wa = await token(businessId); } catch (e) { console.error('[client-media] token lookup failed:', e.message); }

  const changed = new Set();
  let n = 0;
  for (const { row, m } of fresh) {
    n++;
    changed.add(row);
    if (SKIP_TYPES.has(m.type)) { m.state = 'skipped'; continue; }
    if (!wa) { m.state = 'failed'; continue; }
    try {
      const got = await download(m.id, wa);
      m.size = got.size ?? null;
      if (got.too_large) { m.state = 'too_large'; continue; }
      const mime = sniff(got.bytes);
      if (!mime) { m.state = 'file_type'; continue; }
      m.state = 'ok';
      m.mime = mime;
      m.name = fileName(m, mime, n);
      cache.set(m.id, { bytes: got.bytes, mime, name: m.name });
      if (m.type === 'audio' && isLongVoice(got.bytes, mime)) {
        m.too_long = true; // still attached, not transcribed: Lizi asks for it shorter
      } else if (m.type === 'audio') {
        try { m.transcript = await transcribe(got.bytes); } catch (e) {
          console.error('[client-media] transcription failed:', e.message);
          m.transcript = null;
        }
      }
    } catch (e) {
      console.error('[client-media] download failed:', e.message);
      m.state = 'failed';
    }
  }
  for (const row of changed) {
    if (row.id == null || !saveMedia) continue;
    await saveMedia(row.id, row.media).catch((e) => console.error('[client-media] saving media state failed:', e.message));
  }
  return cache;
}

// What the agent (and the history) reads for one media item.
export function mediaLabel(m) {
  const kind = NAME_HE[m.type] ?? 'קובץ';
  const what = m.type === 'document' && m.filename ? `${kind} ${m.filename}` : kind;
  if (m.type === 'audio' && m.too_long) return `[${what} · ארוכה מ-5 דקות]`;
  if (m.type === 'audio' && m.transcript) return `[${what}: "${m.transcript}"]`;
  const note = {
    too_large: 'גדול מדי לצירוף (עד 16MB), צריך לבקש קישור',
    file_type: 'סוג קובץ שאי אפשר לצרף, צריך לבקש קישור או PDF/תמונה',
    failed: 'לא נקלט, צריך לבקש לשלוח שוב',
  }[m.state];
  const caption = m.caption ? `: ${m.caption}` : '';
  return `[${what}${caption}${note ? ` · ${note}` : ''}]`;
}

// Files that can go to a request and did not go yet, oldest first. Only of the
// last day: a photo from last week's chat never lands on today's request.
export const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export function pendingMedia(rows, now = Date.now()) {
  return mediaOf(rows).filter(({ row, m }) => m.state === 'ok' && !m.request_id
    && now - new Date(row.created_at ?? now).getTime() <= PENDING_MAX_AGE_MS);
}

// The attachments of one turn, for portal-tools.js: take() hands the pending
// files once (later calls of the same turn get nothing), done(requestId)
// marks them attached on their rows.
export function turnAttachments(rows, { cache = new Map(), saveMedia, download = downloadMetaMediaReal, token = waTokenReal, businessId, now = Date.now() } = {}) {
  let items = pendingMedia(rows, now);
  let taken = null;
  return {
    get count() { return items.length; },
    async take() {
      if (!items.length) return null;
      taken = items;
      items = [];
      let wa;
      const files = [];
      for (const { m } of taken) {
        let f = cache.get(m.id);
        if (!f) {
          try {
            wa ??= await token(businessId);
            const got = await download(m.id, wa);
            if (got.too_large || sniff(got.bytes) !== m.mime) continue;
            f = { bytes: got.bytes, mime: m.mime, name: m.name };
          } catch (e) { console.error('[client-media] re-download failed:', e.message); continue; }
        }
        files.push({ ...f, transcript: m.transcript ?? null });
      }
      return files;
    },
    async done(requestId) {
      if (!taken) return;
      const rowsTouched = new Set();
      for (const { row, m } of taken) { m.request_id = requestId; rowsTouched.add(row); }
      taken = null;
      for (const row of rowsTouched) {
        if (row.id == null || !saveMedia) continue;
        await saveMedia(row.id, row.media).catch((e) => console.error('[client-media] marking attached failed:', e.message));
      }
    },
    // A failed call: the files stay pending for the next one.
    putBack() { if (taken) { items = [...taken, ...items]; taken = null; } },
  };
}

// Parts of at most MAX_FILES files and MAX_PART_BYTES bytes.
export function partsOf(files) {
  const parts = [];
  let cur = [];
  let bytes = 0;
  for (const f of files) {
    if (cur.length && (cur.length >= MAX_FILES || bytes + f.bytes.length > MAX_PART_BYTES)) { parts.push(cur); cur = []; bytes = 0; }
    cur.push(f);
    bytes += f.bytes.length;
  }
  if (cur.length) parts.push(cur);
  return parts;
}
