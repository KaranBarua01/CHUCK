# CHUCK Championship — Data & Rules Contract v1.0

**Date:** 17 November 2026  
**Scope:** Master plan Step 01 of 10 (Infrastructure, Rules & Data Audit)  
**Status:** Engineering baseline established, read-only production audit completed. This is a specification, not an activated scoring system.  
**Launch data boundary:** November 2026 forward. Older records remain accessible for reconciled historical reporting but are not automatically back-awarded Championship points.  
**Source of truth:** Existing CHUCK/LYNX GitHub code and the production injcoedb D1 database.  
**Release safety:** No migrations, scoring writes, permissions changes, deployments, or other production mutations are authorized by this contract.

## 1. Foundational rules — approved operating model

| Rule ID | Requirement | Contract |
| --- | --- | --- |
| CH-001 | Season | One calendar month; weekly races nested within the month. |
| CH-002 | Drivers and Constructors | Separate standings. Driver is an authenticated and uniquely resolved SDR; Constructor is the historically attributable ATL cluster. |
| CH-003 | Scoring | One qualifying approved Meeting, verified NDA, or verified RFQ earns 10 Driver production points and 10 Constructor production points. These are two distinct ledgers/aggregates, not 20 Driver points. |
| CH-004 | Invalid event | Pending, rejected, duplicate, unverified, or unresolved-attribution events earn no published Championship points. Include them in a visible pending/reconciliation population instead. |
| CH-005 | Quality | Show, no-show, reschedules, attendance, reviews, and cancellations are distinct operational diagnostics. A no-show does not by itself deduct awarded Championship points; a genuine invalidation must be independently evidenced and audited. |
| CH-006 | Targets | Default SDR objective is eight qualifying QBOs per month, configurable by the authorized ATL. SDR goals are independent of client goals; target editing never changes points. |
| CH-007 | Historical team | An SDR transfer never moves a past achievement to a different Constructor. Preserve historical ATL identity at the event date, with evidence. |
| CH-008 | Reversibility | Every award or adjustment has immutable source provenance, rule version, actor and reason. No silent point mutation or deletion. |
| CH-009 | Administrative boundaries | TL/ATL duties do not confer Admin Control privileges. Preserve the previously agreed ordinary Admin read-only baseline; Super Admin alone can change employee roles and employee activation. No permissions activation is part of this step. |
| CH-010 | Source isolation | Public/anonymous views must not disclose named client or restricted QBO/employee data. SAGI individual calls remain manager-only; Championship is not permitted to infer private data. |
| CH-011 | Infrastructure reuse | Implement future services inside existing CHUCK Data Engine, LYNX and injcoedb; do not add Workers, D1 databases or repositories without demonstrated need. |

### Calendar and timestamp rule

- **Championship calendar:** America/Chicago (IANA Central Time with daylight saving handled automatically), consistent with existing QBO meeting-date and period normalization. Do not use a fixed UTC offset.
- **Source date precedence for QFR records:** validated qboAchievementDate, then qboDate, then achievementDate, then bookedDate, matching current QFR normalizer. The validated date stored as achievement_date is the Championship event date.
- **CHUCK Slack records:** original booked_date is the immutable QBO achievement date; later rescheduling changes the meeting schedule, not the earned month/week. Approval/verification time is separately recorded.
- **Date-only inputs:** treat as the source's business calendar date; never shift a YYYY-MM-DD to another date by applying UTC conversion. Invalid/ambiguous dates are pending, not guessed.
- **Week convention:** Sunday–Saturday, preserving the existing week_start normalization. Weekly races are the intersection of Sunday–Saturday weeks with the monthly season. The first/last races can be partial weeks; do not roll their points into the adjacent month.
- **Month convention:** first day through final day inclusive in America/Chicago; timestamp comparisons use start-inclusive, next-month-start-exclusive. Display source as-of time and last successful sync.
- **Season finalization:** no silent edits after finalization. Reopening, corrections and exclusions require audited governance. Step 04 implements locking and tie policy; Step 01 freezes the data attribution rule but does not claim the engine is built.

