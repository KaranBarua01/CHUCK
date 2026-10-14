# CHUCK Build 10I — Offline Census CBP 2023 STATE ZIP Projection

**Milestone:** A ZIP-to-filtered-CSV adapter for the official-format
County Business Patterns 2023 state archive. **This is a source-only
build, not a real data collection or an approved automated fetch.**
Only branch `phase2/market-intelligence-collection` was modified;
frozen Phase 1/main and frozen Part 1 remain unchanged.

## Why this is a separate adapter

The Bureau offers one State ZIP archive (listed as approximately
10.9 MB), with an embedded text/CSV member covering employment,
payroll, establishments, and multiple establishment-size bins.
It is NOT the ten-column synthetic CSV used by Build 10H and
must NOT be fed as a ZIP to `research:industry-stats`.

**Publisher references:**
- Dataset, published June 26, 2025:
  https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html
- Exact state ZIP candidate:
  https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip
- **State record-layout dictionary (2020-2023):**
  https://www2.census.gov/programs-surveys/cbp/technical-documentation/records-layouts/2020_record_layouts/state-layout-2020.txt
- Publisher methodology states 2017-2023 CBP use 2017 NAICS:
  https://www.census.gov/programs-surveys/cbp/technical-documentation/methodology.html
- Census notes 2023 is still the latest available CBP reference year:
  https://www.census.gov/programs-surveys/cbp/data.html

## Implemented logic

1. `shared/cbp23ZipOffline.js`: inspects a **single-member**,
   32-bit ZIP in a bounded in-memory archive (at most 24 MiB).
   Only the root member `cbp23st.txt` or `cbp23st.csv` is
   accepted. ZIP64, multi-disk, encrypted, multi-member, member
   traversal, nested paths, unsafe special file types, archives
   with trailing garbage and mismatched local/central metadata
   are refused. Allows stored/DEFLATE data and an optional
   standard data descriptor.
2. DEFLATE member contents are **decompressed as a stream**
   with a strict 256 MiB expanded-byte limit; no giant
   expanded buffer is allocated. CRC32 is checked against
   the central ZIP directory, as are declared expanded byte
   count, original inner-member SHA-256 and ZIP SHA-256.
3. Parses the complete state CSV **73-column** published layout,
   including special labels like `E<5NF` and `N<5`.
   No silent positional/partial schema changes are accepted.
   UTF-8 validity, CSV quoting, row widths, strict state,
   legal form, NAICS and max row sizes are validated. At most
   1,000,000 source rows may be examined.
4. Filters **exact six-digit NAICS** codes and optional two-digit
   FIPS state codes. Selects only `LFO = -` (all legal forms)
   to avoid double counting. Other rows are not output.
5. Projects the ten total columns in the exact Build 10H
   CSV format, preserving the publisher noise flags:
   `fipstate,naics,lfo,emp_nf,emp,qp1_nf,qp1,ap_nf,ap,est`.
   Output is limited to 1,000 matches and 256 KiB; it is run
   back through the existing Build 10H Census CBP validator,
   so suppressed `N` values are displayed as **SUPPRESSED**,
   never mistaken for zero. CBP Q1 and annual payroll units
   are **thousands of USD**, not dollars.
6. Every normalized record retains 2023 reference year and
   2017 NAICS vintage. A 2022 industry hypothesis cannot
   be automatically joined without an independently verified
   vintage-specific NAICS crosswalk.

**Important provenance distinctions:**
Matching the documented file structure, CRC32 and SHA-256
proves only the **local ZIP is internally consistent**.
It does **not authenticate the publisher**, verify a download
occurred from the Board/Census site, authorize future automated
requests or establish that a row measures 2026 economic growth.
The hash of a local source file is NOT an official signature.
The ZIP itself is never committed.

## Local Windows workflow — ONLY after source-code test passes

Place the manually downloaded file `cbp23st.zip` in
`CHUCK\phase2-market-intelligence`. Verify its source was the exact
official Census download link above, rather than an unknown mirror.

Then run in PowerShell:

```powershell
node .\scripts\project-cbp23-state-zip.mjs --zip-file "cbp23st.zip" --codes "336412,333242" --states "09,39"
```

Use direct Node rather than npm argument forwarding on Windows: the
operator observed npm converting state list `09,39` to `9,39`.
Quoted direct Node arguments preserve the two-digit FIPS codes.

This is read-only. It prints local ZIP/CSV SHA-256, source row
count, matching rows, noise flags and correct payroll units.
**There are no network requests.** To create an optional local
no-overwrite filtered file:

```powershell
node .\scripts\project-cbp23-state-zip.mjs --zip-file "cbp23st.zip" --codes "336412,333242" --states "09,39" --output "example.cbp-state.csv"
```

Then the previously accepted 10H importer can read it:

```powershell
npm.cmd run research:industry-stats -- --dataset cbp_state_2023 --file example.cbp-state.csv --year 2023 --naics-vintage 2017 --codes 336412,333242
```

The input ZIP and local exported CSV are Git-ignored. Output
writing is **opt-in** and exclusive/no-clobber: rerunning
with the same output basename fails rather than overwriting.

A **zero-network synthetic ZIP test** is available even when no
real Census ZIP has been downloaded:

```powershell
node --test tests/cbp23-state-zip-offline.test.mjs
```

The test creates fictitious Census-shaped ZIP content in memory.
All test state/headcount/payroll numbers are invented and must
never be presented as real market indicators.

