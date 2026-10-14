# BUILD_10M — Offline Human Research Review Activity Protocol

**Implementation date:** 2026-10-14  
**Branch:** `phase2/market-intelligence-collection`  
**Scope:** Non-executing, operator-entered activity log linked to recomputed BUILD_10L research gaps. **NOT factual verification, publisher permission, production readiness, economic conclusions or a source authentication protocol.**

## Purpose and safety distinction

The accepted BUILD_10L queue contains prioritized P0/P1/P2 manual questions about source attribution, measurement definition, publication dates, suppression, reprints, independent counter-evidence and NAICS classification. BUILD_10M allows an operator to **record what they attempted**, attach bounded pointers and declare unresolved or disputed observations.

A person claiming to have inspected a page **does not establish** original publisher ownership, cryptographic authenticity, copyright/usage authorization, factual accuracy, NAICS comparability, independence, investment opportunity, or current-year market growth. All reported citations are **untrusted references only**. This feature does not validate or fetch those URLs.

## Inputs: do not trust a prefilled "approved" report

Input must be exactly `{ version, evidence, reviews }`, with:

- `version`: `chmi-offline-human-research-review-input-v1`;
- `evidence`: original BUILD_10K `chmi-offline-evidence-quality-input-v1` object, inherited from accepted offline briefs;
- `reviews`: at most 72 operator-written records, each identifying one **existing** bounded BUILD_10L task ID.

The module recomputes BUILD_10K and BUILD_10L on every call, so the user cannot insert new task IDs, manufactured verified sources, different priorities, magic approval flags, or a precomputed authenticated report. Duplicate IDs and task IDs omitted by BUILD_10L's 72-task display cap are rejected. Partial reviews are allowed; untouched tasks remain explicitly awaiting human review.

Every recorded review has **exact** fields:

| Field | Format | Meaning |
| --- | --- | --- |
| `taskId` | Existing exact 10L task ID | Links to deterministic research gap, never new identity |
| `outcome` | One of four manual states below | Operator activity, NOT a verified conclusion |
| `checkedAt` | Strict UTC ISO second in source brief window (last 90 days ending `evidence.brief.asOf`) | Operator-declared activity time, not proof a visit occurred |
| `notes` | 30–500 plain characters | What the human reports observing or attempting |
| `limitations` | 30–500 plain characters | What remains unverified, inaccessible or contradictory |
| `nextAction` | 30–500 plain characters | Explicit follow-up human research needed |
| `citations` | 0–3 strictly bounded pointers | Human-reported public HTTPS documents; no network verification |

Allowed outcome meanings:

1. `manual_document_checked`: 1–3 manually claimed citation pointers. A note was recorded, **not** a source authenticated or a gap independently resolved.
2. `manual_conflict_noted`: 2–3 distinct human-reported citation URLs. Apparent discrepancy requires external methodology and independence checks.
3. `manual_evidence_not_located`: no citations. A reported search/inspection failure, **not** evidence that no such publication exists.
4. `manual_deferred`: no citations. Review was postponed, never auto-cleared.

Citation pointers have exact `url`, `title`, `section`, `publisherLabel`, `publishedOn` fields. URL must be canonical public `https://` with an ASCII hostname and ordinary path; no IP literals, localhost, credentials, query strings, fragments, encoded path escapes or custom ports. This conservative first version may not represent publisher documentation URLs that rely on query parameters. Those remain a manual unresolved limitation, not a reason to loosen the safety gate without review. `publishedOn` is YYYY-MM-DD or null; null does not become the operator `checkedAt` date. URLs are never opened, downloaded, or authenticated. Two URLs, even with different claimed publishers, do **not** prove independent observations.

Unknown fields (including `approved`, `verified`, `sourceAccessApproved` or `productionReady`) are rejected. Input size is bounded at 256 KiB, the original source note at 64 KiB; local filenames must meet the strict ignored suffix.

## Deterministic report

Every source-quality issue and generated task remains in the queue. The activity report overlays accepted operator records on these tasks without changing original task priority, required proof, scope, lineage or status flags. Unrecorded work remains `AWAITING_HUMAN_REVIEW`; recorded work becomes `OPERATOR_ACTIVITY_LOGGED_UNVERIFIED`.

