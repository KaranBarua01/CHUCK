# Chuck 3.9.98.5 - Phase 1 Final Live Repair / Freeze Candidate

This bounded successor to 3.9.98.25 fixes the remaining live acceptance failures: conversation-scoped Mapping Admin state, the SDR email -> ATL -> TL continuation, role-deictic ownership follow-ups, and terminal-first bounded Slack diagnostics. Existing D1/QFR business semantics remain unchanged. Buttons and Phase 2 remain out of scope.

See `DEPLOY-3.9.98.5.md` and `PHASE1-FREEZE-3.9.98.5.md`.

---

# Chuck 3.9.98.25 - Phase 1 Final Repair / Freeze Candidate

This bounded successor to 3.9.98 fixes the final live conversational failures found in Slack channel and personal-DM acceptance: show-rate routing, subtype corrections such as `actually only RFQs`, account-preserving ownership follow-ups, Slack-owner rendering, compact response transforms, bounded detailed diagnostics, Mapping Admin email continuation, and missing/unmapped SDR scope. The Add SDR flow asks for work email when needed, then ATL, then TL before the existing authenticated write step. Button behavior is intentionally unchanged and tested separately.

See `DEPLOY-3.9.98.25.md` and `PHASE1-FREEZE-3.9.98.25.md`.

---

# Chuck 3.9.97-ph1p0.7 — D1 Operational Analytics

This release makes `CHUCK_DATA_DB` the operational read authority for normal Chuck analytics. QFR remains the ingestion/diagnostic source used by explicit `qfr refresh`/health flows, while normal QBO counts, outcomes, ratings, slot analysis, account/person analytics, exact Response-ID lookup, evidence pagination and grouped replay read D1 instead of rebuilding the large QFR Truth snapshot.

Planning now uses a lightweight D1 directory snapshot; analytical execution loads only plan-scoped `qbo_records` candidates; exact evidence reads only the requested IDs. Existing deterministic calculation/status semantics remain in place over the narrowed D1 records. The release also pins `CHUCK_DATA_DB -> injcoedb` in `wrangler.jsonc` so local Wrangler deploys preserve the binding. No D1 schema or index migration is included. See `DEPLOY-3.9.97-ph1p0.7.md`.

---

# Chuck 3.9.97-ph1p0.6 — QFR -> D1 Record Sync

This release adds D1 synchronization to explicit `qfr refresh`: current Meeting/NDA/RFQ records are UPSERTed by text Response ID into the existing `qbo_records` table and refresh attempts are tracked in `qfr_refresh_runs`. It does not create/alter indexes, delete historical `o...` rows, or move business analytics off the existing Truth layer. See `DEPLOY-3.9.97-ph1p0.6.md`.

---

# Chuck 3.9.97-ph1p0.5 — D1 Mapping + Authenticated Admin Controls

**Base:** `3.9.97-ph1p0.4.3`

- Adds `CHUCK_DATA_DB` for the existing `injcoedb` account/SDR mapping tables without coupling mappings to Cleaner D1.
- `accounts list` and `account team for <account>` prefer D1 mappings; successful D1 reads do not load QFR Truth.
- Adds admin-only account and SDR mapping maintenance with numbered selections, Slack member profile resolution, active/inactive controls, new accounts, and new SDRs.
- Every D1 mapping write requires a fresh `CHUCK_ADMIN_PASSWORD` Slack modal submission and then runs through a small `MAPPING_ADMIN_WRITE` queue stage.
- Password values are never copied into pending mutation state, queue messages, D1, or audit logs.
- Adds idempotent `mapping_audit_log` storage plus the existing Chuck operational audit log.
- Successful D1 reads remain authoritative even with zero active accounts, and Account→SDR changes require an active registered SDR mapping so ATL/TL derivation stays valid.
- If the write queue is unavailable after authentication, the change fails closed and the pending mutation remains retryable until its normal TTL.
- Meetings, Non-meeting QBOs, QFR refresh ingestion, and analytics migration remain out of scope for p0.5.
- Preserves the p0.4.3 grouped-result expansion contract and all frozen QBO/Truth/Cleaner business semantics.

## p0.5 deployment prerequisite

Bind the existing D1 database `injcoedb` to the Worker as `CHUCK_DATA_DB` and run `migrations/3.9.97-ph1p0.5-mapping-audit.sql`. The source does not guess the database UUID; see `DEPLOY-3.9.97-ph1p0.5.md`.

