# Build 10J.1 - Census CBP 2023 state archive provenance review

**Review date:** 2026-10-14
**Status:** OFFICIAL RELEASE METADATA CORROBORATED; LOCAL ARCHIVE AUTHENTICITY NOT ESTABLISHED.
**Work scope:** human-directed documentary research of public Census HTML pages and directory indexes only. No Census dataset ZIP was fetched, no publisher API called and no collector was activated by CHUCK.

## Why this review exists

Build 10I validated the structure and internal integrity of an operator-local Census-format state ZIP containing 348,204 rows. A passing ZIP CRC, layout check and a locally computed SHA-256 do not prove that the bytes were issued by the Census Bureau or that they are the latest unchanged release. This review keeps publisher metadata, local parser evidence and cryptographic source authentication separate.

## Documentary findings and official citations

1. **Publication and origin: VERIFIED AS PUBLISHED METADATA.** The Census Bureau's "County Business Patterns: 2023" release page dates this data product **June 26, 2025** and directly lists a **State File** ZIP of approximately 10.9 MB. The page reports disclosure review approval CBDRB-FY25-0158. Reference: https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html
2. **Official archive directory: VERIFIED AS A PUBLIC LISTING, NOT AS BYTES.** The official Census www2 directory lists **cbp23st.zip** with a displayed **2025-06-26 08:00** last-modified value and rounded **11M** size. The directory listing is not a signed manifest, checksum or guarantee against later replacement. References: https://www2.census.gov/programs-surveys/cbp/datasets/2023/ and https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip . The ZIP URL is documented here; CHUCK did NOT request that ZIP.
3. **Separate release announcement: VERIFIED.** The Census CBP updates page confirms that 2023 CBP and ZBP were released **June 26, 2025**: https://www.census.gov/programs-surveys/cbp/news-updates/updates/june-2025.html
4. **Current published CBP reference year: VERIFIED FOR THE REVIEW DATE.** The Census CBP data page (page last revised **September 16, 2026**) says **2023 remains the most recent reference year**; no 2024 release date has been set while Census evaluates alternatives to noise infusion following the Department of Commerce administrative order. This is a current publishing-status caveat, not a revision of the 2023 values: https://www.census.gov/programs-surveys/cbp/data.html
5. **Record-layout family: VERIFIED IN DOCUMENTATION.** Census identifies a **2020-2023 State Record Layout**. The 73-column exact-header check and slash-padded NAICS support were independently tested only against the operator-local file in Build 10I; layout compatibility does not identify original publisher bytes. References: https://www.census.gov/programs-surveys/cbp/technical-documentation/record-layouts/state-record-layout.html and https://www2.census.gov/programs-surveys/cbp/technical-documentation/records-layouts/2020_record_layouts/state-layout-2020.txt
6. **Classification and measurement: VERIFIED IN DOCUMENTATION.** Census methodology states **2017-2023 CBP use 2017 NAICS**; its historical comparability guidance warns of changing industrial definitions and geographies. The CBP glossary defines establishments as business locations, employment around March 12, and G/H/J noise plus S/N publication/noncomparable flags. Historical CBP employment/payroll are not CapEx, current demand, named companies or industry growth. References: https://www.census.gov/programs-surveys/cbp/technical-documentation/methodology.html and https://www.census.gov/programs-surveys/cbp/about/glossary.html
7. **Citation/reuse documentation: PARTIAL DOCUMENTATION VERIFIED.** The Census public-use/citation statement requests citation of the original program, file, vintage, URL and access date; derivative interpretations are the analyst's responsibility. This does **not** independently approve a CHUCK automated downloader, scraping, unbounded access or an AI-based production collector. Reference: https://www.census.gov/about/policies/citation.html

## Publisher checksum and release-revision gaps

- **Official SHA-256 / signed manifest:** NOT LOCATED in the official release page, directory listing, CBP data page or release announcement reviewed on 2026-10-14. This is a limited search result, NOT proof that Census never published a checksum elsewhere.
- **Exact current published ZIP byte identity:** UNVERIFIED. The directory's size and last-modified timestamp cannot be compared cryptographically with the operator's file.
- **Post-release corrections / errata for this exact ZIP:** NOT INDEPENDENTLY ESTABLISHED. The reviewed pages do not provide an exhaustive signed revision ledger; do not claim that there were zero changes.
- **Usage limits, robots policy and approval for CHUCK's intended automated collection:** NOT CLEARED. Reviewing published HTML documentation is not approval to make live automated data requests.
- **Cross-year applicability:** historical 2017-NAICS CBP observations do not establish 2026/2027 demand. No 2017-to-2022 NAICS crosswalk has been verified; no comparison, join or sector ranking is authorized.

## Operator-local evidence (Build 10I; ALREADY ACCEPTED - DO NOT REPEAT)

- Source file name: cbp23st.zip; operator-reported local ZIP SHA-256:
  `9fc306ecc4f9633092e2432c2db2acdf53798da0480e6f6beeb953d583b41ede`
- Local DEFLATE member cbp23st.txt: **92,967,992** expanded bytes; local member SHA-256:
  `41a4c6161fb9cc5c59a74fea80667ef5f6203ce9136ba4cc2696e7098095ab0c`
- Local CRC32 PASS, 73 columns PASS, 348,204 inspected data rows, three filtered 2017-NAICS/LFO-total records. These results demonstrate parser compatibility and internal local-file integrity ONLY.
- The file and any real projected CSV were never committed to GitHub. The source-file authenticity gate stays false.

## Source trust assessment (2026-10-14)

| Gate | Finding |
| --- | --- |
| Census identity, publication landing and public State ZIP listing | Verified from official pages |
| Publisher-stated release date and currently listed reference year | Verified from official pages |
| Published layout, vintage, terminology and disclosure caveats | Documented; local-format test already accepted |
| Operator ZIP matching a Census-published SHA-256 or signed artifact | **NOT VERIFIED** |
| Exact ZIP post-release revision history / errata completeness | **NOT VERIFIED** |
| CHUCK automated publisher access and intended reuse rights | **NOT APPROVED** |
| Production collection, database writes, deployments and market-growth claims | **NOT APPROVED** |

**Immutable operating decisions:** trustedSourceApproval=false; sourceCollectionEnabled=false; archiveBytesAuthenticated=false; releaseVersionAuthenticated=false; productionReady=false; automatedPublisherRequests=0; cloudflareProductionWrites=0; paidApiOrModelCalls=0.

Do not update the dataset catalog's `synthetic_fixture_only` status merely because the operator-local ZIP parsed. That metadata is historically stale with respect to local parser compatibility, but promoting it to source-authenticated without independent official byte/release evidence would be incorrect.

## Next one safe action (10J.2)

Prepare a strictly OFFLINE source-authentication evidence packet/checklist that distinguishes (a) operator-observed download URL and file hash, (b) authoritative official publication metadata, (c) an independently published verifiable checksum/signature **if one becomes available**, and (d) unresolved release/errata/access gaps. It MUST fail closed and MUST NOT convert a manually entered claim, CRC, timestamp, file size or local hash into government byte authentication. No new publisher dataset download, company harvesting, paid service, Cloudflare change or local Build 10I retest is authorized here. Request narrowly scoped authorization before any future publisher-data access.

**Latest accepted feature remains Build 10I** at `790d338806df9cb62e207a040003941112612d45` with successful feature CI https://github.com/KaranBarua01/CHUCK/actions/runs/38565415204 . Engineering progress estimates unchanged: Part 1 100% frozen, Part 2 ~65%, Part 3 0%, total Phase 2 ~55%. Build 10J source authentication is **OPEN**, not accepted as complete.
