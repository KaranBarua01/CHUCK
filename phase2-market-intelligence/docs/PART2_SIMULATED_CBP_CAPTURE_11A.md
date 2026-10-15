# BUILD_11A — Simulated HTTPS archive capture boundary (backend-only)

**Branch:** `phase2/market-intelligence-collection` in CHUCK.
**Scope:** Nonexecuting, in-memory fixture validation. Not a source collector.

**Acceptance:** feature SHA `860c84d59fa755cda0fdc6bfeb545a3ff14a097c`;
[CI 38797634693](https://github.com/KaranBarua01/CHUCK/actions/runs/38797634693)
PASS **574/574 tests**, frozen foundation, isolated local D1 checks and
all three Worker dry-run compilations. No live endpoints or releases.

## Why this build exists

BUILD_10Z can verify locally held Census CBP 2023 State ZIP bytes, ZIP
integrity, CRC32, 73-column source layout, supported NAICS, suppression,
and operator-local SHA-256. It cannot authenticate Census publisher origin
or access rights. BUILD_11A adds a **fake-response transport boundary**
ahead of 10Z so malicious or malformed HTTP-shaped inputs can be
rejected before any future *separately authorized* network integration.

No real publisher bytes, TLS handshake, DNS resolution, sockets,
`Request`, `fetch`, cron, Cloudflare binding, network client, D1,
or AI model are involved. The runtime interface only accepts plain
input metadata and preassembled in-memory `Buffer` chunks.

## New files and contracts

- `shared/simulatedCbp23Capture.js`
  - `makeSyntheticCbp23Request()`: fixed, immutable descriptor for
    `GET https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip`.
    Mandatory manual redirect handling, credentials omitted, no-store,
    only `Accept: application/zip`, no request body, 1 attempt,
    0 retries, proposed 30-second ceiling and 24-MiB ZIP limit.
    **It is not a real HTTP Request.**
  - `inspectSyntheticCbp23Capture()`: checks an injected response
    fixture for exact final URL, HTTP 200, 0 redirects, 1 attempt,
    narrow media type, no cookie/auth/Location/compression headers,
    exact positive content-length, at most 256 nonempty chunks
    up to 256 KiB each, monotonic *simulated* timestamps, and
    cumulative response <= 24 MiB. No unapproved extra fields.
  - `buildCbp23AccessPreflight()` from 10J is recomputed. Its
    host-specific rights, robots, publisher permissions and separate
    operator approval remain FALSE even when a human has filled out
    every operator-reported checklist.
  - `inspectOfflineCbp23Custody()` from 10Z then processes the
    original in-memory ZIP Buffer. The simulated body SHA-256 is
    compared to 10Z's actual calculated ZIP digest. The engine
    validates CRC, CSV structure and suppression from fixture bytes
    without deriving any source approval or market conclusion.
  - `renderSyntheticCbp23Capture()` refuses approval/status changes
    and prints a clearly labeled **SIMULATION ONLY** report.
- `tests/simulated-cbp23-capture.test.mjs`: fictional ZIP positive
  case and adversarial response/request, timing, byte, rights,
  approval and source-integrity cases.
- `npm run research:cbp-capture-sim:test` runs the tests. The
  full `npm run check` includes syntax validation.

## What the checks DO NOT prove

- The response timeline is **injected test data**, not a real
  wall-clock enforcement or AbortSignal; a live transport still
  needs actual timeout, streaming size abort, bounded redirects,
  DNS/TLS connection pinning, retry safety and execution cost
  monitoring before approval.
- An exact URL *string* cannot establish the actual server, TLS
  peer, DNS route, absence of MITM, or original publisher custody.
- An ETag, Last-Modified, operator-entered receipt, locally matching
  hash or synthetic HTTP 200 is **not Census authentication**.
- No official Census signed original-release checksum, 2023 ZIP
  edition/revision ledger, www2-host robots/access policy,
  automated bulk download rights or independent source provenance
  was verified here.
- No customer/company information, current-year demand,
  cross-vintage NAICS join or market growth thesis is established.
- Source-research cards cannot be promoted to publication.

## Conditions before any real publisher access

A future, separately authorized **single exact-host acquisition**
would need a written scope and independent policy review of
`www2.census.gov`, the file edition and revision, current robots,
reuse rights, redirect policy, TLS/DNS binding, 30-second real
deadline, max 24-MiB original bytes, 0 redirects/retries, at most
1 request, logging/rollback and tracked costs. The existing ~USD 5
Cloudflare monthly target is not a billing cap.

The user's active instruction is **MI backend first**. LYNX, SDR/CQI,
frozen CHUCK Phase 1 Workers, production D1 and deployment workflows
must not be touched. This build does not authorize real requests or
model calls.

**Engineering progress estimates remain unchanged:** Part 1 100%
within its frozen scope, Part 2 approximately 65%, Part 3 0%,
overall Phase 2 approximately 55%. Source-only CI is not production
acceptance or independently authenticated market intelligence.

## Acceptance

Run full isolated GitHub Actions source suite, frozen-boundary checks,
isolated D1 acceptance and API/Collector/Analyst Wrangler dry runs.
Record actual passing CI and accepted commit SHA in
`docs/CHUCK_CANONICAL_HANDOFF.md` and the Part 2 tracker.
