# CHUCK BUILD_12 — USA-Wide Cross-Industry Market Intelligence MVP

**Decision:** Approved roadmap scope, 2026-10-16. **Status:** PLANNING ONLY; implementation and every live data request still require their own safety/permission gates.
**Repository/branch:** KaranBarua01/CHUCK — phase2/market-intelligence-collection. **Machine-readable companion:** [BUILD_12 nationwide MVP roadmap JSON](PART2_BUILD_12_NATIONWIDE_MVP_ROADMAP.json).
**Latest accepted backend code:** BUILD_12A injected-response preflight at `a91288633a0b1f506f0a2a7abedec4b407f91bd9`, [660/660 source tests](https://github.com/KaranBarua01/CHUCK/actions/runs/38910871760). Latest prior documentation-only [CI 38911393382](https://github.com/KaranBarua01/CHUCK/actions/runs/38911393382) passed.

## Product goal

Build CHUCK as an **evidence-grounded nationwide market intelligence screening system**, not an Ohio-only manufacturing tool. Its default research scope is the **U.S. national market plus all 50 states and the District of Columbia**, with major industries represented at a broad NAICS-sector level. The system should find significant differences, concentration patterns, compatible time-series movements, contradictions and unresolved questions **without preselecting a favored state or industry**. County, metro and six-digit NAICS detail are later on-demand drill-down dimensions, not a requirement to collect every row nationally.

A **USA-wide MVP is not a nationwide raw-data warehouse**. Broad-to-deep collection, dataset descriptions/catalogs, sparse validated evidence, caching and strict scope/cost quotas are the design constraints. Geography must come from the publisher's supported data coverage. National aggregates are recorded separately where available and must not be fabricated by a naive sum of state observations. Territories such as Puerto Rico are a dataset-by-dataset coverage decision, explicitly marked rather than presumed included or excluded.

## Architecture and phase boundaries

Official publisher catalogs -> question/industry/geography planner -> separately permitted bounded data acquisition -> original-byte custody + provenance receipt -> normalized, indexed, versioned **local** evidence -> compatibility/concentration/period-comparison checks -> deterministic nationwide research screening report.

Each source record carries publisher, release/reference year, NAICS code **and vintage**, geography, measure definitions, units, suppression/availability, origin receipt, original-byte SHA-256 and validity state. An unverified local file or mock remains unverified. Multiple datasets owned by one agency are **not automatically independent publishers**. Neither a lone 2023 CBP snapshot nor comparing unrelated surveys proves growth in 2026.

## BUILD_12A–12F plan

| Step | Main objective | Minimum safe result | Full evidence acceptance gate |
| --- | --- | --- | --- |
| **12A — First trusted source** | Keep the existing Ohio 39 / NAICS2017 332710 Census 2023 CBP one-shot pilot | Existing mock, JSON/stream controls and future exact one-GET request plan | Separate approval + genuine original Census HTTP response and redacted HTTPS transport custody; no mock can substitute |
| **12B — Nationwide coverage** | Extend a separately approved source to U.S. aggregate, all 50 states + DC, and **multiple broad NAICS sectors** | Catalog metadata, testable query planner, bounded 51-jurisdiction state coverage matrix with exclusions | Original approved nationwide source rows, documented gaps, byte/request quotas, correct census state/industry scope |
| **12C — Evidence index** | Keep a reusable state/sector/time/metric provenance index | Local isolated D1-compatible schema, deterministic replay/dedup/version guards | Approved original bytes + consistent hashes/lineage, suppressed-as-missing, negative/quota/rollback tests |
| **12D — Other official perspectives** | Add **independent BLS QCEW** evidence; evaluate BEA and other sources only with separate review | Publisher-specific adapter and legal/methodology/NAICS/period compatibility matrix | Authentic independently approved non-Census response; never assume Census and BLS are statistically interchangeable |
| **12E — Signal discovery** | Compare compatible indicators nationwide and identify research questions | Deterministic documented ranking, contradictory/unknown findings and reproducible negative tests | Growth only where comparable multi-period observations exist; one-year facts only support static differences |
| **12F — Nationwide MVP report** | Show U.S. sectors, all 50 states + DC, possible hotspots, reasons and caveats | Reproducible local report, missing-data coverage report and hash/definition audit | **Two authenticated independent official publishers** for full two-source evidence claim; if blocked, label output partial/demo rather than claim completion |

### 12A — Keep the technical proof unchanged

- The approved developer-branch **source-only** preflight is accepted: mock/injected JSON safety checks and 660 passing source tests.
- The **actual 2023 Census data API GET is not authorized**. Preserve **one request maximum, no redirects/retries, 15s actual wall-clock deadline, 128 KiB raw body**, secret-free logs and local operator-run preference. The Census API key has not been registered or stored by CHUCK.
- Ohio and Machine Shops are a testing fixture, **not** future product constraints. Do not widen the first authenticated request without a separate exact operator approval.

### 12B — Nationwide source adapter

- First discover dataset metadata, years, geography levels, NAICS vintage and variable availability **without collecting every record**.
- Start with **broad two-digit sectors**, and compare state observations for the full **50 states + DC** plus official national aggregate where actually published. Define a versioned sector allowlist in the build; not all 6-digit codes, all years, or all counties.
- Test the publisher's all-state query behavior, projected response body size and row counts before any live broad query. If an endpoint requires partitions, each partition request needs explicitly bounded approval, no hidden loops/retries.
- Treat missing jurisdictions, suppression, definitions and unsupported sectors as **coverage gaps**. Census uses FIPS strings with leading zeroes; never implicitly turn unavailable into 0.
- Do not prematurely infer live source authenticity from fictional nationwide fixtures.

### 12C — Lightweight nationwide evidence index

- Create a **local isolated D1-compatible** normalized evidence catalog, with provenance and release/version keys and bounded disk/row usage. No production D1 migrations/writes without separate permission.
- Raw publisher bytes stay privately held, not in GitHub, UI or audit logs. Index only the validated normalized metrics and a secure reference to original source SHA/capture receipt.
- Duplicate requests/replayed source releases are idempotent, changed source revisions invalidate dependent claims and unverified source rows are not silently promoted.

### 12D — Independent official publisher

- Select **BLS QCEW** as the first proposed independently operated publisher; Census ACS/NES and BEA may be valuable additional lenses subject to separate dataset approval.
- Preserve differences such as **employment reference dates versus annual averages, establishment coverage, NAICS 2017 versus 2022 classification, salary/payroll units, suppressions and publication lag**.
- A valid two-source conclusion needs independently authenticated source responses, not two Census tables or two copies of the same upstream observations. No joins intended to identify individual establishments.

### 12E — Explainable evidence screening

- Produce deterministic **candidate research hypotheses**: sector concentration, relative state structure, compatible within-series movement and data disagreements.
- Every signal includes metric, source/release, definition, period(s), units, source confidence, ranking rule, exclusions, counter-evidence and remaining verification tasks.
- If only 2023 CBP is available, label findings **historical concentration/structure**, not emerging growth or investment direction. No uncited predictions, fabricated forecasts, lead scraping, full autonomous AI reasoning or unsupported market claims.

### 12F — First reproducible nationwide intelligence report

**Minimum evidence-backed acceptance target:**
1. One reproducible national cross-industry sector screening report, covering the **50 states plus DC for its selected supported comparable metrics**; publish exact coverage and missing/suppressed counts for the 51 jurisdictions.
2. Explicit official national-level reference figures **where available**, not assumed state-row sums.
3. Source-specific captured/replayable provenance for all reported facts; version, time, geography, NAICS vintage, method, units and disclosure flag preserved.
4. At least **two separately approved, genuinely authenticated official publishers** for any claim of completed two-source evidence; report blocked partial progress if the second remains unavailable.
5. Actual trend labels only for within-series multi-period compatible values. Factual static 2023 differences may still appear, clearly labeled.
6. A deterministic locally inspectable conclusion/triage report that recommends **research directions** and highlights contradiction/missing evidence, **not a production investment verdict**.

**Full national sector-by-county-by-six-digit history, automated news crawling, company/contact enrichment, paid-model market reasoning and live LYNX production integration are NOT required to mark the scoped BUILD_12 MVP complete.** These belong in later separately scoped development.

## Cost, operational safety and release controls

- Cloudflare has an approximately **USD $5/month target**, **not a hard cap**. Do not add paid Cloudflare products, raise quotas, or activate Workers/production D1 without independent spending and deployment permission.
- Prefer **one controlled operator-local pilot**, then narrow, manually approved official-source queries with explicit request/row/byte/rate limits. Avoid fetching entire Census catalog contents and avoid refetching unchanged source editions.
- A dataset catalog listing metadata does not mean all datasets are cached or admitted. Cache only source versions required for the nationwide screen; an expired/revised source must be explicitly revalidated.
- **Live publisher requests remain zero under this roadmap change**. Additional Census, BLS, BEA and national multi-query access each need their own permission/terms and captured-origin gates.
- Frozen Phase 1/main and Part 1, the production Workers, production D1, paid AI, Slack production orchestration and LYNX remain untouched by this planning step.

## Decisions, open blockers and next action

**Approved now:** Replace BUILD_12B–12F product acceptance targets with this nationwide, cross-industry MVP roadmap; continue offline source-only planning on the existing development branch. **Not approved now:** API key registration, any real API GET, scheduled retrieval, expanded geography/industry calls, production/cloud changes, new paid resources or a model call.

**Still blocked:** first authentic official Census 2023 API response; key and one exact GET permission; tested real network TLS/deadline capture and budget check; national coverage acquisition and independent BLS evidence. Part 1 **100% in scoped frozen form**, Part 2 **~65%**, Part 3 **0%**, overall Phase 2 **~55%** remain unchanged.

**Next safe task:** Maintain BUILD_12A's exact Ohio 39 / NAICS 332710 one-request approval gate. If no live authorization is given, only offline national source-catalog metadata, bounded query planning, and fictional 51-jurisdiction coverage tests are in scope. **Do not jump to actual BUILD_12B nationwide GETs before BUILD_12A is independently authenticated and permissioned.**

