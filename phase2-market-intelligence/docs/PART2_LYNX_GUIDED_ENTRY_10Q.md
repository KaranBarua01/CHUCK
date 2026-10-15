# BUILD_10Q — Guided Local Evidence Entry in LYNX

**Build date:** 2026-10-15  
**Branch:** \`phase2/market-intelligence-collection\`  
**Scope:** Source-only interactive LYNX interface and offline validation adapter. This is not a hosted product, real publisher collector, AI analyst, externally authenticated dataset or market-direction verdict.  
**Acceptance:** Exact feature GitHub Actions CI must be successful before recording source-only engineering acceptance.

## What BUILD_10Q changes for the operator

BUILD_10P could process existing validated JSON inside the standalone LYNX browser interface. The remaining friction was creating original 10K evidence JSON by hand. BUILD_10Q adds a fifth workspace page, **Build research**, which guides the operator through a new local research case and lets them add, remove and optionally **explicitly download** their own evidence notes without editing JSON or running a CLI.

It reuses the accepted **10K → 10L → 10M → 10N** source contracts. Human-entered source identities, numeric values, original publication claims and interpretations remain entirely **UNVERIFIED**. Recomputing a research task list does not establish the existence of a URL or any claim of increased industry demand.

### Step 1 — Define a case

The research page collects:

- **Market/sector** (3–120 characters), **region** (2–80), and **research question** (10–500).
- **Snapshot date** (a real UTC calendar date, not in the future), and **lookback days** (1–365).
- One to eight of the canonical demand, capacity, supply, cost, policy, technology, risk, or confidence-context research angles.
- Explicit origin: **Fictional example** (\`.example.org\` URLs only) or **Operator-supplied URL** (public canonical HTTPS hosts; demonstration \`.example.org\` not allowed).

Clicking **Start local research case** immediately runs the accepted 10K/10L/10M/10N validation with **zero sources** and displays missing-evidence tasks rather than inventing research. A case containing notes cannot be silently replaced. **Restore fictional example** clears the in-memory case.

### Step 2 — Add an unverified observation

The source-note form asks for a human-reported publisher, title, HTTPS URL, optional publisher publication date, angle, operator polarity, and a 20–700-character explanation. Expand **Measurement, original document and disclosure details** to specify:

- Claimed original-family label and whether this is a primary document, reprint or operator note. Reuse a family label when two cards reproduce the **same original**; multiple URLs are not automatically independent.
- Indicator and methodology slug IDs; metric units; geography (US or two-digit state FIPS); reference year.
- Disclosure state \`reported\`, \`suppressed\`, \`missing\`, or qualitative \`not_applicable\`.
- Optional 2017/2022 NAICS vintage **paired with** a six-digit NAICS code. Different vintages do not auto-crosswalk.

**Missing or suppressed numbers are strictly \`null\`**, never zero. Qualitative context cannot carry a numeric value or invented reference year. Dates and source identities are validated by unchanged 10K contracts; the original \`sourceId\` is derived automatically with the correct fictional/operator prefix. Capacity remains **at most ten distinct source IDs per local case**. Added notes remain research pointers, not verified sources.

The form collects only *calendar publication dates*. The adapter normalizes a supplied date to \`YYYY-MM-DDT00:00:00Z\` for the existing 10K schema. That midnight is a **date-only placeholder**, NOT a publisher time-of-day asserted or verified. \`capturedAt\` uses the user-selected research snapshot \`asOf\` as a **synthetic bookkeeping value**, NOT a timestamp of a crawler fetch or actual publisher retrieval. Blank publication dates remain \`null\`.

After **Add source note & recompute gaps**, the page shows the source list and updated research angles, priorities, conflicts and validation problems using the exact shared source code. A source can be removed; the original family and evidence checks recompute. Data remain in this browser tab's memory.

### Optional local export

**Save local JSON copy** is a user-triggered download of \`fictional.operator-evidence-quality.json\` or \`local.operator-evidence-quality.json\`. The saved file follows the existing original BUILD_10K contract and can be re-imported through LYNX's existing **Open offline evidence or research JSON** control. The export is bounded to 64 KiB and is never started automatically.

No server, GitHub upload, local/session storage, scheduled task, model call or external document access occurs. The download is the only explicit user-selected local file write; the UI itself does not persist drafts. Closing/reloading the page without downloading **loses unsaved notes**.

## Unchanged architecture and source of truth

New pure adapter: \`shared/lynxGuidedEvidence.js\` — builds strictly shaped 10K input from readable form fields and **always** recomputes \`buildOfflineResearchWorkspace(createOfflineHumanResearchDraft(draft))\`. It does not implement a second, looser validation system, does not authenticate source origins, and never overrides accepted 10K-10N claims or approval flags.

Updated \`scripts/build-lynx-browser-core.mjs\` adds the new adapter as an eighth source-only bundled module, with an explicit import allowlist. The checked-in \`lynx-pilot/index.html\` must contain the exact deterministic generated core; existing \`npm run research:lynx-core:check\` fails if a source adapter or shared rule differs. \`npm run research:lynx-core:write\` is for trusted development checkouts only, NOT an instruction for operators to run PowerShell to preview the browser.

Updated LYNX UI: source-only local forms, research-angle selectors, protected numeric disclosure controls, in-memory case state, remove controls, explicit download and explanatory warnings. Existing Overview, Research queue, Human activity, Blockers and local 10K/10M/10N imports remain available. The original five-task **FICTIONAL UI DEMO** remains separate and accessible via Restore fictional example.

Tested in \`tests/lynx-guided-entry.test.mjs\` alongside existing 10O/10P browser tests:

- Empty-case research gaps, exact original 10K JSON shape and numeric/value requirements
- Genuine Node-vs-bundled-browser module report parity on strictly fictional samples
- Exact-scope opposing **operator tags** (not real contradictions), reprinted roots and historical NAICS mismatches
- Blank/suppressed values, qualitative handling, invalid years, malicious URLs, unsafe custom fields and origin constraints
- Real DOM-event style flows for case creation, add/remove source, resetting, field enable/disable and explicitly initiated downloads
- Invalid input must leave prior draft/view unchanged and must never promote source trust
- Reproducible inline bundling, no network APIs, no dynamic HTML insertion or secret storage

## How to see it, with no PowerShell

Open \`phase2-market-intelligence/lynx-pilot/index.html\` from the dev branch in GitHub. Click **Download raw file** and open it locally in a modern browser. Choose **Build research** on the left. The page starts with fictional example fields. Choose **Start local research case**, then **Add source note & recompute gaps**; switch to Overview or Research queue to see the updated gaps. A downloaded original 10K JSON can be re-imported through the local file picker.

The HTML is **not hosted at LYNX**, the old operations dashboard is not modified, and no Cloudflare Worker, production D1, or paid component was created. Source URLs are displayed but never contacted or navigated to.

## Trust/cost boundaries still open

- BUILD_10J publisher ZIP-byte identity, official edition, automated host access, robots, reuse permissions and code-vintage mappings remain **OPEN**. The operator's local 2023 Census-format parse did not independently authenticate publisher bytes.
- 2023 Census evidence does not prove the state of 2026 orders, CapEx or current demand; 2017/2022 NAICS definitions cannot be joined without verified code-specific review.
- The approximately $5 Cloudflare target is **not a guaranteed spend cap**.
- Company harvesting, publisher scraping, API/LLM, production D1/Worker, Cloudflare resource creation, deployment and any market verdict remain **disabled**.
- Browser inline CSP is a pilot convenience; production hosting would need new security/budget/authentication approvals and a separately reviewed hardened CSP.

**Next safe milestone:** operator visually inspects the guided fictional local workflow. Only after usability validation should the percentage estimate for Part 2 increase; a separate milestone must resolve real collection rights and evidence origin before actual automated market intelligence.

Engineering estimate remains Part 1 100% frozen; Part 2 ~65%; Part 3 0%; Phase 2 overall ~55% until justified by accepted CI and separate source-readiness evidence.

## Source-only GitHub acceptance — 2026-10-15

- **Accepted feature commit:** `645492f8a7c0bbb5efbdfd9b76df41e0625faeb9`.
- **Full GitHub Actions run:** [38729898580](https://github.com/KaranBarua01/CHUCK/actions/runs/38729898580) — **SUCCESS**: 517/517 source tests, frozen-branch safety checks, local isolated D1 validations and three Wrangler Worker dry-runs.
- The first 10Q feature commit (`a5cfa9696a66264ea2d0cfd726faf5a12b4e4aee`) passed 516/517 source tests. The sole failure was a legacy UI test checking the previous BUILD_10O page label. A one-line test-only correction changed that assertion to BUILD_10Q; no runtime code, source vetting or browser permission was relaxed.
- Accepted scope is **offline user-interface engineering only**: guided case/question, typed source notes, strict suppression and date validation, source add/remove, explicit local JSON download and deterministic 10K→10N recomputation.
- No live website or publisher source was accessed, no operator visual walkthrough has yet been reported, and no Market Intelligence thesis, source approval, paid model, additional Cloudflare resource or production D1/Worker deployment was created.
- **Next:** BUILD_10R operator fictional-browser usability walkthrough, with optional in-browser 10M human review activity entry only after confirming the guided process is useful.
- Estimate remains Part 1 100% frozen; Part 2 ~65%; Part 3 0%; whole Phase 2 ~55%. Source identity, rights and collection conditions remain blocked.
