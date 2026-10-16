# BUILD_11C — Synthetic Census ZIP duplicate and possible revision triage

**Accepted feature:** `fcc8c86f0b8bf36ac6db826ae0760b436d020857`.
[Passing source-only CI 38888250977](https://github.com/KaranBarua01/CHUCK/actions/runs/38888250977):
599/599 tests, local D1 safeguards and three Worker dry-runs.

**Scope:** CHUCK Phase 2 Part 2, isolated backend-only branch
`phase2/market-intelligence-collection`. Source-only engineering:
**NO publisher HTTP, Cloudflare deploy, production D1, paid AI,
LYNX, CQI or market conclusion.**

## Rationale

BUILD_11A checks a simulated in-memory HTTP-shaped Census ZIP response.
BUILD_11B recomputes 11A plus the existing blocked 10Y registry, Census
release/rights and market-evidence lineage. Neither validates real
publisher custody or independently verified release revisions.

BUILD_11C compares **two separately injected fictional 11B original
inputs**. It is designed to avoid confusing repeated local copies,
changed ZIP packaging and changed CSV content with independently
published economic measurements or a new official release.

## Implemented components

- `shared/offlineSyntheticArchiveRevisionComparison.js`:
  `compareOfflineSyntheticArchiveRevisions({baseline,candidate})`.
  The two entries must be ORIGINAL 11B inputs, each containing
  `admissionInput` and `captureFixture`. All original 10Y/11A/10Z/
  10K/10L/10W/10X validators rerun. Precomputed reports, submitted
  "approved" summaries, privileged fields and forged source identity
  cannot enter this path.
- Both entries must share the **exact same UTC research snapshot**,
  original 10K evidence and annotations, pending registry drafts,
  blocked 10J provenance and access review, original annual QCEW
  content fingerprints, year/vintage and NAICS selections, CBP
  industry/state filters, and inherited human research scope.
  Differing QCEW source cohorts, source methods, market questions,
  host permissions and research snapshots fail closed.
- Exact official Census candidate remains
  `https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip`.
  The dataset is historic 2023 State CBP, declared **2017 NAICS**.
  The QCEW annual sample is **2024/2025 2022 NAICS**. Even if these
  labels coincide, no CBP/QCEW survey join or NAICS crosswalk is
  authorized. Suppressed values must remain missing, not zero.
- Reports a deterministic classification, defined below, and
  creates manual follow-up tasks while **all source approval and
  publisher-authentication flags stay false**.
- A bounded source-only CLI
  `scripts/compare-synthetic-cbp-revisions.mjs` reads one original
  six-field operator packet, two QCEW CSV slices, and two local
  `*.synthetic-cbp23.zip` fictional ZIP files. Distinct local filenames
  are required; this is still not independent provenance. No network,
  temporary file, output file or D1 operation. Prints report to stdout.
- `tests/offline-synthetic-archive-revisions.test.mjs` covers matching
  copies, CRC-valid changed ZIP metadata, CRC-valid changed CSV,
  forged trust and receipts, stale snapshots, scope mismatches,
  release-rights review, corruption, unsafe paths and no network.
- `package.json` includes
  `npm run research:cbp-revisions:test` and
  `npm run research:cbp-revisions`, plus syntax checks.

## Three non-promoting classifications

| Classification | Observation | Next step |
| --- | --- | --- |
| `IDENTICAL_LOCAL_ARCHIVE_BYTES` | SHA-256 of the two injected local ZIP byte buffers is identical; repeated copies collapse to one **local** fingerprint, not one authenticated original publisher release. | Continue publisher-origin, exact edition and rights review. |
| `DIFFERENT_ZIP_WRAPPER_SAME_LOCAL_CSV` | ZIP container bytes differ but the full expanded CSV SHA-256 is equal. This could be ZIP timestamp/packaging metadata and **does not** prove a changed statistical edition. | Human review of packaging variation. |
| `DIFFERENT_LOCAL_CSV_CONTENT` | Valid ZIP and full source CSV hashes both differ. The change is a local content observation, **not** an independently authenticated official revision, growth signal or current market fact. | Human investigation of publisher release/errata and source custody. |

All three cases keep `numberOfAuthenticatedIndependentPublisherSources=0`,
`verifiedRevisionCount=0`, `approvedSources=0`, all source/analyst
permissions false, and all network/D1/model call counts zero.
There is no producer-consumer ingest queue, live collector endpoint,
scheduler, or promotion path.

Two injected fixtures with different claimed times are not two
independent real HTTP captures. Comparisons deliberately require the
same vetted research snapshot; thus this diagnostic makes **no
trusted before/after publication date or ordering assertion**.
A locally computed comparison SHA-256 is reproducible for the test
inputs but is NOT publisher-signed, independently time-stamped or
an authorization token.

## Local fictional-fixture command

From `phase2-market-intelligence` with three original operator
inputs and **two fictional** generated ZIP files already present:

```sh
npm run research:cbp-revisions -- --packet-file demo.operator-source-admission.json --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv --first-zip-file baseline.synthetic-cbp23.zip --second-zip-file candidate.synthetic-cbp23.zip --baseline-year 2024 --candidate-year 2025 --vintage 2022 --qcew-codes 336412,333242 --cbp-codes 336412,333242
```

Optionally append `--cbp-states 09,39`.
Original JSON input is limited to 128 KiB, each QCEW CSV to
256 KiB and each ZIP to 24 MiB. Names must be ordinary local
basenames; symlinks, traversal, URLs, unsupported modes and
duplicate ZIP filenames are rejected. The tool NEVER downloads
real Census archives or verifies a real HTTP clock/deadline.

## Remaining release blockers

The current `www2.census.gov` publisher ZIP host rights,
robots/terms, permission for automated bulk access, original signed
release checksums, actual TLS/DNS custody, exact edition/revision
history, source updates/errata and independent QCEW capture are
**not authenticated**. A matching historical local 10I digest is
not proof of a publisher-signed original.

A real one-shot publisher fetch requires **separate, explicit
operator approval** for the exact URL, host-specific policy,
one attempt, zero redirects/retries, hard 24 MiB and 30-second
limits (actually enforced), provenance chain and cost exposure.
The ~$5 monthly Cloudflare target is a planning goal, **not**
a hard billing ceiling.

Engineering progress estimates remain Part 1 100% bounded and
frozen, Part 2 approximately 65%, Part 3 0% accepted analysis,
overall Phase 2 approximately 55%. Passing synthetic tests
cannot substitute for authenticated original market evidence.

## Acceptance rule

Run the complete CHUCK non-deploying CI: full source regression
suite, frozen-boundary check, isolated local D1 transactional/
concurrency tests and all three Worker dry-run compilations.
Update the canonical handoff, progress tracker and README with
the actual SHA and passing run before announcing acceptance.