---

# Chuck 3.9.97-ph1p0.4.3 — Grouped Result Expansion Contract

**Base:** `3.9.97-ph1p0.4.2`

- Makes `show all` a strict grouped-result expansion command; it can no longer fall into raw evidence / `drilldown_last`.
- Keeps `which exact records?`, `show underlying records`, and evidence commands on the record-drilldown path.
- If complete grouped rows are already retained, `show all` renders them immediately with no replay.
- If grouped rows are missing, Chuck replays the exact retained analytical plan at `BUSINESS_ANALYZE` with only `completeList=true`, preserving period, date basis, entities, grouping, metrics, and sort.
- Fixes the staged PRESENT persistence boundary so an empty pipeline `fullResultRows` array no longer suppresses derivation of real grouped rows from `result.rows`.
- Preserves the p0.4 staged CPU architecture, p0.4.2 signal/audit safety, p0.4.1 deferred-response ownership, and frozen business/write semantics.

---

# Chuck 3.9.97-ph1p0.4.2 — Grouped Follow-up / Signal / Audit Safety Hotfix

**Base:** `3.9.97-ph1p0.4.1`

- Restores typed `show all` to grouped-result expansion after staged queue compaction.
- Preserves `callSignals` through queue state so P0 signal mix/evidence statistics survive PRESENT.
- Removes Audit from human Slack controls and blocks raw machine payloads for human users.
- Trusted-agent audit/machine payload capability remains available.
- Preserves the p0.4 CPU pipeline and p0.4.1 deferred-response ownership.

---

# Chuck 3.9.97-ph1p0.4.1 — Deferred Pipeline Reply Hotfix

**Base:** `3.9.97-ph1p0.4`

This release is a surgical orchestration fix. When Jarvis defers business work to `chuck-request-pipeline`, Slack ingress now records the request as deferred and returns without posting a false route-no-reply failure. The queued `BUSINESS_PLAN -> BUSINESS_ANALYZE -> BUSINESS_PRESENT` chain retains ownership of the single final Slack answer.

The p0.4 Cloudflare Queue binding and Paid Workers recommendation are unchanged.

---

# Chuck 3.9.97-ph1p0.4 — CPU Pipeline Hardening

**Version:** `3.9.97-ph1p0.4`  
**Base:** `3.9.97-ph1p0.3.1`  
**Release type:** Phase-1 P0 reliability / Cloudflare CPU architecture hardening

## What changed

- Slack event and interaction HTTP handlers now verify, enqueue, and acknowledge instead of running heavy business work in the same HTTP invocation.
- One immutable Request ID follows staged queue work: `SLACK_EVENT_ROUTE → BUSINESS_PLAN → BUSINESS_ANALYZE → BUSINESS_PRESENT`.
- Stage plan/result state is compact and bounded; whole Truth snapshots are never stored as request-stage state.
- Oversized Truth snapshots bypass Durable Object SQLite and persist to Workers KV, avoiding the observed `SQLITE_TOOBIG` path.
- Fresh persisted Truth is reused before SharePoint metadata/download work, reducing repeated QFR overhead between stages.
- `Exact records`, `Show calls`, evidence and page buttons use the immutable AnswerEnvelope evidence IDs directly instead of rerunning planning/analytics.
- Every pipeline stage logs `request_id`, `pipeline_stage`, outcome and elapsed time so Cloudflare invocation CPU logs can be correlated per stage.
- Existing Cleaner queue, QBO arithmetic, status semantics, slots, signals, write/admin routes and business Truth rules are unchanged.

## Deployment prerequisite

Create the Cloudflare Queue **`chuck-request-pipeline`** before deploying this release. The Worker binds it as `CHUCK_REQUEST_PIPELINE`.

This architecture reduces and isolates CPU work, but it does **not** make Chuck's current ~1 second analytics workloads fit a 10 ms Free-plan CPU ceiling. Use Workers Paid for current production workloads. No artificial `cpu_ms` cap is configured.

## Verification

```bash
npm install
npm run check:3.9.97-ph1p0.4
```

Live Slack acceptance remains required after deployment.

---

# Chuck 3.9.97-ph1p0.3.1 — Slack Ingress De-dup Stabilization

