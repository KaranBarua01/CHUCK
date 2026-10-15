# BUILD_10X — Backend-only historical evidence disagreement diagnostics

**Scope:** CHUCK Phase 2 Part 2, branch phase2/market-intelligence-collection.
**Status:** source-only feature ACCEPTED at `e91dbf91275a5bc66abf049153e857626958658b`.
[Full GitHub Actions CI 38787681118](https://github.com/KaranBarua01/CHUCK/actions/runs/38787681118) PASS: **545/545 tests**, frozen foundation and local D1 safeguards, three Worker dry-runs. No LYNX changes or Cloudflare activity.

## What BUILD_10X adds

This is a deterministic, offline **diagnostic**, not a market thesis.
Its caller must provide (1) the **original unverified 10K evidence input**
and (2) the **original bounded 10W pair of operator-local QCEW annual CSVs**.
It will not accept a user-edited 10K, 10L or 10W *report* as proof.

The core function assessOfflineHistoricalDisagreements() runs the
accepted 10K assessor, recomputes the 10L manual research queue, and
re-runs the 10W parser and year-pair comparison from the supplied bytes.
All must share one exact as-of UTC timestamp. Any schema mismatch,
forged approval or conflicting NAICS vintage is rejected.

It reports three evidence-gap classes, all still UNVERIFIED:

1. **Reported root/text discrepancies**: two operator cards declaring
   identical indicator/unit/geography/reference year/NAICS/method
   but different numerical text. Reprints with one rootDocumentId
   remain a *single reported original*. Even separately reported
   roots are not independently verified or necessarily measuring the
   identical month/quarter within the reference year.
2. **QCEW historical cohort flags**: suppressed/missing numbers,
   absent geography-year rows, zero denominators and opposite
   directions of two *different* historical metrics. None proves
   conflicting market accounts, and it never fills null with zero.
3. **10K-vs-10W operator note checks**: optional explicitly named
   indicatorId qcew_employment, qcew_establishments or
   qcew_annual_wages with methodologyId qcew_annual. Check only if
   exact unit, NAICS vintage and code, reference year and bounded
   geography label match. A 39000 QCEW state total has a candidate
   label 39 in 10K (US000 = US). This is not verification of the
   underlying survey definition, methodology, private ownership,
   release authenticity or independent sourcing. There is no
   10K usd/week unit, so weekly wages are NOT mapped.

Original 10L research-task IDs and priorities are retained for human
follow-up, not executed. The diagnostic is bounded to 80 displayed
cohort flags and reports how many additional flags were omitted.
There is no automatic CBP/QCEW cross-survey join, industry-company
lookup or current demand inference.

## Offline command

From the phase2-market-intelligence working directory, supply:

- demo.operator-evidence-quality.json (original unverified 10K input)
- before.qcew-annual.csv (annual filtered QCEW data)
- after.qcew-annual.csv (following year, same declared NAICS version)

Then run:

    npm run research:historical-gaps -- --quality-file demo.operator-evidence-quality.json --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv --baseline-year 2024 --candidate-year 2025 --vintage 2022 --codes 336412,333242

The command reads ordinary local files by basename only, rejects symlinks,
traversal, remote URLs and out-of-bound size, and prints a report to
stdout. It does not write local output files or call the network.
10K files are capped at 64 KiB; each QCEW CSV at 256 KiB.
The accepted synthetic repository fixtures may be used to construct
fictional 2024/2025 year-pair inputs for development tests.

## Limitations and release boundary

- Publisher bytes and exact releases remain unauthenticated.
- NAICS/measurement comparability is not independently established.
- Suppression, noise infusion, missing rows, ownership and method
  definitions must be verified against original documentation.
- Source reuse/robots/crawl approvals remain pending; the Census
  BUILD_10J original ZIP provenance problem is not resolved.
- Every manual note, apparent numerical mismatch and task is
  operator-supplied UNVERIFIED material, not proof of market direction.
- No real publisher HTTP, paid API, Workers AI, production database
  write, LYNX connection, frontend edit, Worker deploy or new billing.
- The $5 Cloudflare budget target remains a *goal*, not a hard cap.
- Part 2 ~65%, Part 3 0% and whole Phase 2 ~55% remain conservative
  engineering estimates pending genuine-source readiness.

Acceptance complete for this bounded, unverified backend source-only feature. The first CI run 38787533845 (544/545) caught a mistaken synthetic suppression test; it was corrected and all 545 tests passed in 38787681118. See the canonical handoff. Real publisher data authenticity, eligibility, rights and economic claims remain blocked.
