# BUILD_11B — Simulated capture to blocked source admission lineage

**Acceptance:** BUILD_11B source SHA
`e76f06cb41a1db71cdd7e1e79ef295b5283a16f4`;
[full no-deploy CI 38886336955](https://github.com/KaranBarua01/CHUCK/actions/runs/38886336955)
PASS 586/586 tests, frozen Phase 1, isolated local D1 checks and
API/Collector/Analyst Worker dry-runs.

**Scope:** CHUCK Phase 2 Part 2 backend-only, source-only development branch
`phase2/market-intelligence-collection`. No LYNX code, Worker deployment,
production D1, crawler activation, publisher HTTP requests or AI.

## Why it exists

BUILD_11A checks a **fake in-memory HTTPS response** for exact
`www2.census.gov` URL, one GET attempt, no redirects/credentials,
restricted headers, simulated timing and bounded frames. It uses
BUILD_10Z to validate fictional CBP ZIP bytes, member CRC, 73-column
original Census-format layout, source-value suppression and SHA-256.

BUILD_10Y independently recomputes source-registry drafts, original
10K/10L/10W/10X evidence review and Census BUILD_10J release, access
and archive provenance checks. It permanently blocks evidence
admission and source authorization. Its sample 10K research cards,
including the fictional `source_test_cbp` card, **are not linked to
the actual official Census archive or publisher identity**.

BUILD_11B composes both checks without creating a trusted ingest path.

## Accepted design

`shared/offlineSimulatedCaptureLineage.js` provides:

- `buildOfflineSimulatedCaptureLineage({admissionInput,captureFixture})`.
  Both arguments must be **original unverified inputs**; previously
  computed 10Y/11A reports, forged approval flags or extra fields fail.
  The bridge reruns 10Y and 11A itself. The 10J host-rights
  `cbpAccessDraft` comes only from `admissionInput`, so the caller
  cannot supply an inconsistent separate 11A rights policy.
- The exact UTC `asOf` must match the research and simulated
  capture snapshots. The isolated 10Y Census edition identity must
  match 11A's hardcoded exact ZIP endpoint, source ID, reference year
  2023 and declared NAICS vintage 2017.
- The bridge reconciles a SHA-256 actually recomputed from fake
  response chunks with 11A/10Z's local ZIP SHA-256 and the
  **historical operator-local** 10I digest. Equal local copies are
  still not independent publisher evidence; differing copies do
  not automatically prove an official revision.
- If the original 10J operator-reported receipt exists, its digest
  and size are explicitly compared to the simulated byte stream.
  Results are `SAME_UNVERIFIED_TEXT`,
  `DIFFERENT_UNVERIFIED_TEXT`, `SAME_UNVERIFIED_NUMBER`,
  `DIFFERENT_UNVERIFIED_NUMBER` or `NOT_REPORTED`; no value
  becomes an authenticated transport record.
- Census CBP 2023/2017-NAICS records and separately supplied
  2024–25 QCEW annual/2022-NAICS records remain distinct.
  Identical declared NAICS vintages would **not** authorize a
  statistical cross-survey join. Suppressed values remain missing,
  and 10Y's operator-notes research task identifiers are carried
  forward without execution.
- The report has a SHA-256 **reproducible local lineage fingerprint**
  over selected unverified inputs, not a cryptographic signature,
  trusted timestamp, signed publisher digest, keyed message
  authentication code, or authority to publish.
- `renderOfflineSimulatedCaptureLineage()` prints a
  **SIMULATED, BLOCKED** operator report; unexpected approval flags,
  forged nested trusted-source fields or mismatched lineage
  fingerprints are rejected.

`scripts/preview-simulated-capture-lineage.mjs` is a read-only
local-only command. Its only file operations are reading existing
regular files and writing a Markdown report to stdout. It refuses
symlinks, path traversal, HTTP URLs, unknown command-line flags,
unbounded local files and any request to perform live operations.

`tests/offline-simulated-capture-lineage.test.mjs` tests original
source contracts, determinism, source identity separation, known
Census/QCEW vintage distinctions, reported receipt agreement and
disagreement, stale/forged data, blocked operator access,
malicious fake response, unsafe local files and zero network/AI.

## Local fictional-fixture demonstration

From `phase2-market-intelligence`, prepare:

1. `demo.operator-source-admission.json`: 10Y's six **original**
   operator fields `asOf`, `evidenceInput`, `registryCandidates`,
   `cbpReview`, `cbpReceipt`, `cbpAccessDraft`. It must not
   contain computed/approved 10Y report fields.
2. `before.qcew-annual.csv` and `after.qcew-annual.csv`:
   two operator-local annual QCEW CSVs matching their declared
   reference years. Both stay UNVERIFIED.
3. `fixture.synthetic-cbp23.zip`: a fictional ZIP produced
   locally for testing, with the accepted 10I Census-format
   header/CRC constraints; **not an actual Census download**.

Run the following local-only command:

```sh
npm run research:capture-lineage -- --packet-file demo.operator-source-admission.json --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv --synthetic-zip-file fixture.synthetic-cbp23.zip --baseline-year 2024 --candidate-year 2025 --vintage 2022 --qcew-codes 336412,333242 --cbp-codes 336412,333242
```

Optional `--cbp-states 09,39` restricts selected CBP rows.
The packet is limited to 128 KiB, each QCEW CSV to 256 KiB,
and the fictional ZIP to 24 MiB. The script builds an
**artificial** response-frame timeline; it never fetches bytes
or claims any actual 30-second network deadline was enforced.

To run the new tests:

```sh
npm run research:capture-lineage:test
```

## Stop conditions / real-world blockers

This milestone does **not** authenticate DNS, TLS, Census publisher
origin, original release bytes, ZIP edition/revision/errata, current
host-specific `www2.census.gov` rights/robots/automated access,
QCEW publisher source identity or independent market evidence.
There is no real crawler, network request, D1 write, scheduled
collection, paid AI/API, extra billed Cloudflare resource,
source approval, market conclusion or LYNX/CQI interface change.

Any future publisher request still requires separate approval of the
exact host and URL, applicable rights and robots constraints,
one-attempt/zero-redirect/zero-retry limits, real-timeout enforcement,
size/cost controls and original-byte provenance.

The approximately USD 5 monthly Cloudflare cost is a planning
target, **not** an enforceable billing cap.

**Progress estimates stay unchanged:** scoped Part 1 100%;
Part 2 ~65%; Part 3 0% accepted grounded analysis;
overall Phase 2 ~55%. A passing synthetic backend CI proves
only the source-only engineering scope.

## Acceptance checklist

The full no-deploy CHUCK GitHub Actions workflow must pass all
source regression tests, frozen-boundary checks, isolated local
D1 safeguards and three Wrangler Worker dry-run compilations.
Record the accepted source SHA and passing CI in both the
canonical handoff and Part 2 tracker before closing BUILD_11B.