**Version:** `3.9.97-ph1p0.3.1`  
**Base:** `3.9.97-ph1p0.3`  
**Release type:** Surgical Phase-1 P0 ingress hotfix

## What changed

- Distinct Slack messages can no longer be silently suppressed when an integration reuses `client_msg_id`.
- De-dup identity now also includes the Slack message timestamp, actor and thread context.
- Duplicate deliveries of the same underlying Slack message still execute only once.
- The complete 3.9.97-ph1p0.3 P0 response-quality, pagination, correction, statistics and credibility behavior is retained.
- Truth/QFR arithmetic, status semantics, slots, signal classification, Cleaner, D1, DB_Upsert, official posting, admin authorization and `wrangler.jsonc` remain frozen.

## Verification

```bash
npm install
npm run check:3.9.97-ph1p0.3.1
```

Require exit code **0** in the deployment environment. Local full historical execution requires the pinned SheetJS `xlsx` dependency. Live Slack acceptance remains required after deployment.

---

# Chuck 3.9.97-ph1p0.3 — P0 Response Quality Completion

**Version:** `3.9.97-ph1p0.3`  
**Base:** `3.9.97-ph1p0.1`  
**Release type:** Phase-1 P0 response-quality completion

## What changed

- The human answer is now rendered **inside Slack Block Kit section blocks**, followed by 2 visible controls plus the `More…` menu where applicable.
- Long P0 answers are split into Slack-safe sections; the top-level Slack text remains the notification/fallback copy.
- Evidence pagination shows the actual 20 records together with Previous/Next controls instead of action-only messages.
- QBO composition, safe comparison deltas, SDR-vs-TL rating gap, and signal-level/evidence statistics are completed.
- Relative monthly labels resolve to the concrete month when dates are known; singular QBO/Meeting/NDA/RFQ grammar is normalized.
- The 3.9.97-ph1p0.1 unique-action-ID, clarification, stale-state escape and invalid-block text fallback protections are retained.
- Truth/QFR arithmetic, status semantics, slots, signal classification, Cleaner, D1, DB_Upsert, official posting, admin authorization and `wrangler.jsonc` remain frozen.

## Verification

Run:

```bash
npm install
npm run check:3.9.97-ph1p0.3
```

Require exit code **0** before deployment. Live Slack acceptance is still required after deployment.

---

# Chuck 3.9.96.5 — FULL Package

**Version:** `3.9.96.5`
**Base:** `3.9.96ph1`
**Release type:** Conversation Closure stabilization

## 3.9.96.5 changes

- Canonical pronoun references survive downstream safety validation.
- Comparison-side ordinals resolve against visible accounts/people before evidence records.
- Bare ordinal focus after QBO comparison collapses hidden comparison state.
- `where were we?` returns to preserved business context after social interruption.
- Jarvis read-only pre-reply work has a bounded liveness deadline and visible failure path.
- Detailed diagnostics cannot remain ACK-only indefinitely.
- Truth, Cleaner, DB_Upsert, writes/admin, status semantics and D1 business truth remain frozen.

## Verification

- 3.9.96.5 focused stabilization: **9/9 PASS**
- 3.9.96ph1 retained: **25/25 PASS**
- 3.9.95ph1 retained: **23/23 PASS**
- Static syntax/import/Cleaner guards: **PASS**
- Complete historical chain: **environment-blocked locally** until the pinned SheetJS `xlsx` dependency is installed.

Run in an internet-enabled deployment environment:

```bash
npm install
npm run check:3.9.96.5
```

Live Slack acceptance remains required after deployment. See `docs/DEPLOY-3.9.96.5.md`.

---

# Chuck 3.9.96ph1 — FULL Package

**Previous baseline:** Chuck 3.9.95ph1  
**Version:** `3.9.96ph1`

This release is Conversation upgrade **Part 3 of 3 / Conversation Closure**. It completes natural correction/reference/clarification/topic/thread behavior while preserving the 3.9.94ph1 natural-language read-only layer, the 3.9.95ph1 multi-turn follow-up layer, Phase-1 business truth, write/admin authorization, Cleaner, D1 and DB_Upsert semantics.

## 3.9.96ph1 changes

