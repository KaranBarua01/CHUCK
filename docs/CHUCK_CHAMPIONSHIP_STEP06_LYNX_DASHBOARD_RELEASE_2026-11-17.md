# CHUCK Championship — Step 06 LYNX Authenticated Dashboard MVP

**Date:** 17 November 2026  
**Source of truth:** CHUCK Step 01 contract; Steps 02–05 existing implementations; LYNX Slack OTP gateway and private CHUCK Data Engine service binding.  
**Delivery scope:** Read-only engineering MVP. No target edits, season controls, scoring writes, roster backfill or new D1 schema.

## UI and data contract

The new LYNX direct route is \`/Championship\`, linked from the SDR workspace. Once the OTP session establishes an SDR identity **and** the private Championship reader returns a valid 200 response, \`/SDR\` redirects there as the default authenticated SDR landing; disabled, unavailable or unverified states preserve the prior SDR chooser at \`/SDR/Workspaces\`. It is deliberately separate from the existing **public QBO leaderboard**, which reflects raw QFR source counts rather than the verified Championship production ledger.

The dashboard contains:
- **Driver leaderboard:** signed +10/-10 points per verified QBO; each row belongs to an authenticated, historically verified SDR.
- **Constructor leaderboard:** independently signed +10/-10 production points attributed to the historical ATL as of the original QBO achievement date.
- **Weekly races:** Sunday–Saturday, partial weeks clipped to the monthly Championship calendar. Equal points share competition rank; member ID order never confers a win.
- **Private SDR next-position status:** a read-only global Driver competitive rank and exact gap in verified points/QBOs to **tie** the next higher rank; no competing employee name or identifier is returned by this private rank calculation.
- **Charts:** weekly verified production, cumulative signed production, authorized Constructor contribution, and selected authorized target trajectory. Each monthly/weekly member subtotal is validated against the same verified ledger; chart failure suppresses inconsistent visual totals.
- **History and profile:** completed weekly race podiums (explicitly provisional until parent season finalization) and authorized participant drill-down listing race-by-race verified QBO/point totals. Historical Constructor production inspection is separate from authorization to inspect the target of a transferred SDR/ATL.
- **Monthly overview:** independent Driver and Constructor production totals; verified Meeting, NDA and RFQ mix. Never sum Driver + Constructor into a fictitious +20 for a Driver.
- **Target drill-down:** signed Step 05 target/default policy and verified attainment for own or authorized team member. Unallocated Constructor = unknown, never zero target or sum of SDR targets. Forecast shown ONLY with a reviewed workday calendar, fresh QFR source and verified open season; otherwise a precise pending reason.
- **Evidence/reconciliation:** read-only ledger integrity, provisional vs official season state, manager-only/global candidate coverage as appropriate. Attendance show-rate remains **not certified** until a reconciled independent attendance source is available.
- **Locked/unavailable UX:** explicit identity verification failure, missing feature release, source unavailable and no-scored-event state. No sample, synthetic or guessed data appears in production.

## Security architecture

\`\`\`text
Browser /Championship (React; no secrets)
   |
   v
LYNX /api/lynx-auth/championship/dashboard?month=YYYY-MM[&targetKind=...&targetMemberId=...]
   |  LYNX verifies live revocable Slack OTP cookie against D1
   |  LYNX fetches publicId + Slack member ID FROM SESSION ONLY
   |  LYNX rate limits by verified session hash
   |  LYNX uses existing server-only CHUCK_DATA_ENGINE service binding + insights secret
   v
CHUCK POST /v1/private/championship/dashboard
   |  Independent private token + separate read-only release flag
   |  Re-resolves exact organization ID, role, Admin grants using Step 02 D1
   |  Uses existing scoped Step 04 race engine + Step 05 target-progress reader
   |  Strips out client, attendance, private QBO and SAGI data
   v
LYNX strict allowlist projection -> Browser
\`\`\`

Both sides independently enforce read-only feature flags and session/scope checks; browser-provided role, team, token, public ID or Slack member ID is never trusted. Authorized management views are filtered by effective-dated historical scoring rows **before** aggregation. Target inspection independently validates CURRENT management scope; an ATL can see historically credited points for a transferred SDR without seeing that SDR's current target. An ordinary Admin can inspect approved aggregate/employee information but cannot write targets or change organizational roles.

No credentials, unscoped QBO rows, client names, emails, private contacts or call records are returned. A separate allowlisted schema projection on the LYNX gateway rejects unexpected upstream shapes and excludes any fields not needed in the UI. Responses have \`Cache-Control: private, no-store\` and \`Vary: Cookie\`.

### Explicit flags (default off)

- CHUCK Data Engine \`CHUCK_CHAMPIONSHIP_DASHBOARD_ENABLED=false\`
- LYNX \`LYNX_CHAMPIONSHIP_DASHBOARD_ENABLED=false\`

Existing flags for OTP identity, ledger scoring, season finalization, workday/target editing, Slack rollout and Administration are **unchanged**. Source merge does NOT activate the cloud-deployed Workers automatically.

## Direct role scopes

| Verified role | Standings / targets |
|---|---|
| SDR | Only own Driver achievements, attributed Constructor, own target |
| ATL | Drivers and Constructor points of historical ATL cluster; current authorized team target drill-down only |
| TL | Historical TL cluster, its Constructors and currently verified target drill-down |
| Ordinary Admin / verified Super Admin | Global authorized read-only board and individual target selection |
| No verified organization identity / unknown role | Deny (403); never infer from client-selected workspace |
| No live OTP session | Deny (401) |
| Feature not released | Not found (404) without revealing member data |

## Acceptance & production gates

- [ ] CHUCK regression suite: authenticated identity, cross-team denial, empty ledger, target source, historical transfer, official season, no-show unknown, private endpoint and global next-rank gap tests pass. GitHub Actions job execution currently blocked before steps begin; do NOT represent CI as passed.
- [ ] LYNX TypeScript build on the FINAL SHA, OTP route authentication, strict response projection, weekly/monthly chart reconciliation and deployment checks pass. A previous integrated-dashboard run passed on an earlier SHA; final-SHA CI execution remains pending.
- [ ] PRs merged into \`KaranBarua01/CHUCK\` and \`khalidhumayun99-droid/lynx\`.
- [ ] Confirm source deployment state separately; no Cloudflare Worker code is considered deployed merely because a PR merged.
- [ ] Independently reconcile three missing November SDR organizational identities and verified effective-dated rosters.
- [ ] NDA/RFQ independent verification, and verified source equivalence, are complete for any credited achievement.
- [ ] Approve any actual ATL target overrides, TL-to-ATL Constructor allocations and working-day calendars rather than generating targets/dates.
- [ ] Deploy guarded CHUCK + LYNX bundles with all mutation flags off, verify OTP flows and private service binding, and then authorize **read-only** dashboard flags only after a smoke-test; no employee roles or source rows altered.

**Do not call the production Championship operational until both Workers are deployed and read-only access has passed an actual authenticated smoke-test.**

**Result after engineering merge:** Steps 01–06 share the same ledger, identity, rules and D1 infrastructure. No new Worker/database/repository/API key is required. Steps 07–10 may extend the read model only after their independent contract approvals.
