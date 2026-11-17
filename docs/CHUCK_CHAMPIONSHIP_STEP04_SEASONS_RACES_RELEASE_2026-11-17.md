# CHUCK Championship — Step 04 Monthly Season & Weekly Race Engine

**Date:** 17 November 2026  
**Master roadmap:** CHUCK Championship + COO Intelligence — Step 04 of 10  
**Release:** Source and additive schema only until authorized identity-history reconciliation and live pilot. No auto-awards, no automatic season opening/finalization, no published standings.

## 1. Competition behavior

- A Championship **season** is one calendar month in the business calendar **America/Chicago**.
- Each season has between four and six **weekly races**, constructed by intersecting Sunday–Saturday weeks with the calendar month. A partial first/last race contains only dates inside its month.
- Driver production is the signed sum of ledger entries in bucket \`DRIVER_PRODUCTION\`; Constructor production is the signed sum of \`CONSTRUCTOR_PRODUCTION\`. They are **parallel** +10 awards, not combined into one +20 total.
- \`achievement_date\` is the sole period determinant. Rebooking, outcome no-show, approval date or sync timestamp does not move an award to another race.
- Transfers retain original historical Constructor attribution because Step 03 snapshots the ATL/TL at event date. Read permissions filter point-level rows by that same historical attribution **before** aggregation.
- The official tie rule is **shared competitive rank** (standard competition ranking: ranks 1,1,3), not arbitrary RFQ weighting or who reached the total first. For stable display only, tied member IDs sort in binary order; this is **not** a winner tie-break. Multiple first-place Drivers/Constructors are jointly first.
- Driver/Constructor ranking and weekly winners use **production points only**. Target allocation, show rate, SAGI call data and Challenge bonus points do not enter these totals.
- A race ending is **complete but provisional** until its parent month is formally FINALIZED. Week scores can reflect later signed corrections while season remains open.

## 2. Season governance and release safety

New \`championship_season_events\` is append-only. Its authorized lifecycle is:

\`\`\`text
NOT_OPEN --(verified Super Admin + reviewed evidence)--> OPEN
OPEN --(full source/ledger audit after month end)--> FINALIZED
FINALIZED --(verified Super Admin + evidence)--> REOPENED
REOPENED --(new full source/ledger audit)--> FINALIZED
\`\`\`

- The SQL trigger on \`championship_scoring_events\` rejects **all new scoring events**, including reversals, while a season is NOT_OPEN or FINALIZED, independent of application flags. Reopening does not automatically award/reverse anything.
- Every FINALIZE event records the exact certified snapshot JSON, its SHA-256, actual ledger event and point-row counts, signed point totals, verified candidate inventory count, excluded count, actor, evidence and reason. The database validates event/point counts and source inventory in the same atomic INSERT; if those changed during finalization, the transaction fails.
- All lifecycle history and certified snapshots remain immutable. Reopening appends a new event instead of overwriting the previous certified result. The read path independently checks the current ledger hash against the last certified snapshot; mismatch fails closed.
- Every authorization requires the unforgeable server-verified Step 02 principal and \`championship.season.manage\` or \`championship.season.exclusion.write\` (Super Admin only).
- New Worker flag \`CHUCK_CHAMPIONSHIP_SEASON_WRITES_ENABLED=false\` prevents **all** season OPEN/FINALIZE/REOPEN and reviewed exclusion operations in production until explicitly authorized.
- No public management/mutation API or cron has been introduced.

## 3. Source coverage and exclusions

Finalization requires **zero unaccounted candidate QBOs**, not merely a working standings query:

- \`qbo_records\` candidate inventory for the season counts by valid achievement date, or booked date **for reconciliation inventory only** when achievement date is missing.
- Each candidate must be supported by one of: a live verified ledger award, an append-only reviewed \`EXCLUDE\` event, or an independently approved alias-to-awarded-canonical source equivalence.
- A candidate not so accounted for is explicitly \`pending\` and prevents finalization; no guessing a missing SDR, ATL, QBO type, or identity.
- Reviewed exclusions are linked to **exact source namespace + response ID + season**. They require documentary evidence, reason and verified Super Admin. \`REINSTATE\` is an append-only correction. The SQL trigger rejects an \`EXCLUDE\` while that source still has a live award, and rejects new awards while a source remains excluded.
- Approved production Slack submissions in configured allowlisted channels that lack a canonical projection are separately counted and prevent finalization. Pilot/test intake cannot quietly become a verified QBO.
- The ledger must pass Step 03 reconciliation, the latest QFR refresh must be successful and within 24h, and the read-only source-drift audit must validate every active scored event (bounded scan, fail closed on an incomplete scan).
- Finalization cannot occur until after the month ends in America/Chicago. It is NEVER a nightly auto-action.

## 4. Service contracts

**\`src/features/championship/raceBoard.js\`**

- \`championshipMonthBounds(month)\`, \`championshipWeeklyRaces(month)\`, \`championshipChicagoDate(now)\`.
- \`readChampionshipSeasonBoard(env,{seasonMonth,principal,now})\`: deterministically produces Driver/Constructor monthly standings, signed-QBO totals, partial-week races, winners and state.
- No principal means **internal trusted compute only**, used for finalization. This function must not be exposed from a route because it contains member IDs.
- A server-verified principal triggers SQL scope filters: SDR self, ATL historical cluster, TL historical cluster, authorized Admin/Super Admin global. Non-verified/forged principals denied.
- On finalized global boards, the runtime checks the immutable snapshot fingerprint against recomputed results.

**\`src/features/championship/seasonLifecycle.js\`**

- \`openChampionshipSeason\`, \`finalizeChampionshipSeason\`, \`reopenChampionshipSeason\`: reviewed internal-only mutations behind Super Admin + disabled flag.
- \`reviewChampionshipSourceExclusion\`: evidence-backed exact-source manual exclusion/reinstatement.
- \`championshipSeasonSourceCoverage\`: de-identified source reconciliation aggregates.

**\`src/features/championship/seasonGateway.js\`**

- \`POST /v1/private/championship/season-health\`: separately gated with \`CHUCK_CHAMPIONSHIP_SEASON_HEALTH_ENABLED=false\` and server-only insights token. Validated seasonMonth input only. Returns aggregate competition/coverage health, never named people, member IDs, prospects, client names or QBO response IDs. Does not expose scoring controls.

### Finalization operational boundary

Successful source code merge does **not** demonstrate that the deployed Cloudflare Worker contains the new code. A separate guarded deployment must be verified before any application-level activation. The 2 new D1 tables and SQL lock can be applied separately as additive schema after Time Travel backup, tests and review.

## 5. Manual engineering/release acceptance

- [ ] CI Step 04 month/race, roles, ties, transfers, open/finalize/reopen, exclusions, negative security and concurrency tests pass.
- [ ] Full CHUCK Data Engine validation and Wrangler dry-run pass.
- [ ] D1 recovery bookmark captured before additive Step 04 migration.
- [ ] 2 new tables, 4 indexes and 12 triggers (including scoring season lock) verified; 0 season events, exclusions, scores or new identities.
- [ ] Existing QBO/people/intake/Step02/Step03 row counts unchanged.
- [ ] Live production flags confirmed false.
- [ ] **Later activation gate:** reconcile the three missing November SDR identities, record exact dated verified historical rosters, independently verify NDA/RFQ evidence, reconcile source aliases, run pilot, then explicitly approve season opening and scoring.
- [ ] Step 05 targets/allocation and Step 06 authenticated LYNX dashboard use *this* versioned engine rather than raw QBO counts.

**Scoring engine active? No. Official standings published? No. Manual season finalized? No.**
