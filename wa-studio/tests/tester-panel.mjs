// Browser check of the tab "בוחן ליזי" (task 0609e34d) at 390px and on a desktop. Prints PASS / FAIL lines.
//
//   npx vite build && node tests/tester-panel.mjs [--shots <dir>] [--chrome <path to chrome.exe>]
//
// Needs `playwright` (npm i --no-save playwright) and server/node_modules. The studio's calls to the agent are
// answered in the browser by the real server code — lib/studio.js tester* ops and lib/lizi-tester.js over a fake
// database, behind the same admin-key check as index.js — so the screen, the ops and the gate are checked together.
import http from 'node:http'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(HERE, '..', 'dist')
const argv = process.argv.slice(2)
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : null)
const SHOTS = opt('--shots')
const KEY = 'test-admin-key'

process.env.SUPABASE_URL = 'http://localhost:0'
process.env.SUPABASE_SERVICE_KEY = 'test-key'
process.env.ADMIN_API_KEY = KEY
const T = await import('../../server/lib/lizi-tester.js')
const { runStudioOp, isAdminOnlyOp } = await import('../../server/lib/studio.js')
const { hasAdminKey } = await import('../../server/lib/auth.js')

// ── fake database: two rounds, the second fixes one case, changes a wording, and leaves one for Diva ──
const msg = (text, buttons = []) => ({ kind: 'text', text, buttons })
const tr = (move, out, diva = []) => ({ move, out, diva })
const runs = [
  { id: 'r1', round: 1, branch: 'claude/hq-0fed8f6c', model: false, cases: 3, passed: 1, failed: 2, not_built: 0, cost_usd: 0, ms: 41000, ran_at: '2026-12-23T20:00:00Z', results: [
    { id: 'x2-1', name: 'פנייה ראשונה מהאתר', row: 'new', pass: false, failures: ['תור 1: מצופה הנוסח'], divaRecs: 0, transcript: [
      tr({ text: 'אשמח להתחיל את השאלון' }, [msg('היי, נעים מאוד! הנה הקישור לשאלון. אפשר גם לכתוב או להקליט הודעה קולית.', ['יאללה, מתחילים', 'יש לי שאלה'])]) ] },
    { id: 'x2-40', name: 'שאלה ספציפית באמצע השאלון', row: 'filling', pass: true, transcript: [
      tr({ text: 'רציתי לשאול על הדומיין' }, [msg('העברתי את השאלה לדיוה.')], ['שאלה מליד: רציתי לשאול על הדומיין']) ] },
    { id: 'x2-74', name: 'ביטול עם החזר', row: 'cancel', pass: true, transcript: [tr({ tap: 'x2m:bill:cancel' }, [msg('לבטל את המנוי?', ['כן, לבטל', 'להישאר'])])] },
  ] },
  { id: 'r2', round: 2, branch: 'claude/hq-0fed8f6c', model: true, cases: 4, passed: 2, failed: 2, not_built: 0, cost_usd: 0.42, ms: 380000, ran_at: '2026-12-24T09:30:00Z', results: [
    { id: 'x2-1', name: 'פנייה ראשונה מהאתר', row: 'new', pass: true, failures: [], transcript: [
      tr({ text: 'אשמח להתחיל את השאלון' }, [msg('היי, נעים מאוד! אני ליזי, מנהלת האתר הווירטואלית של דיוה. מתחילים?', ['יאללה, מתחילים', 'יש לי שאלה'])]),
      tr({ tap: 'x2:start' }, [msg('הנה הקישור לשאלון: https://divazuc.com/express/questionnaire', ['לשלוח קוד חדש']), { kind: 'code', code: '482913' }]) ] },
    { id: 'x2-40', name: 'שאלה ספציפית באמצע השאלון', row: 'filling', pass: false, divaRecs: 1, failures: ['תור 1: אין נוסח קבוע'], questions: [{ step: 1, reply: 'x', reason: 'אין כלל בספר על דומיין' }], transcript: [
      tr({ text: 'רציתי לשאול על הדומיין' }, [msg('העברתי את השאלה לדיוה, והיא תיצור איתכם קשר. תרצו בינתיים להמשיך?', ['כן, להמשיך בתהליך', 'לא, קודם תשובה מדיוה'])], ['שאלה מליד: רציתי לשאול על הדומיין']) ] },
    { id: 'x2-74', name: 'ביטול עם החזר', row: 'cancel', pass: false, divaRecs: 0, failures: ['תור 1: מצופים הכפתורים'], transcript: [tr({ tap: 'x2m:bill:cancel' }, [msg('לבטל את המנוי?', ['כן, לבטל'])])] },
    { id: 'x2-120', name: 'סקיצות מוכנות', row: 'sketches', pass: true, transcript: [tr({ booster: 'x2_sketches_ready' }, [msg('הסקיצות מוכנות!', ['סקיצה 1', 'סקיצה 2', 'סקיצה נוספת ב-99 ₪'])])] },
  ] },
]
const tables = { lizi_test_runs: runs, lizi_test_flags: [] }
let n = 0
function from(name) {
  let op = 'select', payload = null, order = null, limit = null; const filters = []
  const run = () => {
    const t = tables[name]; const match = (r) => filters.every(([k, v, how]) => (how === 'lt' ? r[k] < v : r[k] === v))
    if (op === 'insert') { const row = { id: `f${++n}`, created_at: new Date().toISOString(), ...payload }; t.push(row); return { data: [row], error: null } }
    if (op === 'update') { const hit = t.filter(match); hit.forEach((r) => Object.assign(r, payload)); return { data: hit, error: null } }
    let rows = t.filter(match)
    if (order) rows = [...rows].sort((a, b) => (a[order.k] < b[order.k] ? -1 : 1) * (order.asc ? 1 : -1))
    if (limit) rows = rows.slice(0, limit)
    return { data: rows, error: null }
  }
  const q = {
    select() { return q }, insert(p) { op = 'insert'; payload = p; return q }, update(p) { op = 'update'; payload = p; return q },
    eq(k, v) { filters.push([k, v]); return q }, lt(k, v) { filters.push([k, v, 'lt']); return q },
    order(k, o) { order = { k, asc: o?.ascending !== false }; return q }, limit(x) { limit = x; return q },
    async maybeSingle() { const r = run(); return { data: r.data?.[0] ?? null, error: r.error } },
    then(res, rej) { return Promise.resolve(run()).then(res, rej) },
  }
  return q
}
T._setDbForTest({ from })