- Natural corrections now cover replacement-first phrasing such as `Cancelled, not No Show` and clear stale QBO subtype state when the user corrects from QBOs to meetings.
- Referenced collections retain compatible temporal pivots, so `those accounts in July` keeps the referenced accounts and changes the period rather than losing either dimension.
- Deictic ownership questions such as `Who owns them?` become explicit side topics and preserve the referenced entity; `where were we?` returns to the prior compact business topic.
- Clarification continuity is regression-protected: `both` completes the pending Sunil/August rating question, while a fresh complete business question escapes pending clarification.
- Social turns preserve the last valid business plan/result. `where were we?` can return to it; `again` does not replay a stale business answer when the most recent turn is social.
- Slack thread tests prove exact parent-answer inheritance and independent root/thread/thread-to-thread state without changing the existing memory implementation.
- The Part-3 suite validates all **140 multi-turn chain continuations**, retains the **621 pair corpus** and all **23 Part-2 generic follow-up operators**, and executes representative correction/reference/topic/clarification chains.
- Historical release tests were changed only to whitelist the approved 3.9.96 successor; their behavioral assertions remain intact.

## 3.9.96ph1 examples

```text
Show No Show meetings for Equimin in August 2026
Cancelled, not No Show

How did Equimin do in August 2026?
Who owns them?
where were we?

How were Sunil Gupta's call ratings in August 2026?
both

Show Equimin and Phillips Precision QBOs in August 2026
those accounts in July
what about the second account?
```

## Verification

Windows:

```text
npm.cmd install
npm.cmd run check:3.9.96ph1
```

macOS/Linux:

```text
npm install
npm run check:3.9.96ph1
```

Focused 3.9.96ph1 regression: **25/25 PASS**. Retained 3.9.95ph1 Part-2 focused regression: **23/23 PASS**. A clean extraction of the staged FULL ZIP reproduces both focused pass counts and all static gates. Syntax, relative-import integrity and Cleaner architecture guard pass locally. The full historical chain is environment-blocked at the first workbook import because this sandbox does not contain the pinned external SheetJS `xlsx` package; restore dependencies with `npm install` in an internet-enabled environment and require `npm run check:3.9.96ph1` exit 0 before deployment. Live Cloudflare/Slack acceptance remains a separate deployment step.

See:
- `docs/CHUCK-3.9.96ph1-FINAL-REPORT.md`
- `docs/TEST-REPORT-3.9.96ph1.md`
- `docs/DEPLOY-3.9.96ph1.md`
- `docs/superpowers/specs/2026-09-17-chuck-3.9.96ph1-conversation-closure-design.md`
- `docs/superpowers/plans/2026-09-17-chuck-3.9.96ph1-conversation-closure.md`
- `docs/acceptance/Chuck_Phase1_Conversation_Permutation_Matrix.txt`

## 3.9.95ph1 changes

- Added one explicit follow-up compatibility contract for presentation transforms, entity/period pivots, evidence drill-down, explanation/audit, analytical transforms, references/corrections and standalone new queries.
- `what about Equimin?` replaces only the entity dimension; `and July?` replaces only the period dimension.
- Contextual analytical phrases such as `rank them by QBOs` now run before generic pronoun resolution, preserving compatible scope instead of resolving only `them`.
- Analytical follow-ups on incompatible results fail closed with a clarification rather than silently broadening the request.
- `show all` is treated as retained-result evidence drill-down instead of falling through as an unknown request.
- Response rewrites remain rooted in immutable `RESPONSE_BASE`; `more detail`, exact records and `why` keep deterministic LAST_RESULT / AnswerEnvelope lineage.
- Conversation persistence now deep-bounds nested plan/result state and does not serialize compatibility aliases as duplicate copies. The pathological state regression is held below 128 KiB while retaining semantic scope and Response IDs.
- The acceptance suite verifies the declared **621 two-turn pairs**, **140 multi-turn chains**, and all **23 generic follow-up operators** in the Phase-1 conversation matrix.

## 3.9.95ph1 examples

```text
How many QBOs were achieved in August 2026?
what about Equimin?
and July?
more detail
which exact records?
why?

give me the management version
only the problems
only positives
just numbers

rank them by QBOs
show all
```

## Verification

Windows:

```text
npm.cmd install
npm.cmd run check:3.9.95ph1
```

macOS/Linux:

```text
npm install
npm run check:3.9.95ph1
```

