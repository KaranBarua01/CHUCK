# CHUCK Build 10H — Official NAICS / CBP / QCEW local importers

**Date:** 2026-10-13
**Scope:** OFFLINE SOURCE-ONLY. No fetching, web crawling, production D1,
Cloudflare Worker deployment, paid API or LLM. Existing source approval,
collector and publication flags stay disabled.

## What has been implemented

1. **U.S. Census NAICS target-sector preview**:
   `config/industrial-naics-hypotheses.v1.json` contains five
   operator-proposed industrial sectors and nine 2022 six-digit NAICS
   labels, each explicitly a *hypothesis*, not a verified growth area.
   `shared/naicsHypothesisPreview.js` validates the map and refuses
   automatic 2017/2022 version joins. A code with identical digits in
   two vintages is not proof of identical definitions. Use official
   Census NAICS classification and crosswalk documentation:
   https://www.census.gov/naics/

2. **Census County Business Patterns (CBP) STATE CSV 2023**:
   `shared/offlineIndustryStatistics.js` validates state FIPS,
   2017 NAICS vintage, exact six-digit filters, all-legal-form
   totals, unique state/industry keys, and noise/privacy flags.
   It returns establishments (counts), mid-March employment,
   first-quarter payroll and annual payroll (BOTH payrolls in
   **thousands of USD**), retaining the publisher's noise category.
   An `N` privacy/noise flag makes the affected measure null,
   **never a trusted zero**. It refuses 2024/2022-vintage CBP
   state data until the exact new layout has been verified.

   Official entry:
   https://www.census.gov/programs-surveys/cbp/data/datasets.html
   2020–2023 state record layout:
   https://www.census.gov/programs-surveys/cbp/technical-documentation/record-layouts/state-record-layout.html

   **Freshness:** Census said the latest CBP reference year is 2023
   as of October 2026; this is historical industry concentration,
   not proof of 2026 hiring or budget. A state establishment total
   is not an identifiable-company database.

