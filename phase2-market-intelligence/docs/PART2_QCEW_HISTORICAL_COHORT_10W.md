# BUILD_10W — Backend-only QCEW historical cohort gate (source-only)

Date: 2026-10-15.

**Acceptance:** source commit `ddcdbb8bcdaf8f71522365802bce82007270bcaa`;
[GitHub CI 38785312400](https://github.com/KaranBarua01/CHUCK/actions/runs/38785312400)
PASS: 535/535 tests, isolated local D1 safeguards and three Worker dry-runs.
Scope: CHUCK development branch `phase2/market-intelligence-collection` ONLY.
No LYNX UI, CQI, shared Worker, D1 schema or production modification.

## Why

Current BUILD_10H parses operator-supplied annual QCEW data but does not
safely compare the same geographic industry cohort in two adjacent annual
reference years. BUILD_10K/10L detect mismatched evidence sources but do
not perform this constrained integer arithmetic. This new helper is
**descriptive and explicitly unverified**; it does not provide a
demand forecast, market growth thesis or source approval.

## Deliverable

- `shared/offlineQcewCohortComparison.js`: re-parses both raw local
  CSV slices using the existing bounded BUILD_10H validator, requires
  QCEW annual / private ownership / all-size-cohort rows, consecutive
  years, exactly the same declared NAICS vintage, and identical
  requested six-digit NAICS filters. No other survey is silently joined.
- For matching geography+industry rows, compares establishments,
  annual-average employment, annual wages (USD), and average weekly
  wages (USD/week). Exact signed integer arithmetic is done with
  BigInt and emitted as strings. Percent changes are descriptive,
  rounded to 0.01 percentage points, and **not computed** from a zero
  denominator.
- Any suppressed, undisclosed or missing observation stays null;
  missing one-year cohorts are not invented as zero. Sources remain
  marked unverified and incompatible classifications fail closed.
- `scripts/compare-qcew-local-years.mjs`: strictly local, bounded,
  no-symlink read-only preview. It emits Markdown to stdout, no file
  writes, no fetch, no worker/service or model calls.
- `tests/offline-qcew-cohort-comparison.test.mjs`: synthetic positive,
  suppressed, missing, zero, negative, cross-vintage, malicious input,
  CLI and no-network cases.

## Optional fictional demonstration

Generate two distinct **fictional filtered annual CSVs** manually from
the existing `examples/synthetic.qcew-annual.csv` fixture, with
the baseline lines' `year` field changed to 2024. Name them
`before.qcew-annual.csv` and `after.qcew-annual.csv` in your
working directory, then run:

```sh
npm run research:qcew-cohort -- --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv --baseline-year 2024 --candidate-year 2025 --vintage 2022 --codes 336412,333242 --as-of 2026-10-15T00:00:00Z
```

Data from two *actual* publisher releases would still require separate
byte provenance, revision/methodology/crosswalk review and licensed use.
Only filenames (no directories/URLs), 256 KiB per CSV and at most
1,000 combined matched industry/geography rows are accepted.

## Interpretation and stop rules

- "LOCAL_DESCRIPTIVE_ARITHMETIC_ONLY" means raw arithmetic on operator
  files, not a verified year-on-year change.
- Identical 2017 or 2022 NAICS version strings are *not independent
  evidence* that methodology/coverage is comparable. No crosswalk is
  performed or asserted.
- QCEW comparisons do **not** measure Census CBP annual state counts,
  total demand, CapEx, orders, client prospects or current 2026 markets.
- `sourceIdentityVerified=false`,
  `methodologyComparabilityIndependentlyVerified=false`,
  `publicationEligible=false`, `productionReady=false`;
  publisher fetches, Cloudflare writes and model calls remain zero.
- Census BUILD_10J unresolved robots/rights/original bytes do not
  become accepted because this synthetic proof passes.
- Do not connect this to LYNX, D1, the Collector or Analyst without
  new, explicit operator authorization and approved source evidence.

Acceptance requires source CI, all regression tests and three existing
Worker dry-runs. The Part 2 engineering estimate remains ~65% until
new authentic source readiness evidence changes its real-world scope.