## 2. Source ownership and event identity

| Namespace | Physical source | Canonical identity | Valid status path | Guard |
| --- | --- | --- | --- | --- |
| QFR | QFR workbook/SharePoint snapshot projected to injcoedb.qbo_records | Existing original Response ID, numeric/legacy namespace | Meeting approved by upstream QFR review; NDA/RFQ only after independent verification rule below | QFR normalization rejects CHUCK A-series IDs; reconcile only completed successful refresh runs. |
| CHUCK_SLACK | qbo_intake_submissions and qbo_intake_events, with approved projection into qbo_records | Original A-series response_id; submission_id remains unique intake audit identity | Approved Meeting or autoaccepted NDA/RFQ reaches canonical projection, then verification gate | No scoring from a test/intake row merely because it was submitted or autoaccepted. |
| Historical import | qbo_records with refresh_run_id HISTORICAL_TRACKER_BACKFILL_V1 | Original retained Response ID | Historical reconciliation only | Never infer historical team from today's ATL roster. |
| SAGI | sagi_call_logs and aggregates | SAGI call ID/timestamp | Diagnostic input only | SAGI calls do not earn QBO Championship points. |

**Canonical source event key for Step 03:** (source_namespace, source_response_id, QBO achievement kind) with a canonical cross-source equivalence/reference registry. The same actual achievement must have only one award even if later represented by another system. Distinct prospect or company names alone cannot prove duplication. A source-bound unique key prevents repeat processing; cross-source possible collisions go to a manual-review queue.

A CHUCK intake record that has not been successfully projected to the canonical operational record remains unscored pending a documented verification and reconciliation path. Do not sum both the stage table and canonical table.

## 3. Deterministic eligibility decision

1. **Validate provenance:** recognized QFR/CHUCK_SLACK namespace, stable source Response ID, known version, source-owned current state, validated achievement date, and no known duplicate/correction conflict. Else PENDING_SOURCE.
2. **Validate event type:** exact Meeting, NDA or RFQ only. Else INELIGIBLE_TYPE.
3. **Meeting:** require a documented affirmative approval. In QFR, the existing approved = Yes field is the operational approval signal, subject to source reconciliation; in CHUCK, use the signed reviewer approval event and approved canonical projection. Rejected/pending Meetings earn zero.
4. **NDA/RFQ:** source presence alone and CHUCK auto-acceptance alone are insufficient proof of the **verified** condition specified in the master plan. Require a recognized upstream verification/evidence identifier or a versioned, formally approved trusted-source verification rule. Until that is defined and testable, mark VERIFICATION_PENDING and award zero. This intentionally tightens the current Management Insights reader, which counts all NDA/RFQ rows as eligible.
5. **Validate identity:** resolve SDR to an authoritative active-or-historical organization member without relying on a display-name guess. Resolve recorded source ATL and/or an effective-dated historical reporting relation. If ambiguous or conflicting, hold the award in PENDING_ATTRIBUTION; do not allocate it to a contemporary ATL.
6. **Validate uniqueness:** reject previously awarded canonical event keys and reviewed equivalents; processing must be idempotent.
7. **Award:** append separate +10 Driver production and +10 Constructor production entries for the same verified achievement. Mark qualification and evidence version. Corrections/revocations append compensating negative entries rather than altering history.
8. **Do not subtract points for attendance or meeting rescheduling alone.** Separately verify an event's true cancellation/invalidity before a reversal.
9. **Challenge +2 Constructor bonus is a separate, capped, future Step 10 ledger.** It never changes QBO production totals, Driver production points, SDR target attainment, or quality metrics.

A QBO can be operationally visible while its Championship points are pending. This separation is mandatory.

