# BUILD_10N — Integrated Offline Research Workspace Pilot

**Engineering date:** 2026-10-14  
**Branch:** `phase2/market-intelligence-collection`  
**Type:** End-to-end source-only pilot, **not** a deployed LYNX/CHUCK website or production market-intelligence service.  
**Scope:** Existing BUILD_10K quality, BUILD_10L research gaps and BUILD_10M human activity; synthetic demonstration and bounded local user inputs only. ZERO live publisher fetches, searches, Cloudflare production operations, paid models, D1 writes, API keys or company collection.

## What it does

A single CLI action assembles a useful operator-facing **research workspace** from the original unverified evidence and any associated human activity:

1. **Evidence-quality diagnostics (10K):** number of reported source cards, original-document families, syndicated duplicates, missing/suppressed values, stale publication dates, mismatched scope and possible opposing *operator tags*. These are **not** objectively verified observations.
2. **Prioritized research questions (10L):** bounded P0/P1/P2 human-check tasks, declared primary-source pointers and necessary definition/vintage/methodology evidence. Priority is review order, not market importance or confidence.
3. **Human-review activity (10M):** four allowed manual activity outcomes and operator-cited documents, preserving all tasks still awaiting review. A human saying "I read the document" is not independent publisher authenticity, rights clearance or factual verification.
4. **One integrated snapshot (10N):** per-signal panels, a shared worklist, a 12-item highest-priority preview, reasons conclusions are blocked, and optional script-free, self-contained HTML suitable for opening **locally**.

All sections derive from the **same input**; no manual copying among intermediate 10K/10L/10M reports is required. The source-only integration calls `assessOfflineEvidenceQuality`, `prepareOfflineEvidenceGapQueue`, and `prepareOfflineHumanResearchReport` itself, checking common as-of date, task identities and bounds. It **does not** accept a user-manipulated 10K report, approved 10L queue or precomputed 10M activity report as a substitute for original input.

## Pilot input modes

| Mode | Exact data | Expected result |
| --- | --- | --- |
| `--demo` | Committed six-card fictional evidence + four fictional manual notes | Complete end-to-end demo; **0** verified claims |
| `--from-quality-file local.operator-evidence-quality.json` | Validated original 10K operator input | Integrated report with **zero** human activities logged; all tasks await manual review |
| `--input-file local.operator-human-review.json` | Validated original 10M `{version,evidence,reviews}` input | Integrated report with current operator activity, with any untouched tasks preserved |

Input constraints are inherited: 10K's bounded source list and annotations; 10L's P0/P1/P2 tasks capped at 72, explicit overflow; 10M's four manual outcomes and at most three claimed citations for an eligible activity. CLI accepts a safe basename and reads only local files, max 64 KiB for quality input and 256 KiB for review input, with strict JSON and symlink/path-traversal rejection.

Outputs remain **non-executable**:

- stdout Markdown research workspace (by default, no local files are created).
- Optional **ignored** `*.operator-workspace-report.json` structured snapshot with source-only status.
- Optional **ignored** `*.operator-workspace.html` static, mobile-friendly HTML page generated entirely offline, with inline local-only CSS, no JavaScript, CDN, external fonts, images, forms, remote requests or clickable publisher links. The HTML includes a restrictive Content Security Policy.
- Output creation is explicit via `--save-report-file` and/or `--save-html-file`, uses exclusive no-clobber writes and checks preexisting outputs before writing.

The HTML is a **static research-view export**, not a functioning browser-based authenticated dashboard. It does not send notes to GitHub or Cloudflare, persist task completion, provide network navigation, or dynamically update. Those are later, permissioned product decisions.

## Run the fictional integrated demo

In the GitHub repository's `phase2-market-intelligence` directory:

    npm run research:workspace

For a local preview with a static HTML export (optional):

    node scripts/preview-research-workspace.mjs --demo --save-html-file demo.operator-workspace.html

For structured JSON as well (optional):

    node scripts/preview-research-workspace.mjs --demo --save-report-file demo.operator-workspace-report.json --save-html-file demo.operator-workspace.html

A real operator-supplied **offline** 10M review input, never auto-fetched:

    node scripts/preview-research-workspace.mjs --input-file my.operator-human-review.json --save-html-file my.operator-workspace.html

All output remains explicitly unverified. **Do not upload private raw source documents or local CBP ZIPs to GitHub.**

## Integrated safety guarantees