## Explicit blockers and limitations

- A **manually downloaded, Census-format 2023 State ZIP has
  now been successfully parsed** on the operator's Windows
  machine (348,204 rows read; three rows selected; CRC32 and
  full 73-column layout passed). Its independent publisher
  byte authenticity, release revision and errata are still
  **UNVERIFIED**. If a different official release exhibits
  layout or ZIP feature differences, fail closed rather than
  bypass checks.
- The original archive needs to be below 24 MiB and contain
  exactly one supported file; 256 MiB maximum expanded CSV,
  one million data rows, 1,000 matches, 256 KiB projected CSV.
- Does not process the **county, nationwide, ZIP-code industry,
  multiple-year, BLS, AIES or Census robotics** archive formats.
- Does not infer capital expenditure, market demand, company
  identity or growth from establishment counts alone.
- No web scraping, downloader, scheduled jobs, API key,
  Cloudflare/D1 writes, Worker deployments, publisher contact
  or model inference.
- Subsequent official-data authenticity review must also
  check citation requirements, publication and revision dates,
  NAICS vintage and any errata before any genuine evidence
  may be considered verified.

**Release gates:** `trustedSourceApproval=false`,
`sourceCollectionEnabled=false`, `productionReady=false`;
request, model and Cloudflare write counts remain zero.

**Progress estimates unchanged:** Part 2 ~65%; overall Phase 2
~55%; Part 3 0%, pending independently validated genuine
government data and separately authorized live collection.

## Build 10I operator Windows test acceptance (2026-10-14)

The operator confirmed a successful fast-forward to local `e9dbd53` and ran `node --test tests/cbp23-state-zip-offline.test.mjs`. **All 10 tests passed, zero failed, zero skipped**, duration about 1.08 seconds. The Windows environment could not create the symlink used in one negative test, so that test emitted a diagnostic; Linux CI independently checks symlink rejection. This **accepts source-only synthetic Windows test coverage**, not a genuine Census archive or its provenance. The **next safe manual step** is to download the 2023 `State File` (`cbp23st.zip`) from the official Census dataset page or Census download host and run the CLI in preview mode without `--output`. If it rejects the file, preserve the error and inspect the actual archive/layout; do not weaken the guards without separate reviewed evidence.

## First operator-supplied Census ZIP — narrow aggregate NAICS grammar correction (2026-10-14)

When running the genuine-looking, manually downloaded state ZIP for NAICS `336412,333242` and states `09,39`, the command failed during CSV row validation. The operator's read-only PowerShell inspection showed the **first rejected line 17**: state `01` (Alabama), industry string `113///`, legal-form `-`. The 73-column state header and ZIP inspection had progressed far enough to reach data rows, but archive CRC verification and a complete successful run were **not** established by this failed attempt. Census CBP publishes industry aggregation levels below six-digit detail; slash-padded numeric prefixes are observed in this local file. Source commit `790d338806df9cb62e207a040003941112612d45` updates `shared/cbp23ZipOffline.js` to **recognize** exactly six-character `digits + slash padding` values as valid source rows, but still **skip** them unless they are six numeric digits explicitly requested in `--codes`. Invalid mixed slash codes remain errors. Two regression tests were added and all 12 focused tests and the full no-deploy GitHub CI [38565415204](https://github.com/KaranBarua01/CHUCK/actions/runs/38565415204) passed. **Next:** pull the updated development branch and repeat the exact read-only direct Node command, keeping `--states "09,39"` quoted. Do not weaken the validation if further genuine-file discrepancies appear; capture the next error. Original publisher provenance remains unverified and there are no production changes.

## Genuine Census-format ZIP operator integration result (2026-10-14)

The operator obtained the original-looking `cbp23st.zip` in a browser from the previously supplied official Census download link. After fixing the locally observed `NAICS=113///` parsing mismatch, the operator's direct Node CLI completed its read-only import and produced **no output file**. Full local ZIP SHA-256: `9fc306ecc4f9633092e2432c2db2acdf53798da0480e6f6beeb953d583b41ede`. Embedded `cbp23st.txt` is DEFLATE, **92,967,992 bytes expanded**, local embedded-data SHA-256 `41a4c6161fb9cc5c59a74fea80667ef5f6203ce9136ba4cc2696e7098095ab0c`. The CRC32 passed and full 73-field header matched the configured Census 2020–2023 state layout. **348,204 source records read; three 2017-NAICS exact-six-digit all-LFO totals** remained after two-state/two-industry filtering. Projected 10-column CSV SHA-256: `4dbdd1aa614563a2c9ac7beed64a3020521459b93d5f864d7f2e94573cf54d41`. Rows as printed by CHUCK (establishments / employment / annual payroll **in $1,000 units**): CT `09/333242 = 4 / 1735 / 208034`, CT `09/336412 = 35 / 18814 / 2334361`, OH `39/336412 = 50 / 10513 / 991709`. Three rows do not establish 2026 demand, confirmed CapEx or company lists; no OH `333242` figure is supplied by the filtered output. **The CLI explicitly says source and release authenticated NO, collection/production enabled NO.** Integrity hashes authenticate only these *local bytes*, not their Census origin or current publisher revision. This operator outcome validates the parser against this particular Census-format archive and completes **Build 10I local real-format integration**. Do not widen approved collection or alter production. Next source-only task: independent original-file provenance / publisher release-date check, reuse/attribution and possibly source revision or checksum corroboration before promoting any evidence.