## 4. Source-based metric dictionary

| Metric | Canonical input | Definition / denominator | Unknown behavior |
| --- | --- | --- | --- |
| Verified QBOs | qbo_records + source decision/evidence + source ownership | Count of distinct eligible canonical achievements passing all gates above | Unverified/unattributed candidates shown separately, not counted. |
| Driver production points | Step 03 immutable ledger | Sum signed individual production deltas for one historical SDR over selected event dates | Never credit unknown SDR. |
| Constructor production points | Step 03 immutable ledger + historical SDR→ATL membership | Sum signed Constructor production deltas attributable to historical ATL cluster on event date | Never transfer past points using current map. |
| Weekly race production | Verified ledger + calendar | Sum by monthly-partial Sunday–Saturday interval; source event achievement_date controls period | Bad dates held pending. |
| Monthly Driver / Constructor standing | Verified ledger | Production points by season, sorted using deterministic Step 04 tie policy | Rankings provisional if material candidate events pending. |
| QBO mix | Verified ledger | Verified Meeting, NDA and RFQ achievements individually; report counts and denominator | Do not equate raw NDA/RFQ records to verified achievements. |
| Meeting approval rate | QFR review / CHUCK reviewer audit | Approved / (approved + rejected) among decided Meetings only | Pending decisions excluded and reported separately. |
| Meeting show rate | Canonical reconciled outcome audit | Confirmed shows / (confirmed shows + confirmed no-shows), within known terminal attendance outcomes | Disputed/unknown outcomes excluded from rate and counted as coverage gap. |
| Current SDR target attainment | Versioned ATL-managed SDR target (Step 05) + verified Driver achievements | Verified achievement count / effective SDR target; default eight absent approved override | Do not calculate without validated target version. |
| Current Constructor target attainment | Versioned TL-to-ATL target allocation (Step 05) + verified team achievements | Verified achievement count / approved ATL cluster target | Separate from client/account objectives. |
| Daily required pace / projected shortfall | Verified achievements, workday calendar, source freshness, target version | Explicit elapsed/remaining *effective workdays*, excluding approved nonworking days | No projection if workday calendar unapproved, source stale, or denominator invalid. |
| Client QBO production | Verified source QBO + canonical account mapping | Count qualifying events linked to an authorized client/account | Unresolved account alias remains visible, not silently matched. |
| Data quality coverage | QBO source audit and Step 03 ledger verification | Known/unknown attribution, date, source, NDA/RFQ proof, duplicate and attendance outcome counts over candidate population | Always display count and percentage with explicit denominator. |
| Freshness | qfr_refresh_runs | Last successful completed refresh and latest run status; forecast-ready only when latest succeeded within 24 hours | Stale/missing/failed refresh suppresses forecasts, not previously confirmed immutable points. |

Do not compute an activity-to-QBO conversion metric from SAGI unless call-to-opportunity linkage has been positively verified; parallel charts are permitted with explicit caveats.

## 5. Read-only production audit snapshot (17 Nov 2026)

**Scope:** Production injcoedb queried through authenticated Cloudflare D1 API. Only aggregate metadata was extracted; individual employees and customer records are not included.