- Source identity, release bytes, original publisher custody, editorial independence, data reuse permission and numeric content are **not independently authenticated**.
- Opposing human labels never establish verified contradictions; copied articles never create extra independent primary evidence.
- Suppressed and missing observations stay unknown, never inferred zero; incompatible units, geography, years, methodology or 2017/2022 NAICS codes are never automatically joined.
- Even a human-reviewed task remains open for independent verification, legal-use and publication checks; the workspace counts **operator activity**, not completed factual investigations.
- If more than 72 tasks are proposed, the workspace marks the queue **incomplete** and reports how many tasks remain undisplayed.
- Data may be historically 2023; the workspace cannot assert 2026 industrial growth, investment, CapEx, company identity or market direction.
- `sourceAccessApproved=false`, `sourceCollectionEnabled=false`, `marketDirectionEstablished=false`, `decisionReady=false`, `publicationEligible=false`, `productionReady=false`; every publisher/search request, paid model/API call, scheduled check, production Cloudflare/D1 mutation is **0**.
- The Cloudflare $5/month target is **not** a hard billing ceiling; no new spend is authorized.

## Implementation files

- `shared/offlineResearchWorkspace.js`: deterministic integration, fail-closed report builder, Markdown renderer and escaped static HTML renderer.
- `scripts/preview-research-workspace.mjs`: local-only CLI and optional ignored no-clobber exports.
- `tests/offline-research-workspace.test.mjs`: full synthetic end-to-end integration, task lineage, opposition, missing/suppressed data, NAICS mismatch, partial review, over-cap worklists, input forgery, renderer safety, inert HTML, output isolation, symlinks and traversal checks.
- `package.json`: `research:workspace` demo command and syntax validation in existing no-deploy CI.
- `.gitignore`: local structured/HTML workspace outputs only.
- `docs/PART2_PROGRESS.md`, `docs/CHUCK_CANONICAL_HANDOFF.md`, `README.md`: build acceptance and next safe work.

The established six-card **fictional** evidence and four **fictional** review notes are reused. No new real dataset or publisher request is involved.

## Verification criteria

BUILD_10N is accepted as **offline engineering only** when commit-specific GitHub Actions CI passes the full Node source-test suite, frozen-branch safeguards, isolated local D1 proofs and the three Worker dry-runs. A rendered HTML view is *not* evidence that production or original-data verification occurred.

**Next meaningful choice after CI:** run a tightly permissioned operator usability session with fictional notes or existing private offline inputs, then decide whether a separately approved local/website UI integration should be built. Do not fill time with repetitive source-authentication paperwork. Actual Census 2023 ZIP-byte authenticity, host-specific automated access/robots policies, and cross-vintage comparability remain blocked under BUILD_10J. Any real live source collection, production D1/Worker release, paid API/LLM, browser automation or harvesting requires separate scoped authorization.

Approximate engineering progress remains **Phase 2 Part 1 100% frozen; Part 2 ~65%; Part 3 0%; whole Phase 2 ~55%**. These numbers measure engineering completeness, not operational readiness or achieved market insight.

## Source-only GitHub CI acceptance — 2026-10-14

- **Accepted feature SHA:** `22ddb97727a0a7bd56e60cc4e0dc573da4e10e33`.
- **GitHub Actions:** [38600899731](https://github.com/KaranBarua01/CHUCK/actions/runs/38600899731) — **SUCCESS**: all source/negative/integration tests, local isolated D1 checks, frozen-branch checks, and API/Collector/Analyst Worker dry-runs.
- The initial code commit `9ae80695a25d67b36a29e7fabaa64ef2fe0d3fca` failed one new synthetic cap-test fixture because the demonstration URL did not match the declared source origin (486/487 tests passed). The next commit changed only that test URL; it did **not** weaken any source-origin policy.
- Static HTML can be created by explicit local CLI request; the CI test validates that it is inert and correctly marks the evidence as fictional/unverified. **No website was deployed or connected**.
- The 10K, 10L and 10M underlying sources are unchanged. No publisher ZIP/data fetch, Census API request, paid model, production D1/Worker operation or operator-local 10I import replay.
- BUILD_10N is **ACCEPTED AS OFFLINE ENGINEERING ONLY**. Independent source custody, original release bytes, host-use terms, factual market findings and production access remain blocked. Engineering estimates hold: Phase 2 Part 1 100% frozen, Part 2 ~65%, Part 3 0%, overall ~55%.
- **Next safe step: BUILD_10O** — fictional/local UX walkthrough and optional isolated read-only LYNX front-end design; no live deployment or external data access unless separately approved.