Summary separately reports:

- Proposed, displayed, capped-out and still-awaiting tasks.
- Four **manual** outcome counts; these are activity logs, not completed verifications.
- Independently verified tasks = 0, publisher byte authentication = false, source approvals = 0, market decisions = 0.
- Any omitted tasks because the BUILD_10L bound was reached stay explicitly unreviewed.

The renderer refuses attempts to attach verified, executable or production-ready flags. Text appears escaped in Markdown, including operator notes and titles. Suppressed metrics remain null in the original quality input; no historical 2023 CBP figure can be converted to present demand by writing a citation.

## Code and synthetic demonstrations

- `shared/offlineHumanResearchReview.js`: pure `createOfflineHumanResearchDraft`, `prepareOfflineHumanResearchReport` and guarded Markdown renderer.
- `scripts/review-human-research.mjs`: offline CLI, input and output bounds, symlink and traversal protection, exclusive no-clobber writes.
- `examples/synthetic.human-research-activity.json`: four **FICTIONAL** manual review outcomes, all marked as unverified; reuses 10K fictional source cards.
- `tests/offline-human-research-review.test.mjs`: deterministic validation and negative cases, forged approvals, dates, URL token/host injection, duplicate task references, missing evidence, CLI protections and all-zero execution flags.
- `package.json`: `research:human-review` command and source syntax checks in existing GitHub Actions.
- `.gitignore`: ignores private local `*.operator-human-review.json` and `*.operator-human-review-report.json`; synthetic committed files have a separate basename.

### Source-only demo — no PowerShell or API keys needed for GitHub CI

From `phase2-market-intelligence`:

    npm run research:human-review

Generate a private local **empty draft** from an operator's existing 10K input:

    node scripts/review-human-research.mjs --from-quality-file my.operator-evidence-quality.json --save-draft-file my.operator-human-review.json

The user may edit that ignored draft's `reviews` array by hand, then preview it:

    node scripts/review-human-research.mjs --input-file my.operator-human-review.json --save-report-file my.operator-human-review-report.json

`--input-file` cannot overwrite or create a draft; all files are no-clobber and Git-ignored. No real source files are uploaded or consumed in GitHub-hosted CI. The demo remains entirely fictional.

## Outstanding blockers and what comes next

- **BUILD_10J remains open**: exact official Census ZIP publisher-byte identity, archive edition changes, exact bulk host access/robots restrictions, reuse and code-specific 2017/2022 NAICS crosswalk are not independently resolved.
- No web/publisher search, paid LLM/API, API key request, bulk scraping, company harvesting, production Cloudflare Worker, or production D1 operation is enabled by a human review note.
- The $5 Cloudflare cost target is aspirational, **not** a guaranteed billing cap.
- Part 3 interpretive analysis and any publishable market conclusion remain blocked.
- A sensible next *new capability*, after successful GitHub CI, is a strictly source-only operator research **decision ledger and verification threshold specification** that distinguishes manual work evidence from independently confirmed and legally usable observations. It must not grant that verification automatically. An alternative is to stop coding and gather approved independent original evidence manually, under separately reviewed source rules.

Engineering percentage estimate stays: Part 1 100% frozen, Part 2 ~65%, Part 3 0%, Phase 2 overall ~55%. Source-only feature acceptance does not equal live market intelligence.

## CI acceptance — 2026-10-14

- Accepted source-only feature SHA: `5c935c695bf555d50b62048d47fdecc21f549888`.
- Full [GitHub Actions CI 38595874267](https://github.com/KaranBarua01/CHUCK/actions/runs/38595874267): **SUCCESS**. The new negative tests, fictional demonstration, source suite, isolated local D1, frozen-branch checks and three Worker dry-runs passed.
- These results verify offline engineering, **not actual publisher documents**, reuse rights, source ZIP bytes, independent corroboration, or a market conclusion.
- No publisher GET, Census ZIP reread, paid API/LLM, production database write, Worker deployment or new Cloudflare resource.
- BUILD_10M code is accepted. Next safe milestone: **BUILD_10N integrated offline research-workspace pilot** with unverified synthetic data only. Engineering estimates stay Part 2 ~65%, overall Phase 2 ~55%, Part 3 0%.