Focused 3.9.95ph1 regression: **23/23 PASS**. Syntax, relative-import integrity and Cleaner architecture guard pass locally. In this build sandbox, the retained historical chain cannot start because the pinned external SheetJS `xlsx` tarball cannot be fetched and `node_modules/xlsx` is absent; this is documented as an environment dependency block, not a Chuck test failure. Live Cloudflare/Slack acceptance remains a separate deployment step.

See:
- `docs/CHUCK-3.9.95ph1-FINAL-REPORT.md`
- `docs/TEST-REPORT-3.9.95ph1.md`
- `docs/DEPLOY-3.9.95ph1.md`
- `docs/superpowers/specs/2026-09-17-chuck-3.9.95ph1-conversation-part2-design.md`
- `docs/superpowers/plans/2026-09-17-chuck-3.9.95ph1-conversation-part2.md`
- `docs/acceptance/Chuck_Phase1_Conversation_Permutation_Matrix.txt`

## 3.9.93ph1 changes

- `only the problems` and `only positives` now execute as previous-answer transformations instead of being swallowed by generic meta/no-action routing.
- Polarity filtering is negative-first and direction-aware, so worsening `No Show` / `Cancelled` lines cannot leak into positives.
- `Client List` works during any active Cleaner stage and uses QFR organization/account mapping only.
- Active Cleaner preparation no longer reads historical Bridge workbook state; `Bridge.xlsx` / `wrkbook_info` are not runtime dependencies of Cleaner preparation.
- Learning text is sanitized at parser, durable-storage ingress, and legacy read/display boundaries to remove Slack mention / `@Chuck` noise while preserving protected Cancelled/No Show semantics.
- `say hi @person` and `say hi to @person` share the same deterministic Slack DM action. Failures surface safe Slack error codes such as `missing_scope` without exposing secrets.
- `machine payload` / `raw json` returns one raw structured JSON payload; `audit this answer` retains its human audit plus threaded machine detail.
- Historical relative-date release fixtures now use a test-only fixed clock. Production time/date semantics are unchanged.
- Release guard now fails if active Cleaner preparation reintroduces the retired Bridge workbook dependency.

## Frozen architecture

The following were byte-verified against the 3.9.92-ph1 baseline and were not changed: QFR Truth reader, Cleaner D1 pipeline, Cleaner review/notification checkpoint, and DB_Upsert implementation. Canonical QBO/meeting/status/rating/slot semantics are not redesigned in this release.

The current Cleaner flow remains:

`RAW + Mapping -> Cleaner -> owner review -> Send Notification to Team -> team notification succeeds -> D1 Queue -> append/dedupe -> completion DM`

Historical already-cleaned workbooks remain:

`DB_Upsert -> cleaned XLSX/CALL_DATA -> D1 Queue -> append/dedupe -> completion DM`

## Verification

Windows:

```text
npm.cmd install
npm.cmd run check:3.9.93ph1
```

macOS/Linux:

```text
npm install
npm run check:3.9.93ph1
```

The retained historical suites use `tests/run-fixed-clock.mjs` only inside the test harness. See:
- `docs/CHUCK-3.9.93ph1-FINAL-REPORT.md`
- `docs/TEST-REPORT-3.9.93ph1.md`
- `docs/DEPLOY-3.9.93ph1.md`
- `docs/CHUCK-3.9.93ph1-DESIGN.md`

## 3.9.92-ph1 DB-direct rebuild

This rebuild keeps the exact same version name, `3.9.92-ph1`, but changes the Cleaner commit architecture after live D1 acceptance:

- Cleaner owner approval now uses **Send Notification to Team** as the checkpoint.
- That button posts the existing approved `#new_sheet` team message first; only after the notification succeeds does Chuck enqueue CALL_DATA to D1.
- Cleaner still does **not** write `Bridge.xlsx` or update `wrkbook_info`; the signed action ID stays compatible with existing review plumbing.
- `DB_Upsert` imports previously cleaned historical XLSX files directly to the same D1 append/dedupe pipeline.
- `Bridge_Upsert` remains only as a legacy command alias and no longer writes Bridge.xlsx.
- Re-uploading the same historical workbook name is retry-safe at the D1 job layer; contact rows remain protected by deterministic bridge IDs and normalized-email dedupe.
- RAW Cleaner logic, Domain Mapping, generated CALL_DATA/EMAIL_DATA files, QFR Truth Layer, QBO, ratings, slots and status logic are unchanged.

## 3.9.92-ph1 closure changes