| Audit item | Count / result |
| --- | --- |
| Existing Cloudflare Workers | 26 |
| Existing D1 databases | 11 |
| Canonical QBO rows / unique IDs | 2,009 / 2,009 |
| HISTORICAL_TRACKER_BACKFILL_V1 rows | 1,182 |
| Historical rows with missing achievement_date AND source ATL | 1,182 (exact same rows) |
| Historical rows with booked_date | 1,182 |
| Historical rows with actual_date | 1,181 |
| Historical rows with SDR email | 1,037 |
| Historical missing-ATL rows matching **current** mapping by email | 956 (not proof of historical assignment) |
| November 2026 canonical QBO rows | 131 |
| November 2026 Meeting / NDA / RFQ records | 112 / 12 / 7 |
| November Meetings with approved=Yes | 110 (candidates, **not** certified points) |
| November date/month/week reconciliation | 131/131 valid; zero discrepancies against booked_date, month_key or Sunday week_start |
| November records with source ATL | 131 |
| November current SDR mapping match | 121 records |
| November current SDR mapping miss | 10 records, 3 distinct SDR email identities |
| November unmatched account mapping | 3 records, 2 distinct account names |
| QBO intake submissions / audit events | 15 / 104 |
| Stage submissions marked approved | 10 |
| CHUCK A-series records projected to qbo_records | 5 |
| QFR refresh runs | 46; all Success; latest completed 2026-11-17T13:30:52.222Z |
| November Meeting No Show source status versus normalized flag | 14 canonical_status=No Show vs 9 is_no_show=1; quality normalization conflict |
| Canonical point ledger, effective-dated membership | Not present; Steps 02–03 |

### Interpretation limits

- The 10 unmatched November QBO records involve **three distinct email identities**, not necessarily ten employees. Their source ATL labels exist, but their SDR identity is not reconciled to the current organizational directory.
- The 1,182 missing-derived-field records are concentrated in a single 18 September historical backfill, not randomly missing throughout the new data. Their source booked dates may support selective historical recovery, but their historical constructor assignments are not proven.
- The 19 raw November NDA/RFQ records are **not** 19 already-verified Championship achievements. Independently qualify them before any point award.
- The 15 intake submissions include test/pilot activity. There are five existing canonical CHUCK projections, but stage approval does not guarantee a canonical projection. Do not count stage and canonical rows together.
- Quality status inconsistencies must be normalized or marked disputed; do not infer a valid show/no-show rate by mixing two divergent status fields.
- Counts are a point-in-time audit, not a permanently frozen operational snapshot.

## 6. Data quality gates and exception register

**Mandatory award gates:** 100% of published points must have verifiable event identity, eligibility evidence, valid source/achievement date, resolved SDR identity and historical Constructor attribution. Zero duplicate award keys, zero invented data, and 100% reconciliation from ledger totals to signed source/adjustment events.

**Provisional reporting:** Any unresolved candidate is shown in a countable **Pending Reconciliation** population by reason and season. Published rankings are labeled provisional until source/identity disputes are resolved or expressly, auditably excluded. Certified/finalized results require zero unresolved material eligibility disputes after approved exclusions.

**Freshness:** Forecasts require the latest successful QFR refresh no more than 24 hours old, with no newer failed run; already-verified historical totals may remain visible with stale markers.

| Issue | Evidence | Classification | Step owner / resolution |
| --- | --- | --- | --- |
| E01-HISTORICAL-ENRICHMENT | 1,182 backfill rows missing ATL/date enrichment | Known legacy; excluded from November MVP | Step 02 recover only from dated authoritative roster/source proof; never today's mapping alone |
| E02-NOVEMBER-IDENTITIES | 10 current-period records / three email identities not resolved in current SDR mapping | High priority unresolved | Step 02 verified organization match or approved mapping correction |
| E03-ACCOUNT-ALIAS | Three November records / two unmatched account names | Client classification uncertain | Step 02 alias review for later Client 360; never fuzzy auto-write |
| E04-NONMEETING-PROOF | NDA/RFQ source does not expose a uniform verified-proof contract | Eligibility blocked | Step 02 define verifier identity/evidence scope; Step 03 implement |
| E05-DUAL-SOURCE | CHUCK intake stage and QFR/canonical projections overlap in business purpose | Double count risk | Step 03 source registry, idempotent key + reviewed cross-source equivalence |
| E06-HISTORICAL-MEMBERSHIP | Current sdr_reporting_mapping lacks effective dates | Constructor reattribution risk | Step 02 effective-dated membership with source-owned history |
| E07-QUALITY-STATUS | Nov 14 No Show statuses but nine normalized no-show flags | Quality denominator risk | Normalize from audited event source, preserve disputed count |
| E08-AUTHZ-POLICY | Roadmap suggests Admin mapping edits while prior explicit instruction keeps ordinary Admin read-only | Governance conflict | Preserve prior read-only Admin rule until separately authorized change; Step 02 tests |
| E09-CALENDAR-WORKDAYS | Effective nonworking-day calendar for target pace not yet certified | Forecast risk | Step 05 approve workday calendar and exceptions |
| E10-CHAMPIONSHIP-LEDGER | No versioned append-only points tables yet | New foundation required | Step 03 implement after effective-dated attribution |