3. **BLS QCEW annual NAICS CSV slices**:
   The same module validates BLS `area_fips`, `own_code=5`
   (private ownership), `size_code=0` (all establishment sizes),
   `qtr=A`, year, exact NAICS filters and `disclosure_code`.
   It returns annual-average establishments and employment,
   annual wages in **USD** (NOT CBP's $1,000 unit), average
   weekly wage and optional employment location quotient.
   Suppressed `N` measures are null, not zero.

   Official open data portal:
   https://www.bls.gov/cew/additional-resources/open-data/
   Annual NAICS CSV field layout:
   https://www.bls.gov/cew/about-data/downloadable-file-layouts/annual/naics-based-annual-layout.htm
   BLS copyright/use and citation:
   https://www.bls.gov/opub/copyright-information.htm

   **NAICS vintage is mandatory and operator-declared**; this
   adapter cannot verify which vintage an uploaded extract uses.
   QCEW annual averages are a different denominator and sample
   period from CBP's mid-March employment.

4. **Census AIES 2024 — registered as metadata only**:
   https://www.census.gov/data/tables/2024/econ/aies/2024-aies-tables.html
   Provides revenue, expenses, and selected capital expenditure
   data. FTP/API/CSV tables have multiple data-item schemas,
   year-specific definitions and nonuniform coverage. No
   generic one-size-fits-all parsing is enabled until an exact
   table ID, row layout, units and quality flags are verified.
   The referenced AIES robotics/CapEx products may be experimental.

5. **Census manufacturing robotics — metadata only**:
   https://www.census.gov/data/experimental-data-products/manufacturing-industrial-robotic-equipment.html
   Its 2022 Economic Census product is EXPERIMENTAL and primarily
   reports **2- and 3-digit NAICS** national/state aggregates,
   NOT six-digit manufacturer lists. XLSX tables and methodology
   require a separate reviewed ingestion path; results may
   fail some Census statistical quality thresholds.
   It does not demonstrate new 2026/2027 orders.

Datasets 1-5 and precise implementation levels appear in
`config/industrial-statistics-datasets.v1.json`.
The established `config/open-data-sources.v1.json` now also
includes CBP and QCEW as unapproved **public_bulk_csv** sources.

## Security, storage and budget

- All input bytes come from manually provided LOCAL `*.csv`
  files; neither parser constructs nor issues network requests.
- Import accepts a bounded extract only: **256 KiB and 1000 data
  rows**. It is NOT a streaming or full-national-ZIP importer;
  original bulk archives must be subset offline by the operator
  without changing header/layout/units.
- Headers must be unique; UTF-8 and CSV quoting/width are checked.
  Bad field codes, negative data, duplicates, nonconsecutive
  years and incompatible CBP vintage fail closed. Output values
  remain strings to preserve precision and leading zeros.
- Source-file SHA-256 identifies LOCAL bytes but does not
  cryptographically prove publisher authenticity or permissions.
- `config/industrial-naics-hypotheses.v1.json` maps 2022
  industries. 2023 CBP remains on 2017 NAICS: don't silently
  merge trends without an official one-to-one/many-to-many
  crosswalk and documented code mapping.
- No company names are harvested from Thomasnet or similar.
  No forbidden news scraping, login bypass or paid sources.
- BLS describes its published non-photo material as public
  domain; it asks for source credit. The Census Bureau's
  public data citation page recommends citing its program,
  vintage, table/file, URL and access date:
  https://www.census.gov/about/policies/citation.html
  Public publication of a dataset is not an automatic licence
  to scrape commercial website pages or ignore API limits.

## Windows PowerShell — zero-network validation

After updating `phase2/market-intelligence-collection` and
entering `phase2-market-intelligence`:

```powershell
node --test tests/industry-official-statistics.test.mjs
npm.cmd run research:naics-targets -- --vintage 2017
npm.cmd run research:industry-stats -- --dataset cbp_state_2023 --file examples/synthetic.cbp-state.csv --year 2023 --naics-vintage 2017 --codes 336412,333242
npm.cmd run research:industry-stats -- --dataset qcew_annual --file examples/synthetic.qcew-annual.csv --year 2025 --naics-vintage 2022 --codes 336412,333242
```

All fixture numbers are entirely **invented** and must never
be interpreted as real employment, manufacturing spending
or investment opportunities. Expected matched rows: CBP 3,
QCEW 3, with explicit suppressed/null values and no real
publisher calls.

## Before considering any live importer

1. Select one exact official file/table for the intended year,
   not a search-engine result or an unaudited mirror.
2. Verify current published file format, NAICS vintage,
   disclosure/noise codes, revision timestamps, published
   reuse/attribution requirements and request quotas.
3. Compare one operator-provided genuine bounded extract against
   the official layout; test missing fields, suppression, units
   and regional codes; resolve any discrepancy.
4. Independently authorize a separately bounded live publisher
   request or a streamed bulk download. Add enforced request,
   egress, byte and spending gates before activating collectors.
5. Keep evidence unverified until original bytes and release
   metadata are corroborated; no automatic market conclusions.

Part 2 engineering estimate stays around **65%**, whole
Phase 2 around **55%**, Part 3 **0%** until separately
accepted real-source collection.

## Windows focused test acceptance — 2026-10-13

Operator reported **10 tests, 9 passed, 0 failed, 1 Windows symlink privilege skip** using `node --test tests/industry-official-statistics.test.mjs` after updating branch to `466bee5`. The dedicated import CLI demo with synthetic CBP/QCEW CSV has not yet been reported from Windows. Perform the CBP demo next, then the QCEW demo; neither invokes network or production. The symlink test skip is a Windows privilege constraint, not an unexpected failure; Linux GitHub CI has exercised the check.

## Windows CBP and QCEW fixture import acceptance (2026-10-14)

The operator successfully ran both documented synthetic CSV commands after passing the focused tests. CBP 2023/2017-NAICS: **5 CSV data rows / 3 filtered**, local file SHA-256 `15ce7a0ecee3d49818ebf1e1cceaa6122e90b9237b3237c9c36b5efcb3def8b5`; the state 09/NAICS 336412 employment/payroll fields showed `SUPPRESSED`, with payroll correctly labelled in **thousands of USD**. BLS QCEW annual 2025/2022-NAICS: **4 CSV data rows / 3 filtered**, local file SHA-256 `d58eeba227ed0d8d4870c211acac8be71a1016c00c867ca216613c9a7bdbf126`; the state area 39000/NAICS 333242 measurements showed `SUPPRESSED`, with wage figures labelled **USD**. No errors were reported. The hashes identify only local fictional fixture bytes; neither publisher source identity nor currently published file format has been verified. The source-only Build 10H Windows acceptance steps are complete. **Next:** obtain and examine an official, bounded authentic CSV extract and compare against actual release documentation before changing a parser or scheduling downloads.


## Build 10I preparatory review — official CBP 2023 ZIP and record layout

The current Census Bureau official 2023 CBP page:
https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html
identifies a **10.9 MB state ZIP download**, publicly indexed as
`cbp23st.zip` under
https://www2.census.gov/programs-surveys/cbp/datasets/2023/ .
The Census data portal says **2023 remains the most recent reference
year** as of October 2026 and does not announce a 2024 release
date:
https://www.census.gov/programs-surveys/cbp/data.html

The official 2020-2023 STATE record layout is linked from
https://www.census.gov/programs-surveys/cbp/technical-documentation/record-layouts/state-record-layout.html
and declares the fields `FIPSTATE,NAICS,LFO,EMP_NF,EMP,QP1_NF,QP1,AP_NF,AP,EST`
plus numerous establishment/employment size-class columns.
Some additional official field names contain `<` (for example
`E<5NF`). **The current strict local CSV decoder rejects
non-alphanumeric/underscore field names and has a 256 KiB/1000
data-row cap**, so the true full state archive must not be passed
to the current importer unchanged. Passing a ZIP also fails
because the importer accepts CSV only.

The current fixture command validates a *projected 10-column
slice*, not the full publisher ZIP. Do NOT mislabel a modified
or projected sample as an unmodified official CSV. Real ingestion
requires a new SOURCE-ONLY transform which:
(a) checks that the origin is exactly the documented archive,
(b) bounds ZIP decompression and rejects zip-slip/archive bombs,
(c) validates the official full header and record layout,
(d) selects complete rows by exact requested 6-digit NAICS,
all-LFO totals and geographic region, (e) preserves 2017
NAICS vintage, flags, column provenance and original ZIP/CSV
SHA-256, and (f) produces an explicitly marked verified-layout
projection below the existing parser's 256 KiB/1000-row bounds.
Independently check file corrections and the published
disclosure/noise policy. **No live download or extract has
yet been performed.**

An operator may manually download the Census ZIP through
the official page once the workflow is prepared; CHUCK has
NO approved automated request or production entitlement.
Avoid a provider API key, publisher contact or commercial
scraping. The code for 10I is not yet implemented, and
neither 10H fictional importer has processed real Census
or BLS bytes.