// ── static server for dist/ ──
if (!existsSync(path.join(DIST, 'index.html'))) { console.error('FAIL  no dist/ — run npx vite build first'); process.exit(2) }
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png' }
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0])
  let f = path.join(DIST, p === '/' ? 'index.html' : p)
  if (!f.startsWith(DIST) || !existsSync(f)) f = path.join(DIST, 'index.html')
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream' })
  res.end(readFileSync(f))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}`

let failed = 0
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failed++ }

const browser = await chromium.launch(opt('--chrome') ? { executablePath: opt('--chrome') } : {})
let unauth = 0
const CORS = { 'access-control-allow-origin': '*' }
async function session(label, viewport) {
  const ctx = await browser.newContext({ viewport, locale: 'he-IL' })
  await ctx.addInitScript((k) => localStorage.setItem('wa_admin_key', k), KEY)
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(e.message))
  // every call that is not the static page is answered here — nothing leaves the machine (the build may point at the live agent)
  await page.route((u) => !u.href.startsWith(BASE), async (route) => {
    const req = route.request(); const url = new URL(req.url())
    const p = url.pathname.replace(/^\/api\/agent/, '')
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    if (p === '/studio/rpc') {
      const { fn, args } = JSON.parse(req.postData() || '{}')
      const fakeReq = { headers: { authorization: req.headers()['authorization'] ?? '' } }
      if (isAdminOnlyOp(fn) && !hasAdminKey(fakeReq)) { unauth++; return route.fulfill({ status: 401, headers: CORS, json: { ok: false, error: 'unauthorized' } }) }
      if (!isAdminOnlyOp(fn)) return route.fulfill({ headers: CORS, json: { ok: true, result: [] } })
      try { return route.fulfill({ headers: CORS, json: { ok: true, result: (await runStudioOp(fn, args)) ?? null } }) }
      catch (e) { return route.fulfill({ status: e.status ?? 500, headers: CORS, json: { ok: false, error: e.message } }) }
    }
    return route.fulfill({ headers: CORS, json: { ok: true, status: 'ok' } })
  })
  await page.goto(BASE)
  await page.getByRole('button', { name: 'בוחן ליזי' }).click()
  await page.getByTestId('flow-map').waitFor()
  const noScrollX = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && [...document.querySelectorAll('.tester')].every((e) => e.scrollWidth <= e.clientWidth + 1))

  check(await page.locator('.tester').evaluate((e) => getComputedStyle(e).direction === 'rtl'), `${label}: the tab is right to left`)
  check(await page.locator('.tb-node').count() === 12, `${label}: the flow map has the 12 stages of the flowchart`)
  const nodeCls = async (t) => page.locator('.tb-node', { hasText: t }).first().getAttribute('class')
  check((await nodeCls('פנייה ראשונה')).includes('st-fixed'), `${label}: a fixed stage is blue (תוקן)`)
  check((await nodeCls('באמצע השאלון')).includes('st-diva'), `${label}: a stage waiting for Diva is amber`)
  check((await nodeCls('ביטול')).includes('st-fail'), `${label}: a failed stage is red`)
  check((await nodeCls('סקיצות ותיקונים')).includes('st-pass'), `${label}: a passed stage is green`)
  check(await noScrollX(), `${label}: no horizontal scroll on the list`)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `tester-${label}-list.png`), fullPage: true })

  await page.locator('.tb-chip', { hasText: 'נכשל' }).click()
  check(await page.locator('.tb-case').count() === 1, `${label}: the filter "נכשל" shows only the failed conversation`)
  await page.locator('.tb-chip', { hasText: 'הכל' }).click()
  await page.locator('.tb-node', { hasText: 'באמצע השאלון' }).click()
  check(await page.locator('.tb-case').count() === 1, `${label}: a tap on a stage of the map filters the list`)
  await page.locator('.tb-node', { hasText: 'באמצע השאלון' }).click()

  await page.locator('.tb-case', { hasText: 'x2-1' }).first().click()
  await page.getByTestId('conversation').waitFor()
  if (label === 'mobile') {
    check(await page.locator('.tb-list').isHidden(), `${label}: the conversation opens full width`)
    check(await page.locator('.tb-back').isVisible(), `${label}: a way back to the list`)
    await page.getByRole('button', { name: 'זה מול זה' }).click()
  }
  check(await page.locator('.tb-ch-after mark.tb-add').count() > 0, `${label}: after — the changed words are marked green`)
  check(await page.locator('.tb-ch-before mark.tb-del').count() > 0, `${label}: before — the removed words are marked red`)
  check(await page.locator('.tb-ch-label', { hasText: 'חדש' }).count() > 0, `${label}: a new message is labeled "חדש"`)
  check(await page.locator('.tb-btn', { hasText: 'יאללה, מתחילים' }).count() > 0, `${label}: Lizi's buttons are shown under the message`)
  check(await noScrollX(), `${label}: no horizontal scroll in the conversation`)

  await page.getByTestId('flag-btn').first().click()
  await page.locator('[data-testid=flag-form] textarea').first().fill(`נוסח רצוי ${label}`)
  await page.locator('[data-testid=flag-form] textarea').nth(1).fill('הערה')
  await page.getByRole('button', { name: 'שמירת הפלג' }).click()
  const mine = page.getByTestId('flag').filter({ hasText: `נוסח רצוי ${label}` })
  await mine.waitFor()
  const saved = tables.lizi_test_flags.find((f) => f.expected === `נוסח רצוי ${label}`)
  check(!!saved && saved.status === 'open' && saved.case_id === 'x2-1' && saved.turn === 1, `${label}: the flag is saved on that message, status open`)
  await mine.locator('select').selectOption('approved')
  await page.waitForFunction((t) => [...document.querySelectorAll('[data-testid=flag]')].some((e) => e.textContent.includes(t) && e.className.includes('approved')), `נוסח רצוי ${label}`)
  check(saved?.status === 'approved', `${label}: the flag status changes to "אושר לתיקון"`)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `tester-${label}-conversation.png`), fullPage: true })
  check(!errors.length, `${label}: no console errors${errors.length ? ` (${errors.slice(0, 2).join(' | ')})` : ''}`)
  await ctx.close()
}

try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  await session('mobile', { width: 390, height: 844 })
  await session('desktop', { width: 1366, height: 900 })
  check(unauth === 0, 'every tester call carried the admin key')
  check(!hasAdminKey({ headers: {} }), 'without the admin key the tester ops are refused')
} catch (e) {
  check(false, `run: ${e.message.split('\n')[0]}`)
} finally {
  await browser.close(); server.close()
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS')
process.exit(failed ? 1 : 0)
