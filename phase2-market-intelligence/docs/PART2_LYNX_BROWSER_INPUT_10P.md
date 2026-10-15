# BUILD_10P — Browser-Native Offline Evidence Import for LYNX

**Date:** 2026-10-15  
**Branch:** phase2/market-intelligence-collection  
**Status at implementation:** source-only, commit-specific CI required for engineering acceptance  
**Production permissions:** NONE. No publisher fetching, search, paid models, real Census ZIP import, remote D1, Workers, deployment, secrets, API keys, or billed services.

## Product milestone

BUILD_10O delivered an interactive single-file LYNX research viewer that could display an *already generated* BUILD_10N JSON report. Generating that report still required a Node CLI or equivalent local tooling. **BUILD_10P removes that CLI dependency for existing offline evidence files** while preserving the accepted source-validation semantics.

An operator can download the existing standalone `lynx-pilot/index.html`, open it in a normal browser, choose a private local JSON file, and have the browser recompute the accepted **10K quality → 10L research gaps → 10M manual review → 10N integrated report** entirely in memory.

This is a meaningful increase in *browser usability*, not proof of source legitimacy or a production service. The page never signs in, saves to cloud, accesses publishers, analyzes the internet, calls ChatGPT, or produces an economic recommendation. Human-supplied evidence remains unverified.

## Accepted original input formats

The local file picker accepts only these exact safe suffixes and caps:

| Input basename suffix | Size maximum | Operation |
| --- | ---: | --- |
| `*.operator-evidence-quality.json` | 64 KiB | Validate original BUILD_10K quality input, synthesize empty 10M review draft and build 10N report (zero human activity) |
| `*.operator-human-review.json` | 256 KiB | Validate original BUILD_10M review input, regenerate every quality/research task and show the 10N report with logged human activity |
| `*.operator-workspace-report.json` | 512 KiB | Retain BUILD_10O behavior for an already-generated, strictly blocked BUILD_10N report |

All filenames must be ordinary safe basenames; unsafe paths, ZIPs, generic JSON, and other suffixes are rejected. Failed import leaves the previous view intact. The old five-task **FICTIONAL UI sample** is still available with *Restore fictional example*. It is illustrative and cannot masquerade as a full real workspace report.

### No terminal needed for the browser demonstration

1. In GitHub, open `phase2-market-intelligence/lynx-pilot/index.html` on the isolated dev branch.
2. Use **Download raw file** and open the saved HTML in a modern browser (local `file://` path). GitHub's file viewer is **not** a hosted LYNX service.
3. Browse the five-task fictional demonstration and filters.
4. To display an actual existing local **offline** research packet, click **Open offline evidence or research JSON** and select an allowed filename above. CHUCK recomputes the original source rules in-browser; it does not fetch any cited URL.
5. The new view shows the full accepted 10N worklist, including source-origin roots, measurement issues, priorities, human activity and blocked-market reasoning.
6. **Restore fictional example** discards the in-memory imported view. Nothing was uploaded to GitHub or Cloudflare or stored between browser sessions.

The previous CLI workflow remains supported for developers but is no longer necessary to *view and compute* the integrated workspace from an existing 10K or 10M JSON input in LYNX.

## Source-code parity, not a second analysis implementation

To prevent independent browser rules from diverging, the browser contains a **generated inline source core** built from these seven original accepted pure JavaScript modules, in this fixed dependency order:

1. `shared/contracts.js`
2. `shared/taxonomy.js`
3. `shared/offlineMarketBrief.js`
4. `shared/offlineEvidenceQuality.js` (10K)
5. `shared/offlineEvidenceGapQueue.js` (10L)
6. `shared/offlineHumanResearchReview.js` (10M)
7. `shared/offlineResearchWorkspace.js` (10N)

The original modules are *not changed*. Their imports are strictly named, relative, and in a hardcoded allowlist; each is isolated in a closure to avoid name collisions. The zero-dependency Node generator `scripts/build-lynx-browser-core.mjs` transforms **only** those accepted modules into a second local inline `<script id="lynx-source-core">` inside the single HTML file. It forbids unsupported imports, unrecognized exports, external module sources and HTML script terminators. The browser exposes only `LynxOfflineCore.createOfflineHumanResearchDraft` and `LynxOfflineCore.buildOfflineResearchWorkspace` (plus the report mode label) to the existing interface.

CI recomputes that generated block on each branch run and fails if it differs from the checked-in source, so a future change to quality rules **cannot silently leave the browser using an outdated copy**.

In a **trusted developer checkout** (not necessary for users trying LYNX):

    npm run research:lynx-core:check

When an accepted source module changes, a developer can regenerate the checked-in standalone HTML:

    npm run research:lynx-core:write

No npm package dependency, bundler plugin, paid service, network call or API key is installed or required by this generator. If a future source module adds incompatible imports, CI fails closed until a separate reviewed browser-compatibility plan exists. The single-file design avoids the `file://` browser CORS problems of relative ESM imports.