## 7. Reproducibility and evidence

- Cloudflare: existing injcoedb D1, read-only table metadata and aggregate SELECT statements. No individual QBO rows retrieved into this document.
- QFR normalizer and date/approval flags: https://github.com/KaranBarua01/CHUCK/blob/main/chuck-automation/src/data/qfr/sync/d1Sync.js
- CHUCK A-series projection, historical owner guard and original booked date: https://github.com/KaranBarua01/CHUCK/blob/main/chuck-automation/src/features/qbo-intake/qboProductionWriter.js
- Current Management Insights semantics and fallback (not used as Championship authority): https://github.com/KaranBarua01/CHUCK/blob/main/chuck-data-engine/src/features/management/qboInsights.js
- QBO production cutover authority and limitations: https://github.com/KaranBarua01/CHUCK/blob/main/docs/CHUCK_QBO_PRODUCTION_CUTOVER_RUNBOOK_2026-11-13.md
- User-provided source plan: CHUCK Championship + COO Intelligence — 10-Step Master Implementation Plan, v1.0, 17 Nov 2026, Steps 01–03 and governance/architecture sections.
- This contract does not constitute proof that Step 02 identity history or Step 03 scoring code exists.

## 8. Step 01 acceptance / Step 02–03 handoff

### Step 01 — acceptance met at contract level
- [x] Verified existing D1 schema, QBO source groups and refresh status.
- [x] Documented QFR, Slack and historical source ownership and key rules.
- [x] Defined season calendar, week boundaries, achievement date precedence and correction principles.
- [x] Defined Meeting/NDA/RFQ eligibility gate and explicit unknown/pending states.
- [x] Defined core metric sources, numerators/denominators and missing-data behavior.
- [x] Quantified high-priority historical, identity, alias, status and duplicate risks.
- [x] Preserved current administrative boundary without granting new roles.
- [x] Did not mutate production, change migrations or deploy.
- [ ] Operational data exceptions reconciled: **not Step 01**; required work for Steps 02–03.
- [ ] Live automated standings checked: **not Step 01**; requires Steps 03–06.

### Step 02 — required outputs
1. Verified organization identity and source alias reconciliation for the three unmatched November email identities.
2. Effective-dated and audited SDR→ATL→TL membership history, including transfers, deactivations and historical score invariance.
3. Server-side scope matrix and denial tests for SDR/ATL/TL/Admin/Super Admin; anonymous data leak tests.
4. Final authoritative NDA/RFQ verification evidence contract and account alias review.

### Step 03 — required outputs
1. Additive append-only event and adjustment schema, including source namespaces, idempotency keys, historical SDR/ATL identities, achievement_date, rule_version, evidence pointer, actor, reason and compensating deltas.
2. Deterministic classifier (eligible, pending verification, pending attribution, duplicate, rejected, reversed), with source-state replay and time/identity validation.
3. Snapshot/reconciliation reports proving sum-of-ledger correctness, no double counting between QFR and CHUCK, and no transfers of old Constructor credit.
4. Tests for corrected/rejected/no-show/rescheduled events, repeat syncs, midmonth transfer, DST boundary, partial-week periods and unauthorized access.

**No further infrastructure should be introduced merely to implement these steps.**
