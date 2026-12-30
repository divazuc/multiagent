// The tab "בוחן ליזי" (spec 2026-12-23 lizi-tester-sandbox §6, task 0609e34d): the tester's rounds, a flow map by the
// approved panel flowchart (passed · fixed · failed · waiting for Diva), the conversations with their result and
// filters, a WhatsApp-like view with buttons — before / after against the round before, the changed words marked —
// and a flag on one message ("מה היה צריך לענות" + a note, status open · approved · rejected · fixed).
// Data: server/lib/lizi-tester.js through the tester* ops (admin key only).
import { useState, useEffect, useCallback, useMemo } from 'react'
import { rpc } from '../lib/supabase.js'

export const STATUS = {
  pass:  { label: 'עבר', cls: 'st-pass' },
  fixed: { label: 'תוקן', cls: 'st-fixed' },
  fail:  { label: 'נכשל', cls: 'st-fail' },
  diva:  { label: 'מחכה לדיוה', cls: 'st-diva' },
  skip:  { label: 'לא רץ', cls: 'st-none' },
  none:  { label: 'אין מקרים', cls: 'st-none' },
}
const FLAG = { open: 'פתוח', approved: 'אושר לתיקון', rejected: 'נדחה', fixed: 'תוקן' }
const CHANGE = { changed: 'השתנה', added: 'חדש', removed: 'ירד' }

const when = (iso) => { try { return new Date(iso).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch { return iso } }
const moveText = (m) => !m ? '' : m.text ?? (m.tap ? `[${m.tap}]` : m.voice ? `[הקלטה] ${typeof m.voice === 'string' ? m.voice : ''}` : m.image ? '[תמונה]' : m.booster ? `[בוסטר: ${m.booster}]` : m.tick ? '[עבר זמן]' : '')
const outText = (o) => o?.text ?? (o?.code ? `קוד ${o.code}` : o?.kind ?? '')

function Badge({ status }) {
  const s = STATUS[status] ?? STATUS.none
  return <span className={`tb-badge ${s.cls}`}>{s.label}</span>
}

function FlowMap({ flow, active, onPick }) {
  return (
    <div className="tb-flow" data-testid="flow-map">
      {flow.map(g => (
        <div key={g.title} className="tb-flow-group">
          <div className="tb-flow-title">{g.title}</div>
          <div className="tb-flow-nodes">
            {g.nodes.map((n, i) => (
              <span key={n.key} className="tb-flow-step">
                <button
                  className={`tb-node ${STATUS[n.status]?.cls ?? 'st-none'} ${active === n.key ? 'active' : ''}`}
                  onClick={() => onPick(active === n.key ? null : n.key)}
                  disabled={!n.total}
                  title={`${n.title}: ${n.pass} עברו · ${n.fixed} תוקנו · ${n.fail} נכשלו · ${n.diva} מחכים לדיוה`}
                >
                  <span className="tb-node-title">{n.title}</span>
                  <span className="tb-node-n">{n.total ? `${n.pass + n.fixed}/${n.total}` : '—'}</span>
                </button>
                {i < g.nodes.length - 1 && <span className="tb-arrow" aria-hidden>←</span>}
              </span>
            ))}
          </div>
        </div>
      ))}
      <div className="tb-legend">
        {['pass', 'fixed', 'fail', 'diva'].map(k => <span key={k}><i className={`tb-dot ${STATUS[k].cls}`} />{STATUS[k].label}</span>)}
      </div>
    </div>
  )
}

function DiffText({ segs, side }) {
  return segs.map((s, i) => s.op === 'same'
    ? <span key={i}>{s.t}</span>
    : <mark key={i} className={side === 'after' ? 'tb-add' : 'tb-del'}>{s.t}</mark>)
}

function Bubble({ o, diff, side, change, buttonsChanged, other, children }) {
  const otherButtons = new Set(other?.buttons ?? [])
  return (
    <div className={`tb-lz ${change && change !== 'same' ? `tb-ch tb-ch-${side}` : ''}`}>
      {change && change !== 'same' && <span className="tb-ch-label">{CHANGE[change]}</span>}
      <div className="tb-lz-text">{diff ? <DiffText segs={side === 'after' ? diff.after : diff.before} side={side} /> : outText(o)}</div>
      {o?.buttons?.length > 0 && (
        <div className="tb-btns">
          {o.buttons.map((b, i) => (
            <span key={i} className={`tb-btn ${buttonsChanged && !otherButtons.has(b) ? (side === 'after' ? 'tb-add' : 'tb-del') : ''}`}>{b}</span>
          ))}
        </div>
      )}
      {children}
    </div>
  )
}

function FlagForm({ flag, onSave, onCancel }) {
  const [expected, setExpected] = useState(flag?.expected ?? '')
  const [note, setNote] = useState(flag?.note ?? '')
  const [saving, setSaving] = useState(false)
  return (
    <div className="tb-flag-form" data-testid="flag-form">
      <label>מה היה צריך לענות
        <textarea value={expected} onChange={e => setExpected(e.target.value)} rows={3} />
      </label>
      <label>הערה
        <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} />
      </label>
      <div className="tb-row">
        <button className="tb-primary" disabled={saving || (!expected.trim() && !note.trim())}
          onClick={async () => { setSaving(true); try { await onSave({ expected, note }) } finally { setSaving(false) } }}>
          {saving ? 'שומר…' : 'שמירת הפלג'}
        </button>
        <button className="tb-ghost" onClick={onCancel}>ביטול</button>
      </div>
    </div>
  )
}