## Fail-closed validation retained

- Source cards require accepted 10K schemas, declared original roots, timestamps, scope units, measurement statuses and correct fictional/operator origins. A future search-result headline or unreviewed provider card is not accepted as validated evidence.
- Missing and suppressed numerical values must remain `null`; no null-to-zero conversion or fabricated numeric trends.
- Historical 2023 figures cannot be declared 2026 demand; mismatched NAICS vintages, year, units, geography and methodology are not automatically crosswalked.
- 10L tasks remain prioritized **manual research**, not automatically executed queries.
- The review log carries bounded operator notes and sources, but cannot grant factual verification or source rights.
- All 10N verdict, collection, budget, analyst and production flags remain blocked; Node-vs-browser report parity is tested on the six-source/four-review fictional fixture.
- Client-side imported 10N reports remain subject to conservative display checks. Those checks **do not cryptographically authenticate** a user-supplied file.
- All DOM rendering uses `textContent`/created elements rather than dynamic HTML. The CSP forbids connections, fonts, image network requests, frames and forms; only local inline JS/CSS are allowed for single-file offline use.
- The browser processes at most one chosen JSON file at a time in memory. It does not cache private notes in local/session storage and does not write them to disk, remote databases, or production Workers.
- No saved credentials, service workers, publisher links, GitHub writes, search API requests, model calls, usage fees or HTTP requests are present in this path.

The no-deployment source-only check deliberately does **not** assert that any user has visually approved the UI in a desktop browser or that a publisher has granted access. Production LYNX hosting would need new authorization, server-side auth, CSP, data source permissions, budget assessment and release controls.

## Tests and CI

Updated `tests/lynx-offline-pilot.test.mjs` exercises the original 10O browser pilot as well as:

- Reproducible inline packaging with `--check`
- Recomputed 10N report **deep parity** between accepted Node modules and the browser bundle for an original 10K and full 10M input
- Input filename/size discrimination (64 / 256 / 512 KiB), invalid ZIPs, file-path strings and unexpected JSON structures
- Browser file picker transitions from fictional demo to original 10K and 10M content without a pre-exported 10N report
- Retained strict rejections of fake approvals, stale/mismatched data, missing/suppressed values and citation tampering
- No network, no persistence, blocked production and safe in-memory behavior after rejected files

`package.json` adds `research:lynx-core:check`, `research:lynx-core:write` and calls the check in existing `npm run check`. The full GitHub source tests also cover frozen-branch safeguards, isolated local D1 and three Worker dry-runs. No new CI secrets or outbound crawling are introduced.

## Risks still open and next milestone

The operator has **not** supplied new evidence authenticating Census 2023 publisher ZIP bytes, the current government release edition, host automation policies, or specific dataset reuse rights. The BUILD_10J host/access/NAICS gates remain OPEN. The Cloudflare approximately **$5/month target is not a guaranteed cap**. Live publisher collection, paid LLM, company searches/harvesting, production D1/Workers and market analysis remain disabled. Phase 2 Part 3 has not begun.

After successful feature CI, the next useful step is a **human usability walkthrough of the downloaded LYNX page on fictional data and the new offline import flows**, followed by a decision whether to add a bounded source-entry form in the local browser. Building a live LYNX gateway or deploying production requires a separate explicit approval.

**Engineering percentages:** Phase 2 Part 1 100% frozen, Phase 2 Part 2 ~65%, Phase 2 Part 3 0%, overall Phase 2 ~55%. The UI milestone alone does not remove source-authentication blockers.

## Feature acceptance — 2026-10-15

- **Accepted feature SHA:** `bb3463dd16f7275868fa9903f2050b208b487968`.
- **Passing full GitHub Actions:** [38724322532](https://github.com/KaranBarua01/CHUCK/actions/runs/38724322532) — **SUCCESS**. All 502 source tests, isolated local D1 safeguards, frozen-branch checks, API/Collector/Analyst Worker dry-runs, and generated-browser-core parity checks passed.
- The initial 10P code commit `d3fc8d6cd22ee7edde98e810cb480eac243c6865` passed 501/502 source tests. The only failure was an assertion expecting the longer fictional label while the UI displays `FICTIONAL UI DEMO`. The subsequent commit corrected that test only; no browser runtime logic or validator rules were relaxed.
- Input types (original 10K, original 10M, existing 10N) are supported entirely in the standalone HTML, retaining their respective file-size ceilings and strict input validation. No CLI-generated intermediary report is required for 10K or 10M.
- **No** live publisher retrieval, additional source permission, real Census ZIP replay, local operator data upload, AI/ChatGPT API use, paid service, production Cloudflare Worker/D1 change or deployment took place.
- **Next:** BUILD_10Q, a user-directed, source-only guided local evidence-entry form after a fictional LYNX usability walkthrough. Real-source provenance, publishing and market analysis remain blocked. Part 2 ~65%, Phase 2 ~55% overall.