- `find <account> RFQ` now means the most recent matching RFQ in QFR history (Booked Date), not a Drive document search.
- Human `agent help` opens Trusted Agents & Learning help; trusted bots keep the existing read-only agent contract.
- Human `daily qbo post <date>` is a read-only alias to QBO Preview and never performs the official post action.
- Human `show/no show for <Response ID>` returns deterministic attendance/status evidence from the canonical QFR record.
- Grouped TL-rating zero-result behavior is protected by a live-route regression; it already returns an explicit `No matching results...` terminal response.
- Detailed diagnostic No Show/Cancelled closure fixtures now use the current CT date so `this week` tests do not expire.
- Help now classifies `find Equimin RFQ` under QBO/QFR history rather than Documents & Line Cards.

## What changed

### Cleaner stays the Cleaner

The Cleaner still parses RAW + mapping files, applies the same cleaning rules, creates the same XLSX / CALL_DATA CSV / EMAIL_DATA outputs, and returns the files to the requester. The D1 path does **not** run during cleaning.

When the owner clicks **Send Notification to Team**:

1. Chuck posts the existing approved Cleaner summary to the configured team / `#new_sheet` channel.
2. If that Slack notification fails, D1 is **not** started.
3. After successful notification, Chuck persists `notificationSent=true` and enqueues the D1 job from the already-generated CALL_DATA CSV.
4. If D1 enqueue fails, clicking the same button retries only D1 and does **not** repost the team notification.
5. Queue stages run asynchronously: prepare -> append batches -> dedupe batches -> completion DM.
6. `Bridge.xlsx` and `wrkbook_info` are not part of this flow.

`DB_Upsert` remains separate: it imports an already-cleaned historical XLSX directly to D1 and does not send the Cleaner team notification.

EMAIL_DATA is not ingested. Chuck does not create `contacts_master`, `contact_appearances`, or any new D1 schema.

## Cleaner session hardening

The Cleaner now stores a stable `channel + user` active-session pointer in the same existing Durable Object storage used by Chuck. This fixes the case where an unthreaded Slack Cleaner command and a later file upload use different root timestamps. Durable Cleaner writes retry transient `/infra/value` failures, and a workflow transition is no longer acknowledged as durable if all Durable Object writes fail.

The generic request lifecycle cache/read behavior is unchanged.

## Cloudflare bindings

`wrangler.jsonc` preserves the existing Workers AI, `CONVERSATION_STATE` Durable Object, `CHUCK_CACHE` KV, vars, observability and compatibility settings, and adds:

- D1: `COE_CLEANER_DB` → `coecleanerdb`
- Queue: `COE_CLEANER_PIPELINE` → `chuck-cleaner-d1-pipeline`

The Queue itself must exist in the Cloudflare account before deployment. See `docs/DEPLOY-3.9.91PH1.md`.

## Verification

Windows:

```text
npm.cmd install
npm.cmd run check:3.9.92-ph1
```

macOS/Linux:

```text
npm install
npm run check:3.9.92-ph1
```

Historical Phase-1 regression fixtures are date-sensitive; the release report records the fixed test clock used to verify the retained historical suite reproducibly.

This release remains **Phase 1 Complete Candidate** until 3.9.92-ph1 is deployed and the targeted DM commands are live-smoke-tested. The 3.9.91PH1 D1 deployment prerequisites remain unchanged.

See:
- `docs/CHUCK-3.9.92-ph1-FINAL-REPORT.md`
- `docs/TEST-REPORT-3.9.92-ph1.md`
- `docs/DEPLOY-3.9.91PH1.md`

## 3.9.99.5 Phase 1 COE data infrastructure

3.9.99.5 preserves the existing Cleaner transformation pipeline and 3.9.99.3 Mapping Admin guarantees. The Cleaner now applies a post-generation/pre-Slack Removal Gate for approved QBOs (`qbo_records.prospect_email` only), dedicated Wrong Number suppression (CALL only), and dedicated Undelivered Email suppression/replacement (EMAIL only). Review and team notification share the same removal counts. The release also adds preview/password-gated `DB_Upsert`, `COE_Reuse`, `Outreach_Update`, and `Bridge_To_COE_Master`, candidate-only indexed reads, 10,000-row/1,000-row Bridge batching, write/read budgets, replay-safe processing, and COE job audit DMs.