function FlagView({ flag, onStatus, onEdit }) {
  return (
    <div className={`tb-flag tb-flag-${flag.status}`} data-testid="flag">
      <div className="tb-row tb-flag-head">
        <b>פלג 🚩</b>
        <select value={flag.status} onChange={e => onStatus(flag.id, e.target.value)} aria-label="סטטוס הפלג">
          {Object.entries(FLAG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="tb-link" onClick={onEdit}>עריכה</button>
      </div>
      {flag.expected && <div><small>מה היה צריך לענות:</small> {flag.expected}</div>}
      {flag.note && <div><small>הערה:</small> {flag.note}</div>}
    </div>
  )
}

function Conversation({ runId, caseId, onBack, onFlagsChanged }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState(null)
  const [mode, setMode] = useState(() => (window.innerWidth > 900 ? 'both' : 'after'))
  const [editing, setEditing] = useState(null) // "turn:msg"

  const load = useCallback(async () => {
    try { setErr(null); setData(await rpc('testerCase', runId, caseId)) } catch (e) { setErr(e.message) }
  }, [runId, caseId])
  useEffect(() => { setData(null); setEditing(null); load() }, [load])

  if (err) return <div className="tb-conv"><button className="tb-ghost tb-back" onClick={onBack}>חזרה לרשימה</button><div className="tb-error">{err}</div></div>
  if (!data) return <div className="tb-conv"><div className="tb-muted">טוען…</div></div>

  const view = data.hasBefore ? mode : 'after'
  const sides = view === 'both' ? ['before', 'after'] : [view]
  const flagsAt = (turn, msg) => data.flags.filter(f => f.turn === turn && f.msg === msg)

  async function saveFlag(turn, msg, said, fields, id) {
    await rpc('testerSaveFlag', id ? { id, ...fields } : { run_id: runId, case_id: caseId, turn, msg, said, ...fields })
    setEditing(null); await load(); onFlagsChanged()
  }
  async function setStatus(id, status) {
    await rpc('testerSetFlagStatus', id, status); await load(); onFlagsChanged()
  }

  return (
    <div className="tb-conv" data-testid="conversation">
      <div className="tb-conv-head">
        <button className="tb-ghost tb-back" onClick={onBack}>חזרה לרשימה</button>
        <div className="tb-conv-title"><b>{data.case.id}</b> {data.case.name}</div>
        <Badge status={data.case.status} />
      </div>
      {data.hasBefore
        ? (
          <div className="tb-seg" role="tablist">
            {[['before', `לפני (סבב ${data.beforeRun.round})`], ['after', 'אחרי'], ['both', 'זה מול זה']].map(([k, v]) => (
              <button key={k} className={view === k ? 'active' : ''} onClick={() => setMode(k)}>{v}</button>
            ))}
          </div>
        )
        : <div className="tb-muted">אין סבב קודם עם השיחה הזו — מוצג רק הסבב הזה.</div>}
      {(data.case.failures.length > 0 || data.case.questions.length > 0) && (
        <ul className="tb-fails">
          {data.case.failures.map((f, i) => <li key={i}>{f}</li>)}
          {data.case.questions.map((q, i) => <li key={`q${i}`} className="tb-q">שאלה לדיוה, תור {q.step}: {q.reason}</li>)}
        </ul>
      )}
      <div className={`tb-chat ${sides.length === 2 ? 'tb-two' : ''}`}>
        {sides.length === 2 && <><div className="tb-col-title">לפני · סבב {data.beforeRun.round}</div><div className="tb-col-title">אחרי</div></>}
        {data.turns.map(t => sides.map(side => {
          const move = side === 'before' ? t.moveBefore : t.move
          const shown = t.msgs.filter(m => (side === 'before' ? m.before : m.after))
          const diva = side === 'before' ? t.diva.before : t.diva.after
          return (
            <div key={`${t.turn}-${side}`} className="tb-turn" data-turn={t.turn}>
              {move && moveText(move) && <div className="tb-me">{moveText(move)}</div>}
              {shown.length === 0 && !diva.length && <div className="tb-silent">(ליזי לא ענתה)</div>}
              {t.msgs.map((m, k) => {
                const o = side === 'before' ? m.before : m.after
                if (!o) return null
                const key = `${t.turn}:${k}`
                const flags = side === 'after' ? flagsAt(t.turn, k) : []
                return (
                  <Bubble key={k} o={o} side={side} change={data.hasBefore ? m.change : null} diff={m.diff}
                    buttonsChanged={m.buttonsChanged} other={side === 'after' ? m.before : m.after}>
                    {side === 'after' && (
                      <>
                        {flags.map(f => editing === `e:${f.id}`
                          ? <FlagForm key={f.id} flag={f} onCancel={() => setEditing(null)} onSave={fields => saveFlag(t.turn, k, null, fields, f.id)} />
                          : <FlagView key={f.id} flag={f} onStatus={setStatus} onEdit={() => setEditing(`e:${f.id}`)} />)}
                        {editing === key
                          ? <FlagForm onCancel={() => setEditing(null)} onSave={fields => saveFlag(t.turn, k, outText(o), fields)} />
                          : <button className="tb-flag-btn" onClick={() => setEditing(key)} data-testid="flag-btn">פלג 🚩</button>}
                      </>
                    )}
                  </Bubble>
                )
              })}
              {diva.map((d, i) => <div key={i} className={`tb-diva ${t.diva.changed ? 'tb-ch' : ''}`}>לדיוה: {d}</div>)}
            </div>
          )
        }))}
      </div>
    </div>
  )
}

export default function TesterPanel() {
  const [runs, setRuns] = useState(null)
  const [ready, setReady] = useState(true)
  const [runId, setRunId] = useState(null)
  const [run, setRun] = useState(null)
  const [err, setErr] = useState(null)
  const [status, setStatus] = useState('all')
  const [row, setRow] = useState(null)
  const [q, setQ] = useState('')
  const [hideVariants, setHideVariants] = useState(false)
  const [caseId, setCaseId] = useState(null)

  useEffect(() => {
    rpc('testerRuns').then(r => {
      setReady(r.ready); setRuns(r.runs)
      if (r.runs.length) setRunId(r.runs[0].id)
    }).catch(e => setErr(e.message))
  }, [])

  const loadRun = useCallback(async () => {
    if (!runId) return
    try { setErr(null); setRun(await rpc('testerRun', runId)) } catch (e) { setErr(e.message) }
  }, [runId])
  useEffect(() => { setRun(null); setCaseId(null); loadRun() }, [loadRun])

  const cases = useMemo(() => (run?.cases ?? []).filter(c =>
    (status === 'all' || (status === 'flagged' ? c.flags > 0 : status === 'changed' ? c.changed > 0 : c.status === status)) &&
    (!row || c.row === row) && (!hideVariants || !c.variantOf) &&
    (!q.trim() || `${c.id} ${c.name}`.includes(q.trim()))
  ), [run, status, row, q, hideVariants])

  const counts = useMemo(() => {
    const n = { all: run?.cases.length ?? 0, pass: 0, fixed: 0, fail: 0, diva: 0, changed: 0, flagged: 0 }
    for (const c of run?.cases ?? []) { if (n[c.status] !== undefined) n[c.status]++; if (c.changed > 0) n.changed++; if (c.flags > 0) n.flagged++ }
    return n
  }, [run])

  if (err && !run) return <div className="tester"><div className="tb-error">{err}</div></div>
  if (!runs) return <div className="tester"><div className="tb-muted">טוען…</div></div>
  if (!ready) return (
    <div className="tester"><div className="tb-empty">
      <h3>בוחן ליזי</h3>
      <p>הטבלאות של הבוחן עוד לא נוצרו במסד. אחרי שקובץ המסד ירוץ, כל סבב של הבוחן יופיע כאן.</p>
    </div></div>
  )
  if (!runs.length) return <div className="tester"><div className="tb-empty"><h3>בוחן ליזי</h3><p>עוד לא הועלה אף סבב.</p></div></div>

  return (
    <div className={`tester ${caseId ? 'has-case' : ''}`} data-testid="tester">
      <div className="tb-top">
        <h3>בוחן ליזי</h3>
        <select value={runId ?? ''} onChange={e => setRunId(e.target.value)} aria-label="סבב">
          {runs.map(r => <option key={r.id} value={r.id}>סבב {r.round} · {when(r.ran_at)} · {r.passed}/{r.cases}{r.branch ? ` · ${r.branch}` : ''}</option>)}
        </select>
        {run && (
          <span className="tb-muted">
            {run.run.model ? 'עם המודל' : 'בלי מודל'} · ${Number(run.run.cost_usd).toFixed(2)} · {Math.round(run.run.ms / 1000)} שניות
            {run.before ? ` · לפני: סבב ${run.before.round} (${when(run.before.ran_at)})` : ' · אין סבב קודם'}
          </span>
        )}
      </div>
      {!run ? <div className="tb-muted">טוען…</div> : (
        <>
          <FlowMap flow={run.flow} active={row} onPick={setRow} />
          <div className="tb-body">
            <div className="tb-list">
              <div className="tb-filters">
                {[['all', 'הכל'], ['fail', 'נכשל'], ['diva', 'מחכה לדיוה'], ['fixed', 'תוקן'], ['pass', 'עבר'], ['changed', 'השתנו'], ['flagged', 'עם פלג']].map(([k, v]) => (
                  <button key={k} className={`tb-chip ${status === k ? 'active' : ''}`} onClick={() => setStatus(k)}>{v} {counts[k]}</button>
                ))}
              </div>
              <div className="tb-row">
                <input className="tb-search" placeholder="חיפוש לפי מספר או שם" value={q} onChange={e => setQ(e.target.value)} />
                <label className="tb-check"><input type="checkbox" checked={hideVariants} onChange={e => setHideVariants(e.target.checked)} />בלי ניסוחים</label>
              </div>
              {row && <div className="tb-muted">מסונן לפי שלב · <button className="tb-link" onClick={() => setRow(null)}>להסיר</button></div>}
              <div className="tb-cases" data-testid="case-list">
                {cases.map(c => (
                  <button key={c.id} className={`tb-case ${caseId === c.id ? 'active' : ''}`} onClick={() => setCaseId(c.id)}>
                    <Badge status={c.status} />
                    <span className="tb-case-name"><b>{c.id}</b> {c.name}</span>
                    <span className="tb-case-meta">
                      {c.changed > 0 && <span className="tb-tag">השתנו {c.changed}</span>}
                      {c.flags > 0 && <span className="tb-tag">🚩 {c.flags}</span>}
                    </span>
                  </button>
                ))}
                {!cases.length && <div className="tb-muted">אין שיחות שמתאימות לסינון.</div>}
              </div>
            </div>
            {caseId
              ? <Conversation runId={runId} caseId={caseId} onBack={() => setCaseId(null)} onFlagsChanged={loadRun} />
              : <div className="tb-conv tb-conv-empty"><div className="tb-muted">בחרי שיחה מהרשימה.</div></div>}
          </div>
        </>
      )}
    </div>
  )
}
