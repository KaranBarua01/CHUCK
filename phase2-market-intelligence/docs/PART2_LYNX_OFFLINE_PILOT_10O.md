# BUILD_10O — LYNX Read-Only Offline Interface Pilot

**Engineering date:** 2026-10-14  
**Branch:** \`phase2/market-intelligence-collection\`  
**Status:** New isolated browser-only interface, source-only development; GitHub feature CI must pass before acceptance.  
**Canonical base:** BUILD_10N accepted source SHA \`22ddb97727a0a7bd56e60cc4e0dc573da4e10e33\` with successful CI \`38600899731\`.  
**Production permissions:** NONE. No publisher fetch, search engine use, AI, D1 mutation, Cloudflare deployment, API tokens or new billed resources.

## Why this step

BUILD_10K checks unverified source comparability and opposing operator labels. BUILD_10L builds a prioritized manual evidence-gap worklist. BUILD_10M records strictly unverified human activity. BUILD_10N combines all three into a single blocked/offline report and a static script-free HTML export, but the CLI was still needed to produce that report.

BUILD_10O provides a **first actual local LYNX browser interface** to review the accepted 10N output. Unlike 10N's script-free export, this pilot supports strictly local *interaction* without connecting to any service. It is NOT a deployed website, authenticated user product, ChatGPT browser wrapper, live collector, or market-analysis engine.

## Existing system isolation

The repository already has a separate \`dashboard/index.html\` ("Chuck — Control Room") that may request same-origin \`status.json\` for operational status snapshots. **Do not change or reuse that dashboard's refresh behavior for this pilot.** Existing \`docs/LYNX_API_V1.md\` prohibits exposing the \`MI_API_TOKEN\` operator secret to browser JavaScript. The LYNX browser pilot never contacts the current Phase 2 API, status endpoint, publishers, GitHub, Cloudflare, or ChatGPT. Frozen Phase 1 and Part 1, and existing Workers, are not modified.

## What is delivered

One checked-in, ready-to-download standalone browser file:

\`phase2-market-intelligence/lynx-pilot/index.html\`

It embeds locally:
- Dark LYNX-styled, responsive interface (no CDN, fonts or external assets)
- Illustrative **five-task fictional UI sample**, referencing the existing synthetic 10K–10M research concepts without claiming to be the complete 10N worklist
- Sidebar pages: Overview, Research queue, Human activity, Blockers
- Source-card summaries and evidence-quality research lenses
- Free-text task search, P0/P1/P2 review-order filter, research-angle filter and human-activity filter
- Clickable task details showing exact research question, required proof, human-reported notes, next manual action, and declared source IDs as inert text
- Local \`<input type="file">\` accepting a previously generated **BUILD_10N** \`*.operator-workspace-report.json\`
- Demo reset with no saved state or service calls

All uploaded JSON stays inside browser memory for the current page. The local file picker reads at most **512 KiB**, requires a \`.json\` basename, parses strict JSON and rejects reports claiming any source/market/production approvals. Nothing is transmitted, stored, or published.

The built-in demo is explicitly **illustrative**, not the full canonical 10N report: it shows five representative fictional tasks, of which four simulate logged operator activities and one is awaiting review. It preserves the canonical review priorities for competing demand measurements, suppression, NAICS code-specific crosswalk, date verification and qualitative-only context. To inspect the exact 10K/10L/10M generated task list, the operator must import a full 10N structured JSON report.

## How to use without PowerShell

1. Open the single source file in GitHub:
   \`phase2-market-intelligence/lynx-pilot/index.html\` on branch \`phase2/market-intelligence-collection\`.
2. Choose GitHub's **Download raw file** action (or Raw and Save As), then open the saved \`index.html\` directly in a modern browser.
3. The LYNX fictional demo renders immediately. Use the left navigation; search/filter the research queue and inspect tasks.
4. To inspect a complete local BUILD_10N report, click **Open local BUILD_10N JSON** and select a previously generated file matching \`*.operator-workspace-report.json\`. The file is read locally; it is not uploaded.
5. Choose **Restore fictional example** to clear the in-memory imported view.

This experience needs **no terminal or PowerShell** for the fictional demo. A full 10N JSON report still has to be generated using the accepted 10N offline tooling; this interface is a **read-only viewer**, not a pipeline runner or evidence editor.

GitHub will display HTML source in its repository viewer; it does NOT automatically host this page as a website. Opening the downloaded file locally is required; no GitHub Pages/Cloudflare deployment has been authorized.

## Data contract and adversarial boundaries

Only imported records with:
- \`mode: chmi-integrated-offline-research-workspace-v1\`
- \`status: OFFLINE_SYNTHETIC_OR_OPERATOR_RESEARCH_NOT_VERIFIED\`
- \`inputKind: ORIGINAL_10M_UNVERIFIED_REVIEW\`
- \`origin: fictional_demo\` or \`operator_supplied\`
- All independent verification, rights, market conclusion, publication, source collection, production and analyst flags false, all request/write/model counts zero
- Source signals and at most 72 tasks with coherent P0/P1/P2/accounting, unapproved declared sources and unverified research states

are allowed into the viewer. This is a *display hygiene filter*, **not cryptographic proof that a user-imported JSON was actually produced by CHUCK**. The browser cannot prove the original source bytes, rights or factual accuracy. A user may forge an internally consistent unverified report. For trust in a real market conclusion, an independent source-authentication and methodology review outside this UI is still necessary.

Untrusted data are displayed exclusively with DOM \`textContent\` and created elements. There is no dynamic \`innerHTML\`, injection of HTML/JS, external source link navigation, scraping, token handling, local/session storage, service workers, image requests, fetch/XHR/WebSocket, network polling or backend writes. The static page includes a restrictive Content-Security-Policy with network connections denied. Inline JavaScript and CSS are currently allowed to keep the pilot a **single locally opened file**; this is **not the final hardened deployment CSP**. Hosting in production would require separately designed authorization, strong CSP, real-data policy, secure deployment, and budget checks.

Always show the persistent warning "UNVERIFIED RESEARCH / NOT A MARKET VERDICT" even if an imported report looks internally consistent. Never enable result publishing by changing a browser flag.

## Automated source-only acceptance

\`tests/lynx-offline-pilot.test.mjs\` uses Node's built-in \`vm\` and a minimal DOM stub to exercise:

- Standalone markup, navigation, local file picker and persistent unverified messaging
- Fictional demo labeling, coherent sample activities, safety defaults
- Acceptance of a **real generated offline 10N structured report** computed by the accepted source modules using fictional fixtures
- Rejection of forged source approvals, model calls, publisher downloads, fabricated market verdicts, mismatched priority counts or verified task flags
- Research filtering, search, selection, reset and browser event handlers
- Retention of an existing view when an invalid, oversized or falsely approved local file is rejected
- Untrusted HTML-looking text shown only as text nodes, never rendered into markup
- Absence of network, storage, token, service-worker, embedding or publisher link hooks

The established branch-only GitHub Actions suite already invokes \`npm test\` and so runs the new tests plus existing frozen-branch checks, isolated local D1 validation and all three Worker dry-runs. **No deployment workflow is triggered by this source-only milestone.**

## What stays unresolved

- Original Census 2023 CBP ZIP-byte identity, release/edition, host-specific automated-use restrictions, rights and code-vintage interpretation remain open in BUILD_10J.
- The $5 Cloudflare cost target is a goal, not an enforced monthly spending cap. Nothing here creates new billed resources.
- No live research collection, company identification, publisher scraping, paid API/LLM, LYNX sign-in, secrets, cloud D1 writes, production Worker deploys or market publication.
- Part 3 evidence-grounded economic reasoning and market conclusions remain unimplemented.
- The separate existing operations dashboard and its same-origin status refresh remain unchanged.

**Next safe product decision after CI:** operator can download/open the standalone pilot and judge navigation and research workflow using fictional inputs. Only after that decision should we plan a secure *read-only server-side LYNX gateway* or a richer browser interface, with explicit production/budget/network authorization first. Avoid creating another redundant provenance worksheet.

Engineering estimates remain Phase 2 Part 1 100% frozen, Phase 2 Part 2 ~65%, Phase 2 Part 3 0%, overall Phase 2 ~55%, until actual publisher provenance and live collection readiness change.

## BUILD_10O source-only CI acceptance — 2026-10-14

- **Feature SHA:** `d42c6af9af40687a999443da8098fd9cce216394`.
- **Passing GitHub Actions:** [38606693002](https://github.com/KaranBarua01/CHUCK/actions/runs/38606693002), **SUCCESS**. The new browser DOM-model tests, full source suite, isolated local D1 checks, frozen-branch protections and three Wrangler Worker dry-runs passed.
- The initial commit `3e50ff436b0c88021a3eaa74ddc037028ce15fa9` passed 494/496 tests. The two failures were test-only assumptions: a hand-built mock DOM lacked a page-initialized text label, and one test modified a frozen report. Only the test harness was corrected; there was **no relaxation** of source-trust, network or production gates.
- The browser page is one **standalone, locally opened** HTML source file. Its demo is five representative, **FICTIONAL** questions; a full 10N worklist requires choosing a previously generated local report. No CI test proves that a human visually approved the layout in a desktop browser.
- Existing operations dashboard status-fetch behavior, Phase 1/Part 1 frozen code, API secret, D1 resources, deployed Workers and publisher endpoints were not changed. No paid or production service was used.
- **BUILD_10O ACCEPTED AS SOURCE-ONLY UI ENGINEERING**, not a live LYNX product, authenticated real market intelligence, or authorization to fetch a source.
- **Next:** BUILD_10P browser-native computation of the accepted offline source pipeline from local input, eliminating pre-export dependency; first test 10O usability with the fictional page. Every source-authentication and market-publication gate remains disabled.

Engineering estimates remain Part 1 100% frozen, Part 2 ~65%, Part 3 0%, whole Phase 2 ~55%.
