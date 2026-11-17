# CHUCK Championship — Step 03 QBO Verification & Points Ledger Release

**Date:** 17 November 2026  
**Status:** Source implementation and tests prepared. Do not mark live scoring operational until deployment gates and identity-history backfill are approved.

## Scope and canonical requirements

Step 03 of the uploaded CHUCK Championship + COO Intelligence 10-Step Implementation Plan (v1.0):
- Approved Meeting, independently verified NDA, independently verified RFQ.
- Each unique qualified QBO gets **+10 Driver production** and **+10 Constructor production** entries.
- Repeated processing must never duplicate points across QFR, CHUCK Slack or scheduler retries.
- Every scored event snapshots its source, original achievement date, historical SDR/ATL/TL membership, rules version, signed evidence, actor, and correction history.
- An upstream invalidation/correction is represented by a strictly audited **REVERSE** (two -10 entries), followed by a *new* award if source evidence is newly valid.
- No-show/cancellation of attendance alone does not reverse an originally valid achievement. Challenge bonuses are a different future ledger and are NEVER added to production points.

## Source authority, eligibility and explicit unknown states

- Only canonical \`qbo_records\` may initiate scoring. CHUCK \`qbo_intake_submissions\` and \`qbo_intake_events\` are cross-checked for every A-series record. Staging-only submissions never score.
- For QFR: known \`QFR:\` or \`SCHEDULE_\` refresh owner; a successful latest refresh not older than 24 hours is required for *new* awards. Stale refreshes do not erase existing points.
- Legacy \`HISTORICAL_TRACKER_BACKFILL_V1\` rows are excluded from the November MVP.
- For CHUCK Slack: original A-series Response ID, approved canonical projection, matching intake type, reviewer event for meetings and auto-acceptance event for NDA/RFQ, documented source-member ID. PILOT/test/unknown channels are excluded, and \`CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS\` must explicitly list approved company channels (empty by default). Missing source-channel or excluded-channel bindings fail closed. \`CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED\` is independently off unless explicitly activated after company rollout.
- For QFR Meetings: \`approved='Yes'\` **and** \`is_approved=1\`; contradictory flags are pending. Rejected Meetings earn zero.
- For NDA/RFQ: \`championship_qbo_verification_events\` requires a current \`VERIFY\` proof event with independent evidence. Source presence or automatic Slack approval alone is never enough. A \`REVOKE\` correction marks later processing ineligible but does not secretly mutate prior published entries.
- Event date is validated \`achievement_date\`, not meeting date; source \`month_key\`/Sunday \`week_start\` must agree. Slack also must preserve original \`booked_date\`.
- Historical attribution strictly uses Step 02's effective-dated \`championship_membership_events\`. Unknown SDRs, conflicting aliases, missing team history or signed Slack team conflicts are held pending and produce no awards.
- \`championship_source_equivalence_events\` is the reviewed link between genuinely duplicate QFR and Slack sources. Aliases never score; canonical primary may score after the explicit reference has been reconciled. No client-name similarity, email similarity or fuzzy matching can establish equivalence. An alias holding live points must be reversed before it can be linked.

## Additive data structures (same injcoedb)

1. **\`championship_qbo_verification_events\`** — append-only NDA/RFQ evidence, verify/revoke correction chain, verifier, reason and proof reference.
2. **\`championship_source_equivalence_events\`** — append-only reviewed source alias / canonical owner, correction chain, reviewer and evidence. SQL guard prevents linking an actively scored independent alias.
3. **\`championship_scoring_events\`** — versioned award/reverse event; snapshots original QBO source, canonical source ID, eligibility fingerprint, original achievement date, historical SDR/ATL/TL, membership event ID, rule, approval/ref, verifier evidence, actor and reason. SQLite trigger denies more than one live award for the same canonical QBO even with competing Worker retries.
4. **\`championship_point_entries\`** — two immutable signed production entries per scoring event: Driver and Constructor. DB checks enforce ±10 and match to the event's historical participants and period. All writes use one **D1 \`batch()\` transaction**.

Immutable triggers reject UPDATE/DELETE on all four tables. Re-awarding an identical, already-reversed fingerprint is blocked; a changed source version requires explicit correction evidence and a new scoring event.

### Idempotency rules

- Multiple identical calls -> one award, then \`ALREADY_AWARDED\`.
- Independent QFR + linked Slack alias -> only canonical primary scores.
- Two concurrent Workers -> database \`BEFORE INSERT\` trigger rejects any second live award, **even if the same Response ID's QBO type changes**, with idempotent lookup after the conflict.
- Changed eligibility/attribution while a prior award is live -> \`CORRECTION_REQUIRED\`; never silently move an ATL or season.
- Reversal requests -> one \`REVERSE\`, then \`ALREADY_REVERSED\`.
- New verified source fingerprint after reversal -> a new award; the old award and reversed entries remain immutable.

## Service contract

\`chuck-data-engine/src/features/championship/scoringSource.js\`
- \`classifyChampionshipQbo(env,responseId,{now})\`: read-only; returns \`ELIGIBLE\` plus source, historical identity and evidence snapshot, or a precise pending/rejected/duplicate status.
- \`sundayWeekStart(date)\`: UTC date-only arithmetic, aligned to Sunday–Saturday and business-date semantics.

\`chuck-data-engine/src/features/championship/scoringLedger.js\`
- \`awardVerifiedChampionshipQbo(env,responseId,{now})\`: internal-only, disabled unless \`CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED='true'\`; appends event and two entries atomically.
- \`reverseChampionshipAward(env,{awardEventId,reason,evidenceRef,principal,now})\`: internal-only, requires Step 02 server-verified Super Admin \`championship.points.reverse\`, explicit evidence and reason; never decrements for no-show alone.
- \`reconcileChampionshipLedger(env,{seasonMonth})\`: read-only consistency of event count, two rows per event, account deltas and active canonical uniqueness.
- \`championshipProductionTotals(env,{seasonMonth,bucket})\`: internal-only production totals for Step 04; per-person results require Step 02 row-level authorization before display.
- \`auditChampionshipSourceAlignment(env,{seasonMonth,afterEventId,limit,now})\`: bounded, paginated read-only compare of currently live ledger awards versus current canonical source eligibility. Distinguishes changed/rejected source events from stale QFR refresh; never auto-reverses.

\`chuck-data-engine/src/features/championship/scoringGateway.js\`
- \`POST /v1/private/championship/ledger-health\`: private service-token + separate disabled-by-default feature flag. Accepts only a season month. Returns **aggregate-only** reconciliation health, no private QBO/employee/client rows. No public scoring or correction endpoint is added.

### Explicit production flags (all disabled)

- \`CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED=false\`
- \`CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED=false\`
- \`CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS=\` (empty; no approved production channel)
- \`CHUCK_CHAMPIONSHIP_LEDGER_HEALTH_ENABLED=false\`

No changes to Admin Control write switches, LYNX OTP grants, CHUCK intake approval rules, SAGI scopes or existing public leaderboard.

## Required verification and production sequence

1. Verify GitHub CI, JavaScript syntax, simulated SQLite migrations and CI Worker dry-run. All Step 03 tests must pass, including replay, source correction, no-show, transfer, duplicate alias, forced transaction error, reversed proof, unauthorized reversal and reconciliation.
2. Re-read production \`injcoedb\` schema and QBO/people/mapping counts. Confirm Step 02 history tables exist. Check Time Travel bookmark before writing.
3. Review the **additive schema only** and apply to D1. Verify all four tables, indexes and triggers, zero new rows, unchanged 2,009 QBO source records / 43 org_people / 30 reporting mappings unless the live source changed legitimately.
4. **Do not award any production points at schema installation.** Historical membership and three unidentified November SDRs are still unverified in \`org_people\`. No current roster may be silently backdated.
5. Only after authorized identity/onboarding plus dated roster evidence, enter reviewed Step 02 identity/history events. Define the verified NDA/RFQ operational approver and attach signed proof references before accepting those achievements.
6. Run a preview-only candidate scan with exact statuses and a paginated \`auditChampionshipSourceAlignment\` report, count pending reasons, reconcile source updates and reviewed QFR/CHUCK equivalences. Test duplicate retries and an evidence-backed reversible pilot in a controlled isolated release.
7. Explicitly authorize activation of scoring writes and internal job scheduling in Step 04. First validate the ledger-health endpoint privately. Verify zero point/identity leakage to public endpoints.
8. Step 04 monthly/weekly Championship reads production totals from the ledger, not raw QBO records. It must add seasonal finalization governance, scoped leaderboard views and material source-drift exceptions.

## Acceptance and current limitations

- [x] Deterministic eligibility semantics and reason-coded pending states.
- [x] Immutable proof/equivalence/correction event schema.
- [x] Atomic two-entry production scoring transaction and deterministic idempotency.
- [x] Audited compensating reversal guarded by verified Super Admin.
- [x] Read-only ledger health and per-bucket totals for future Championship engine.
- [x] Strict separation of production ledger from challenge bonus.
- [ ] Production identity and historical team roster fully verified (Step 02 operational follow-up).
- [ ] NDA/RFQ independent operational verification authority and evidence populated.
- [ ] Full production scoring pipeline activated (requires signed pilot release and Step 04 job).
- [ ] Live scoring/standings displayed (Steps 04–06).

**No new Worker, D1 database, paid AI call or parallel identity system is required.**
