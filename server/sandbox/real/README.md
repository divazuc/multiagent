# The real environment: Lizi + Booster + portal, all local (task 5ed5c5ed)

The tester (`sandbox/run.mjs`) and the full server (`sandbox/fullserver/run.mjs`) answer Booster and the portal with
fakes. They missed the bug of 24.12 12:42 because the fake assumed the portal knows every client who paid. Here the
two are the real code instead, from their live branch (`main`), each on its own local database, and Lizi really calls them.

| Part | Runs as | Database | Code |
|---|---|---|---|
| Booster | `next dev` on `127.0.0.1:3061` | its local test DB (`npm run test-db:up`: Supabase in Docker, shared by every Booster worktree) | scratch clone of `divazuc/divaz-booster` |
| Portal | `wrangler dev --local` on `127.0.0.1:3062` | local D1 (the repo's migrations) | scratch clone of `divazuc/portal_divdev` |
| Lizi | `index.js` of this worktree, in the run's process, on `127.0.0.1:3063` | her own Postgres + PostgREST in Docker (`../fullserver/db.mjs`), new each run | this worktree |

The clones live in `LIZI_REAL_DIR` (default: the OS temp folder + `lizi-real`). Use a scratch folder outside every
project, never the projects' own folders. On Diva's machine: `LIZI_REAL_DIR=E:/hq/scratch/lizi-real` (same drive as
the worktrees).

## Start, prove, stop

```
cd server
npm ci                                   # a fresh worktree has no node_modules
set LIZI_REAL_DIR=E:/hq/scratch/lizi-real   (bash: export LIZI_REAL_DIR=…)
node sandbox/real/up.mjs                 # clones (first time), npm ci, test DB, D1 migrations, starts both (~2 min the first time)
node sandbox/real/hi.mjs                 # self-test + "היי" end to end (3–5 min; the first one after `up` compiles Booster's routes) → sandbox/out/real-hi.json
node sandbox/real/down.mjs               # stops what up.mjs started; --db also stops the test DB if no other run uses it
```

`up.mjs --update` fetches the newest `main` of both repos first. Logs: `<LIZI_REAL_DIR>/booster.log`, `portal.log`.
`up.mjs` prints `HQ_REAL PASS · booster <commit> · portal <commit>` once both answer (Booster: `/api/diag/db` says
`127.0.0.1`).

## Secrets

All generated locally on the first `up` (`config.mjs` `secrets()`), kept in `<LIZI_REAL_DIR>/state.json`, and
written only to the clones' gitignored env files (`divaz-booster/.env.local`, `portal_divdev/.dev.vars`). No real
secret is read or copied. The pairs that must match (portal `BOT_SECRET` = Lizi `BOT_SECRET`; portal `BRIDGE_SECRET` =
Booster `PORTAL_BRIDGE_SECRET`; Booster `BOT_LOOKUP_SECRET` = Lizi `BOOSTER_BOT_LOOKUP_SECRET`; Booster
`BOT_WEBHOOK_SECRET` = Lizi's) are set from the same value. Booster gets no key for Telegram, Morning, the model,
Google or mail, so it skips those calls ("not configured").

## What is real, and what is mocked

Real: Lizi ↔ portal (`/bot/*`, signed, with the portal's own rate limits and its timestamp window), Lizi ↔ Booster
(`/api/leads/by-ref`, `/api/bot/*`), Booster → portal (the bridge round, `POST /api/portal-bridge/sync`), Booster →
Lizi (`/booster-webhook`), and all four databases.

Mocked, and why:
- **WhatsApp** (graph.facebook.com): answered in Lizi's process and recorded (`lizi.rec.wa`). A real send would reach a phone.
- **Telegram**: answered in Lizi's process (`lizi.rec.telegram`); Booster has no token and skips it.
- **The model**: answered with "overloaded" (529), so every path that needs it shows its fail-safe. No real key is
  used. A case that needs a real model answer cannot be checked here.
- **Morning**: Booster has no key, so the payment check does not reach it. A payment is seeded as Booster's own
  result (`paid_at` + `payment_settled`, or only the status for a hand mark). The Morning check itself: `pay-detect.mjs`
  (task 55476c78) — a local Morning on `127.0.0.1:3096` answers the document search in the real shape, and while it runs a
  swap point in the scratch clone only (put back at the end) lets `sweepX2Payments` read it on the local DB, through the
  real round (`/api/telegram/engine-check`) and the real `/api/bot/x2/pay-check`.
  The 5-update pack: `pack.mjs` (task aa79bf29) — the same local Morning, a swap point in `x2-addon-pay.ts` (put back
  at the end), and the pack row's payment page set to an `example.com` address for the run (put back to what it was).
- **The bridge round** runs when a case asks (`seed.mjs` `syncPortal()`), not every 2 minutes by a cron. A "portal
  lags behind Booster" case is a change in Booster without a round.
- **Booster's crons** (10-minute round, reminders) do not run by themselves.

## Proof that nothing leaves the machine (in `hi.mjs`, every run)

1. **The socket**: `egress-guard.cjs` is preloaded (`NODE_OPTIONS=--require`) into Booster's `next dev`, the portal's
   `wrangler dev` and Lizi's process. Any TCP connection or DNS lookup to a host that is not this machine is refused
   and logged to `<LIZI_REAL_DIR>/egress.log`. Already seen and refused: wrangler's and Next's version checks
   (`registry.npmjs.org`, `workers.cloudflare.com`). `next/font/google` is answered from `font-mock.cjs`.
2. **Lizi's fetch**: only loopback, plus the three mocked hosts. The self-test checks that the live Booster, the live
   portal, Morning and any other host are refused, and that a raw socket and a DNS lookup are refused.
3. **The OS view** (`netwatch.mjs`): during the whole run, the TCP and UDP tables of Windows for every process of
   the three trees, including the ones the guard cannot see into (workerd, Turbopack, esbuild). Any connection to an
   address outside this machine fails the run.
4. **The portal's source**: its only outside call (Turnstile in `src/login.ts`) sits in a router that is not mounted.
   The run fails if another `fetch(` or `connect(` appears.

## Seeding (`seed.mjs`)

```
node sandbox/real/seed.mjs <status|alias> [--format local|dashed|intl|plus|spaced] [--paid auto|hand|none] [--portal] [--no-sync]
node sandbox/real/seed.mjs --clear
node sandbox/real/seed.mjs --list
```

- Statuses: every express 2.0 status of Booster (`x2_contacted` … `x2_purged`). Aliases: contacted, filling,
  materials, checkout, paid, sketching, sketches, approved (`x2_building`), revisions, live, cancelled, refunded
  (`x2_refund`), deleted (`x2_purged`). No lead at all = `--clear`.
- `--paid auto` (default for a paid status): `paid_at` + `payment_settled`. `--paid hand`: only the status, as Diva's
  hand mark leaves it.
- `--portal`: a Booster client with Diva's phone as its contact plus a portal row, so the bridge round puts the phone
  in the portal's directory. Without it the portal knows only what the round sends for the lead (the personal area
  of a paid lead).
- `--format`: how the phone is stored in Booster (`0528250088`, `052-825-0088`, `972528250088`, `+972528250088`, `052 825 0088`).
- Each seed first clears the last one: our PWTEST rows in Booster (by their marks: `client_ref x2:pwtest-lizi-real:*`,
  clients named `PWTEST lizi-real…`, and the WhatsApp leads the local portal made), and every row of the local portal's
  D1 (that DB belongs to this harness alone, rate limits included). Nothing else in the shared test DB is touched.
- Only phone `0528250088`, only `@example.com`, only PWTEST names.

**The shared test DB**: other Booster worktrees' tests also use `0528250088`. Booster answers by the phone's newest
express lead, and the portal sends no phone that two clients share. `hi.mjs` prints a note when other rows hold the
phone. A case that seeds right before it acts is safe unless another run writes in between.

## Writing a case (for the matrix and the full-path tasks)

```js
import { startLizi } from './lizi.mjs';
import { seedLead, syncPortal, db } from './seed.mjs';
import { d1, portalBot } from './inspect.mjs';
const lizi = await startLizi();                   // after up.mjs
await seedLead({ status: 'x2_sketches_sent', paid: 'hand', portalClient: false });
await lizi.clearGateCache();                      // the gate keeps "not a contact" for a minute
const t = await lizi.turn(lizi.text('היי'));      // → { wa, tg, bo, po, model, logs }: what went out, which calls were made
// the three DBs: db().select('leads', …) · d1('SELECT … FROM x_state') · lizi.psql('select … from x2_sessions')
```

Never move `Date.now` to skip a wait. The portal refuses a signature with a timestamp from the future (401).
Clear the cache, or seed the state you need.

## Found while building it (for the next tasks)

- A start tap after 3 codes in an hour: the portal answers 429. Lizi first sends "הנה הקישור לשאלון … קוד הכניסה מגיע
  אליכם בהודעה הבאה" and then "כבר נשלחו כמה קודים…". The first message promises a code that does not come.
- Lizi's process has no `unhandledRejection` / `uncaughtException` handler (`index.js`). The harness catches one and
  reports it as a failed check.

## The matrix (`matrix.mjs`, task 250f34ac)

Every express status (and "no lead") × nine messages (היי, שאלון, לשלם, השלמתי את התשלום, הסר, a free question, a voice
note, the old start button, a request for the personal area's code), each cell seeded fresh, checked against Diva's
five rules. Run it in batches of 2–3 rows (one Lizi boot per batch, ~13 s a cell), then merge:

```
node sandbox/real/matrix.mjs --rows none,x2_contacted --out part-1     # … one part per batch, under 10 minutes each
node sandbox/real/matrix.mjs --report                                   # → out/matrix.json + out/matrix.md (the rules run again on what was recorded)
```

Per cell: the Booster lead is seeded (paid = `paid_at` + settled), no portal client, one bridge round; Lizi's tables
that were empty at boot are truncated and her in-memory caches emptied through their test seams (the portal's site
state is cached 10 minutes in `x2-menus.js`: a fast reseed otherwise answered with the previous cell's stage). The
client agent's quiet window (6 s, 2 s for a fixed answer; 30 s until 26.12) is 1.5 s here. Not sent: the portal's own sign-in (`/x/login/request` asks Cloudflare
Turnstile — an outside call; the self-test's "unmounted" note covers `login.ts`, but `express/area.ts` uses it too).

## Cases that do not agree, and one full path (`mismatch.mjs`, `path.mjs`, task ce04ac05)

```
node sandbox/real/mismatch.mjs --list                                   # 54 cases in 8 groups
node sandbox/real/mismatch.mjs --groups hand --out part-hand            # one batch, under 10 minutes (~13 s a case)
node sandbox/real/mismatch.mjs --report                                 # → out/mismatch.json + mismatch.md (a case run again replaces the earlier run)
node sandbox/real/path.mjs --variant both                               # first message … cancel inside / after 30 days (~8 min) → out/path-both.json + .md
```

- `mismatch.mjs`: paid by hand, the portal does not know the phone (no round) or knows it as a contact, the portal lags
  (a round, then Booster moves with none), Booster / the portal refused (a refused connection on Lizi's side), an
  x2_sessions row 40 days old or with a confirmed start, two leads on one phone, back after a cancel, the phone stored
  in four other formats. Judged by the matrix's five rules (`matrix.mjs` `judge`), plus: the stage told matches
  Booster's status, and a free question reaches Diva with its own text (not only a generic line).
- `path.mjs`: Diva's own Booster buttons on the real route (`/api/lead-actions/<id>/x2`: paid, sketches_approve,
  site_ready, cancel_refund_done — a local request passes Booster's guard), so Booster → Lizi runs for real. What only
  Morning, the sketch site or Booster's domain step does is written to the lead row (materials_completed_at,
  x2_sketch_host on loopback, x2_live). The one-code-a-minute guard is waited out for real (62 s), never moved.
  Booster's "שולם" opens a client card named after the business (x2-project.ts); `clearSeed` removes it too.
- The shared Booster test DB can be stopped by another worktree in the middle of a run (seen 24.12): the run then ends
  with `fetch failed` on 127.0.0.1:54421. `node scripts/test-db.mjs up` in the Booster clone starts it again (empty).

## The bug of 24.12 12:42, as a permanent test (`paid-by-hand.mjs`, task 26723320)

A lead marked as paid by hand in Booster (status only), the portal does not know the phone: "היי" must not get the welcome,
the old start button must not get a code or the questionnaire. Preconditions are checked first (exit 3 = the harness is not
real enough). `LIZI_SERVER_DIR` (config.mjs `LIZI_CODE`) boots another checkout's `server/` — a scratch worktree of the
commit before the fix (`git worktree add --detach <dir> c1fd019^`, plus a junction of `server/node_modules`):

```
node sandbox/real/paid-by-hand.mjs                                          # current code: 6/6 pass, exit 0
LIZI_SERVER_DIR=<old>/server node sandbox/real/paid-by-hand.mjs --expect-fail   # before c1fd019: 6/6 fail (welcome on "היי", questionnaire link + code on the button), exit 0
```
Only this script honours `LIZI_SERVER_DIR`; matrix / mismatch / path still load the handler's test seams from this worktree.

## A cancel after N days, with real dates on both sides (`refund-days.mjs`, task 315f7bcd)

```
node sandbox/real/refund-days.mjs        # 3 kinds of client × 29 / 30 / 31 / 45 days → out/refund-days.json, exit 1 on a failed cell
```

Booster's `paid_at` and `first_payment_at` are moved back BEFORE the bridge round, so Booster computes the refund date
itself (lead-view.ts, first payment + 30 days) and the portal gets it. Moving only `paid_at` after the payment (as the
full path once did) leaves the portal's date of the payment day: `first_payment_at` wins. 25.12: 12/12 — a full refund
only at 29 days; at 30, 31 and 45 never, nor ever for a client paid by hand whom the portal does not know.

## One round with the real model (`model-round.mjs`, task ef6cb346)

The matrix, the mismatch run and most buttons never reach the model for an express client the portal does not know:
his messages are answered in code (a matrix cell with the real model made 0 calls, 25.12). The client agent answers only
a client whose phone is a Booster client's contact (`portalClient`). `model-round.mjs` seeds that client and sends what
only the model answers: free questions, add-ons, "להמשיך עם האתר", the billing menu and free billing questions, a refund
after 10 / 31 / 45 days, prices, materials while the sketches are in the works, and coming back after a cancel / refund.

```
node --env-file=<the worktree's env file> sandbox/real/model-round.mjs [--cases id,id] [--out name]   # sets REAL_MODEL=on itself
REAL_MODEL=on node --env-file=<the same> sandbox/real/buttons.mjs --cells x2_live:yes --out model-live
```

- `REAL_MODEL=on` (lizi.mjs): the key stays in Lizi's process; the egress guard allows `api.anthropic.com` in that
  process only (`EGRESS_ALLOW`). Booster and the portal never get it.
- Every call is priced (`lib/model-usage.js`) into `<LIZI_REAL_DIR>/model-ledger.json`, across runs. Past
  `REAL_MODEL_BUDGET` dollars (default 3) the model answers "overloaded" again. Delete the ledger for a new round.
- The three add-ons Diva approved (02.12) are written to the local portal after each scene — it has no price list until
  Booster pushes one.
- Judged by code only: an answer; no questionnaire / payment link for a paying client; no cancel without "כן"; no
  invented price (only 99 / 49 / 100 / 349 / 390 / 350 ₪); no internal name or English; "אבדוק עם דיוה" kept (Diva
  really got something); and per case what must or must not be said.
- 25.12: the shared Booster test DB held another worktree's 18 clients and 2 leads on Diva's phone in the middle of a
  run; Booster then answered for their lead (a paying client got the questionnaire reminder). Check before believing an R1.
- `kit.mjs step(name, lizi.turn(…))` sent the message twice until 25.12 (the second one empty): the photo step of
  `seqs.mjs` ("תמונה אחרי 25 שעות") and its old-button step ran with that double message.

## A Booster test DB of this harness alone, and the live stage with the real model (task 5a76afe3)

The shared Booster test DB filled up with another worktree's clients on Diva's phone in the middle of ef6cb346. A run
that must not mix with anyone gets its own scratch folder, its own ports and its own Supabase stack:

```
export LIZI_REAL_DIR=E:/hq/scratch/lizi-real-<name> REAL_OWN_DB=<name> REAL_BOOSTER_PORT=3071 REAL_PORTAL_PORT=3072 REAL_LIZI_PORT=3073 REAL_LIZI_PG_PORT=3074 REAL_LIZI_REST_PORT=3075
node sandbox/real/up.mjs          # its own clones + project booster-test-<name> on 54620–54622 (patched in the scratch clone only)
node sandbox/real/down.mjs --db   # stops the three and that stack (the shared one is never touched)
```
Every later command of the run needs the same `LIZI_REAL_DIR` and ports (not `REAL_OWN_DB`: the clone is already patched).

`buttons.mjs --paid auto` seeds the payment as the Morning check leaves it (Booster then sends the refund date); the
default stays `hand`. With `REAL_MODEL=on` a press waits like `model-round.mjs` (40 s, quiet 2.5 s): 3.5 s left three
model answers out (no reply recorded) and let them leak into the next press.

25.12, x2_live, the portal knows the client, the real model: 74 presses × (hand, auto). Found and fixed: an old "כן,
לבטל ולקבל החזר" tapped while the changes question was open became the changes list (handler.js: a tap is never the
notes or the fix). Left as it is: "מתי החיוב הבא" always goes to Diva — Booster's state has no next charge (date + sum).

## Run again on the branch's final code (task ce04ac05, 25.12, own DB `booster-test-e5a0`)

- `mismatch.mjs`: 54/54. `pdown-live-free` is judged by Diva's [חדש 27] (decisions.md: "ניסיונות אחרי 1, 5 ו-15 דקות"):
  `glitchRetry` runs the three retries of the real `x2-glitch.js` with the portal still down (an explicit `now` to
  `retryGlitches`, Date.now is not moved), and R4 holds only if Diva then gets the line with the client's words.
  `--out` must start with `part-` (the report reads only `part-*.json`).
- `path.mjs`: 42/45. Step 8 now also writes the two `deliverables` rows the sketch site opens (without them Booster
  answers the choice 400 `no_sketch`). Step 15 follows Diva's 23.12 22:06–22:10 rule (live, no open question → the main
  menu). Still failing, a real gap: a paying express client whom the portal does not know (every client after Booster's
  "שולם") — "כמה עולה להוסיף דומיין?" goes to Diva instead of the price list answer, and "כן, לבטל ולקבל החזר" records
  no cancel anywhere (handler.js fails closed: a line to Diva), so Diva's "ההחזר בוצע" in Booster is refused (409
  `no_refund`) and the client never gets the refund-yes message.

## Diva's live lead shape, on the live switches (task c4d8f0a3, 25.12)

`REAL_LEAD_SHAPE=live` makes every paid seed look like Diva's live lead: `later_missing: ['testimonials']`, the 48-hour
clock started 3 days ago and already past, the client card Booster's "שולם" opens (the lead's phone on the card, no
contact) with its project, and a bridge round in every scene (`kit.mjs`), so the portal has the x_state and no contact.
`model-round.mjs --portal no` runs the model round on it. `matrix.mjs` now honours `LIZI_SERVER_DIR` (same seams as the
kit), so a cell can run on an older checkout. The add-on list of the test DB: only the 3 approved rows, a pay link only
on `updates_5` (a placeholder on example.com).

25.12 (ports 3081–3085, own DB `booster-test-e5a0`): matrix 162/162; before payment 45/45 identical to c59e973 word for
word; buttons 1036 presses — the billing menu's "חבילת 5 עדכונים" went to Diva for every phone-only client (fixed:
x2-phone-only.js quotes the pack); the model round 45/45 with **0 model calls**: with client mode off, a paying express
client never reaches the model — every free question is "העברתי לדיוה" and a line to Diva with the words.
Sketch choices in `x2_sketches_sent` / `x2_revisions` answer 400 here: the seed writes no `deliverables` rows (path.mjs does).

