# BUILD_10L — Offline Evidence-Gap Research Queue

**Date:** 2026-10-14  
**Branch:** phase2/market-intelligence-collection  
**Scope:** Source-only, zero-network research task planning based on BUILD_10K validated offline inputs. **No publisher fetch, search execution, paid LLM, live D1, Worker deployment or market claim.**

## Why this build exists

BUILD_10K identifies operator-reported evidence problems (missing observations, copied sources, unknown publication dates, NAICS vintage mismatch, suppression and apparent conflicting signals). BUILD_10L converts those same diagnostics into a bounded manual research list: **which exact source origin, date, methodology, value, independent counter-signal or legal-use condition must be examined next?**

This is **task planning, not evidence collection**. Every source and claim remains unverified; the task queue cannot mark any observation authentic, grant publisher access, automatically search or infer a market direction. Existing BUILD_10J Census archive authentication and automated host-access questions remain unresolved.

## Input contract and lineage

Input is exactly the original BUILD_10K \`chmi-offline-evidence-quality-input-v1\` JSON, using the established \`chmi-offline-brief-v1\` schema and one annotation per source card. The new module calls \`assessOfflineEvidenceQuality(input)\` again; it **does not** accept an externally edited, precomputed report. This prevents a caller from injecting a forged "verified" source status or changing priorities/permissions.

Origin is limited to \`fictional_demo\` or local \`operator_supplied\`, never \`search_discovered\` / \`bing_news_discovered\` link metadata. Each input card has a bounded HTTPS source identity and one annotation that matches its exact source ID and URL, with declared original release root, signal, measure, unit, geography, reference year, NAICS vintage/code, methodology and suppression state. Exact shape checks, historical-years constraints, source-count caps and normalized signal taxonomy remain owned by BUILD_10K.

The queue preserves a read-only \`sourceRefs\` array of human-declared ID, URL, publisher label and original root with \`factualVerification=false\`. This is a research pointer **not evidence that the source exists, says the claimed words or permits access**.

## Mapping diagnostics to actionable research

| BUILD_10K issue | Manual task (not executed) | Minimum review proof |
| --- | --- | --- |
| No source notes for a requested angle | Locate an original, attributable measurement or report | Published primary document, region, time period, disclosure and rights |
| Unverified publisher statements and values | Inspect the actual original release | Table/section, value, units, notes, publisher identity |
| Human-tagged opposition with exact scope | Adjudicate the two underlying primary measurements | Both originals, comparable indicator, same period/units/method, actual meaning |
| Opposing tags within one reported original | Resolve conflicting manual labels | Single original source and corrected interpretation |
| Reprints and syndicated articles | Trace shared upstream release | Root publication and citation chain; not independent corroboration |
| Source independence unknown | Establish true reporting lineage | Separate original authors/data production, ownership and independence limits |
| Missing, suppressed or concealed values | Preserve unknown; inspect suppression rules | Publisher status flag and disclosure methodology; never fabricate zero |
| 2017 vs 2022 NAICS scope | Check an official code-specific crosswalk | Published code definitions and specific comparability analysis |
| Different years or outdated measurements | Align source periods or seek a current analogue | Comparable reference dates, survey windows and revision practices |
| Different units, geographic coverage or methodology | Verify definitions before comparing | Data dictionary, measurement base, ownership, geography and units |
| Unknown/stale publication date | Establish date from primary publisher | Actual release date; article capture dates do not substitute |
| No numeric contemporaneous records | Locate a recent comparable official series if available | Published period, units, source origin and suppression status |
| No comparable independent counter-evidence | Plan a deliberate falsification search | Specific counter-signal class and matching scope; manual gap if none found |
| Qualitative-only observations | Separate descriptive context from quantitative claims | Original narrative and no invented numeric inference |

BUILD_10K's issue codes are mapped exhaustively. If a future quality-contract revision introduces an unknown issue code, BUILD_10L fails closed rather than quietly discarding it.

The queue separately creates a human task for each BUILD_10K scope in which **distinct operator-declared original roots and publisher labels** have opposing polarity. The scope is carried forward as an exact structured record of indicator, unit, geography, year, NAICS vintage/code and methodology. It cannot be treated as a verified disagreement.

## Priority and size constraints

- **P0:** Fundamental human validation and high-consequence interpretive blockers (primary factual attribution, any alleged direct opposition, suppression, unverified NAICS crosswalk and internally conflicting operator tags).
- **P1:** Date/period alignment, methodology, present-year evidence, source independence/republication, missing comparable data and counter-search design.
- **P2:** Correct treatment of qualitative context.
- Priority means **review order**, not market impact, business urgency, investment opportunity, numeric confidence or automatic task execution.
- The maximum is **72 displayed tasks**, drawn deterministically from up to 30 source notes and eight signal types. If more are generated, \`summary.omittedForBound\` and \`incompleteTaskList=true\` explicitly disclose the omitted lower-priority work. Nothing silently becomes "verified."
- Tasks are sorted first by P0/P1/P2, then research signal order, issue code and stable ID; annotation order does not alter the packet.

Each task carries its diagnostic code, signal, manual research question, required proof, related operator-declared source references and pending status. All task booleans remain \`executed=false\`, \`rightsApproved=false\`, \`sourceIndependentlyVerified=false\`, \`resolvesMarketDirection=false\` and \`publicationEligible=false\`.

## Implementation files

- \`shared/offlineEvidenceGapQueue.js\` — deterministic pure function \`prepareOfflineEvidenceGapQueue(input)\` and conservative Markdown renderer.
- \`scripts/prepare-evidence-gaps.mjs\` — local-only CLI; fictional demo or one safe local input. Optional no-clobber, Git-ignored JSON report.
- \`tests/offline-evidence-gap-queue.test.mjs\` — synthetic cases for source lineage, actual-scope tasks, NAICS and suppressed values, incomplete source cards, dataset-hypothesis falsification, deterministic ordering, hostile input/forged approvals, bounded overflow, symlinks, unsafe filenames and CLI.
- \`package.json\` — adds \`research:evidence-gaps\` and syntax checks to the existing no-deploy CI.
- \`.gitignore\` — ignores private \`*.operator-evidence-gap-report.json\`; the input \`*.operator-evidence-quality.json\` was already ignored in BUILD_10K.
- The **same fictional six-card input** at \`examples/synthetic.evidence-quality.json\` is reused. No copy of the operator's real Census ZIP or private dossier is committed.

### GitHub demo (no PowerShell required for CI)

From \`phase2-market-intelligence\`:

    npm run research:evidence-gaps

To generate the queue from an operator's **local**, previously reviewed 10K JSON file:

    node scripts/prepare-evidence-gaps.mjs --input-file local.operator-evidence-quality.json

Optional local output, created with exclusive no-clobber flag and ignored by Git:

    node scripts/prepare-evidence-gaps.mjs --input-file local.operator-evidence-quality.json --save-report-file local.operator-evidence-gap-report.json

The command does **not** download any cited source. The CLI rejects traversal, duplicate/unknown switches, oversized or symlinked input, invalid UTF-8/JSON, forged approved evidence, executable flags and unsafe output names.

## Always-blocked release and budget boundaries

- \`sourceCollectionEnabled=false\`, \`sourceAccessApproved=false\`, \`productionReady=false\`, \`decisionReady=false\`, \`publicationEligible=false\`, \`marketDirectionEstablished=false\`, \`independentCorroborationEstablished=false\`.
- \`networkRequests=0\`, \`searchEngineRequests=0\`, \`paidModelCalls=0\`, \`cloudflareWrites=0\`, \`d1Writes=0\`, \`scheduledTasksCreated=0\`.
- No real publisher access rights, Census 2023 ZIP release authentication, 2017/2022 NAICS crosswalk, 2026 CapEx demand, government-data conclusions, company identities or market thesis are established.
- The $5/month Cloudflare spend target remains a goal, **not a guaranteed enforced cap**.
- Frozen Phase 1/Part 1 branches and production Workers/D1 remain untouched.

## Next safe milestone

Upon GitHub CI acceptance, proceed to **BUILD_10M — Offline operator review completion protocol**: a bounded, evidence-linked template in which humans can document attempts to resolve queue tasks without claiming that their own checks cryptographically authenticate publisher bytes or grant access rights. Alternatively use the queue manually with verified sources before any analysis phase. Never auto-fetch publishers or convert an unchecked task into an approved market conclusion.

Progress estimates remain **Phase 2 Part 1 100% frozen; Part 2 ~65%; Part 3 0%; overall Phase 2 ~55%** until material source and production-readiness criteria genuinely advance.

## BUILD_10L source-only acceptance — 2026-10-14

- Feature code SHA after focused test fix: `0ebb292e60186feb6f2e9c5133428ae08ad30847`.
- [GitHub Actions CI 38593194755](https://github.com/KaranBarua01/CHUCK/actions/runs/38593194755): **SUCCESS**. Full source tests, local isolated D1 safeguards, frozen-branch checks and three API/Collector/Analyst Worker dry-runs passed.
- Earlier commit `916f305246957e859818c7c5601dc24110f35999` had 458/459 passing tests; the only failure was a case-sensitive assertion for the CLI `--help` message. Corrected without changing source-access or analysis behavior.
- This accepts **offline engineering only**. No verified external market evidence, source approval, collection activation, Census ZIP access, paid call, production deployment or D1 write occurred. Dataset and market-publication gates remain blocked.
- Next safe milestone: BUILD_10M bounded human research checklist completion (not cryptographic authentication and not an LLM market verdict). Estimates remain Part 2 ~65%, overall ~55%, Part 3 0%.