## An express client's update request, end to end (`collect.mjs`, task e7436606)

```
node sandbox/real/collect.mjs [--cases one,two,five,six,shorten,together,image,voice,hi,restart,double,quota,short,down,area] [--out name]
```

A live express client in Diva's live shape (`REAL_LEAD_SHAPE=live`), the card named `PWTEST …` (Booster's sorting then uses
its fake model) and the project's express setup as "שולם" leaves it (`agent_setup.express2.lead_id`, 10 requests a month,
agents on). Per step: the exact text and button ids to the client against the approved constants (as `x2Outbound` puts them
on the wire: no "הכל בסדר"), the portal's `requests`, Booster's `client_requests`, Lizi's list row, what reached Diva, and the
reply time (an update ≤ 7 s, a button ≤ 2.5 s; the real quiet windows, no `quietMs`). "Booster's round" is the bridge
(`/api/portal-bridge/sync` with the card: pulls and sorts the request, pushes the area state) and then the 10-minute round
(`/api/telegram/engine-check`: "received" through Lizi, the held choices). A restart is Lizi's memory emptied (her DB stays).
The portal down: a refused connection from Lizi's side. A personal-area request: the row the area's form writes (source `portal`).
A full month: the first request of the case is opened in the chat, then its units in Booster are raised (`useMonth`) —
the month is always 10 (`REQUESTS_PER_MONTH`); a smaller `requests_month` on the project is not what the area pushes.
A repeat tap carries the id of the message it sits under (`wamid.real-<n>`, the mock's ids in order).

26.12 (own DB `booster-test-64bd`, ports 3091–3095, Booster 59a668e, portal a651052): 15 cases, 87/87 steps (an update ≤ 6.2 s — a photo, kept in Booster first; a text ≈ 2.1 s; a button ≤ 2.3 s). The matrix 162/162 and 1036 button presses (the 14 paid cells) word for word as on c831476, the code before this chain. Found and fixed: the
month's quota came from the 10-minute copy of the portal's state (a client whose month filled in between was told "10 left"
and then got Booster's true numbers as a second message) — the confirm reads the state fresh (the portal down: the cached copy, as before); a late repeat tap on "להתחיל"
lost its buttons. `path.mjs` step 16 now opens the request through "בקשת עדכון" and fails unless the portal holds it.

## Run again on the newest code, and the reply times on the real windows (task b4a6dc92, 27.12)

```
REAL_QUIET=on node sandbox/real/path.mjs --variant inside    # the client agent's real quiet windows (no quietMs) → out/path-inside-real-quiet.json + .md
```
`lizi.turn()` returns `firstMs`: from the inbound message to Lizi's first message out (the client's, else Diva's), without
the settle after it. `path.mjs` writes it per step (the "תשובה" column); a step Booster starts (Diva's button) has none.

27.12 (own DB `booster-test-b4a6` on 54820–54822, ports 3091–3095, Booster 59a668e, portal a651052 — the same as
e7436606; Lizi 3788281): path inside 25/25, after 24/24, inside on the real windows 25/25; mismatch 54/54. The path is
25 + 24 since def24b9 (step 16 became 16 / 16b / 16c). The matrix and buttons were not run again: none of the three
codes changed since e7436606 (162/162, 1036 presses).
`mismatch.mjs` reads `out/matrix/welcome.json`, which only a matrix run writes: in a fresh worktree run
`matrix.mjs --rows none --out part-none` first (9 cells, ~2 min).

## Run again against Booster's five fixes (task c5e8a1f7, 27.12)

Own DB `booster-test-b4a6` (54820–54822), ports 3091–3095, Booster fba7693 (with c7a4e1d9, d8f3b260, e2a7c519, f4b1d86c,
a9c3e74f), portal a651052, Lizi d1ba4c8. No Lizi code changed. Every case passed: pay-detect auto 3×7/7 and auto-quiet
3×3/3, materials approve-no-fix 5/5, change nopreview + nosite 22/22, pack menu 14/14, cancel button-inside +
morning-after 26/26, path both 49/49 (after again 24/24), matrix 162/162.

The scripts were changed to Booster's new behaviour, not to hide anything:
- `pay-detect.mjs` auto-quiet: checks the template's two quick replies and taps "מאושר, נצא לדרך" from it (a template
  tap arrives as `type: 'button'` with its payload) — the sketch task must go to the queue.
- `change.mjs`: the scene adds the project's site address in `maint_sites` (Booster 094475c holds "השינוי באוויר"
  without it — one, five and six would now wait); `nopreview` expects nothing to the client and, 30 minutes after the run
  ended (`agent_runs.ended_at` written back, the clock is not moved), ONE line to Diva (a PWTEST lead: a `system_logs` row
  of `express2-request-updates`, flag `no_preview_at`); new `nosite`: live with no address → nothing, one `no_site_at`
  line, and "השינוי באוויר" with the address once it is added.
- `cancel.mjs` step 5c: while the case's lead is in its cancel status, another live express lead (Diva's phone, the
  portal keys x_state by lead) gets its state and then its move pushed by the bridge round; then it is removed from
  Booster and the local portal so Lizi's phone lookup reads the case's lead again.
- `path.mjs`: no hand write of the portal's x_state any more — both of Booster's dates (paid_at, first_payment_at) move
  back before the round, and the move to live writes the `lead_events` row Booster's own flow writes. Without that row
  the portal's last stage after a cancel stayed "בניית האתר" and "היי" after the cancel was told stage 5 (the first run).
