# BUILD_10J.3 — Census CBP 2023 release-byte verification pathway and access gates

**Reviewed:** October 14, 2026.  
**Scope:** SOURCE-ONLY / zero network / development branch `phase2/market-intelligence-collection`.  
**Result:** Official publication and API policy references documented; publisher ZIP-byte authentication STILL NOT ESTABLISHED.

## Why the 10J.2 matching-hash check is insufficient

The earlier operator successfully parsed a local Census-format `cbp23st.zip`, with SHA-256
`9fc306ecc4f9633092e2432c2db2acdf53798da0480e6f6beeb953d583b41ede`, ZIP CRC32 PASS, full Census-style 73-column state header and 348,204 rows inspected. Those facts establish internal local file consistency and parser compatibility. They do **not** independently establish publisher custody, the exact current archive revision, government source authentication, access rights, or 2026 industry growth.

Build 10J.1 and this review separately confirmed:

- The [official 2023 Census CBP release page](https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html) dates the **2023 reference-year** product to **June 26, 2025**, listing a **State File** (approximately 10.9 MB).
- The [official Census 2023 datasets directory](https://www2.census.gov/programs-surveys/cbp/datasets/2023/) lists `cbp23st.zip` with displayed last modified **2025-06-26 08:00** and rounded **11M** size. A directory date and rounded size are **not** a file digest, signed release manifest, secure acquisition receipt or release change history.
- The [CBP updates page](https://www.census.gov/programs-surveys/cbp/news-updates/updates.html) announces release of 2023 CBP/ZBP on June 26, 2025, but does **not** serve as an exhaustive item-level errata ledger for the ZIP.
- The [CBP data page](https://www.census.gov/programs-surveys/cbp/data.html), last revised September 16, 2026, identifies 2023 as its latest reference year and no scheduled 2024 release.
- The [CBP methodology](https://www.census.gov/programs-surveys/cbp/technical-documentation/methodology.html) says 2017–2023 CBP are based on **2017 NAICS**, explains noise/suppression and warns about longitudinal comparability. This is not 2026/2027 investment or buyer-demand evidence.
- **No authoritative publisher-published checksum or signed ZIP manifest was located in the official release page, official directory listing, CBP updates page or other published documentation reviewed.** This is a *bounded review result*, not proof that no such checksum exists anywhere. Exact archive-specific correction history remains unverified.

## Rights and use review: separate the API from a static State ZIP

The [Census Data API Terms of Service](https://www.census.gov/data/developers/about/terms-of-service.html), revised April 14, 2026, explicitly permits uses of the **API** to retrieve/display/analyze its public data, but also:

1. Prohibits use of the API data alone or in combination with other data to identify an individual respondent, business, establishment, or other entity. CHUCK's initial market intelligence has **no company-identification, directory scraping, lead harvesting or reidentification scope**.
2. Requires applications using the API to prominently display this notice: "This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau." It also prohibits implying Census Bureau endorsement.
3. Allows Census to restrict usage and access and to change API terms. Its [documented query guidance](https://www.census.gov/data/developers/guidance/api-user-guide/query-components.html) states up to 500 requests per IP/day without a key; that published maximum is **not** an approved CHUCK quota or permission to run a live request. No keys or paid calls have been enabled.
4. Covers the **Census API**. It cannot automatically be treated as a blanket licence, robots clearance or unlimited permission for automated bulk State ZIP fetching on `www2.census.gov`. Dataset-specific host access, applicable website notices and operational budget bounds still need review. [Census citation guidance](https://www.census.gov/about/policies/citation.html) says cite dataset name/vintage/file/URL/access date and that analysis conclusions belong to the analyst.

**Important:** Public access to data does not grant permission to identify protected respondent businesses. Do not combine CBP data with company lists to reverse engineer a respondent.

## Three possible source-identification pathways, in priority order

| Path | What it could establish | What it cannot establish | Current status |
| --- | --- | --- | --- |
| A. Independently authenticated official checksum or signed manifest | Exact archived bytes match the officially signed/published digest for a specific release | Automated rights, source accuracy, later revisions or economic growth | **BLOCKED:** no authoritative archive checksum found in reviewed materials |
| B. One operator-approved pinned, bounded HTTPS GET of `cbp23st.zip` | Origin observed via a controlled authenticated Census TLS connection, with a locally computed exact byte hash and dated acquisition receipt; can compare to accepted 10I local hash | Historical absence of earlier revisions; immutable publisher signing; API/bulk access rights by itself | **NOT AUTHORIZED:** would require separate scoped permission, explicit request/size/rate controls and independent audit |
| C. Narrow 2023 CBP API/data.census.gov aggregates reviewed in a separately permitted workflow | Partial content-level corroboration for equal vintage, geography, NAICS, measure, units and suppression flags | Cryptographic authenticity of the ZIP; independent-publisher corroboration (still Census); 2026 growth | **REVIEW-ONLY:** no API request and no approved collection |

Even a perfect hash match from a MANUALLY TYPED HTTP receipt remains a report, not a trusted acquisition audit; a mirror or second Census distribution channel is not a separately signed digest. Any future real data call requires a new, explicit authorization and a cost/security review; a machine-readable plan is not that authorization.

## Implemented: offline receipt assessment

Files:

- `shared/cbp23ReleaseVerification.js`: pure fail-closed source edition and policy planning helper, no network, no writes.
- `scripts/review-cbp23-release.mjs`: read-only preview command. Optional local JSON receipt draft/blocked plan, no-clobber and Git-ignored.
- `tests/cbp23-release-verification-offline.test.mjs`: focused fixture-only tests for spoofing, forged approvals, checksum-match misinterpretation, redirects, unsafe timestamps/headers/URLs, symlinks and zero-network CLI behavior.
- `package.json`: `research:cbp-release` preview and CI syntax check integration.

The user can optionally record a *hypothetical* human-observed HTTP acquisition receipt with exact Census URL, reported status 200, no redirects, size under the existing 24 MiB ZIP cap, SHA-256 and optional ETag/Last-Modified. Even if all of these operator-reported details match, **the tool always marks the receipt as untrusted**. It **never downloads the State ZIP**, verifies a TLS connection, approves source provenance, or writes production.

To preview in GitHub Actions no local PowerShell is necessary. Optional CLI for a developer's offline console only:

    npm run research:cbp-release

Opt-in local files (ignored, created with exclusive no-clobber writes):

    node scripts/review-cbp23-release.mjs --save-draft-file example.cbp-release-receipt.json --save-plan-file example.cbp-release-plan.json

A receipt is not a publisher-endorsed publication or signature.

## Absolute guards and next safe activity

- `archiveBytesAuthenticated=false`, `sourceReleaseAuthenticated=false`, `sourceCollectionEnabled=false`, `trustedSourceApproval=false`, `productionReady=false`.
- `automatedPublisherRequests=0`, `cloudflareProductionWrites=0`, `modelCalls=0`. Never deploy Workers, touch production D1 or add new Cloudflare spend under this build.
- No cross-year 2017/2022 NAICS joins, false zeroes for absent/suppressed data, company data collection or market investment claims.
- The 100-site manufacturing watchlist remains manual/disabled. `config/industrial-statistics-datasets.v1.json` remains intentionally unpromoted pending separate review.
- Existing accepted synthetic/real-format Build 10H/10I tests are not repeated locally, and user need not provide API keys.

**Next safe decision:** whether the operator separately approves a **single, bounded, controlled** official-source archive fetch or a small official API consistency check, after access terms and usage safeguards have been reviewed. Neither is carried out by this BUILD_10J.3 code. With no approval or independent publisher-signed digest, correct status is **SOURCE AUTHENTICATION PENDING**, not a permanent claim of successful cryptographic verification.

Engineering completeness estimate unchanged: Phase 2 Part 1 100% (frozen), Part 2 ~65%, Part 3 0%, overall Phase 2 ~55%. BUILD_10J overall stays OPEN until source-provenance/release evidence is independently established and collection authorization separately addressed.

## Source-only GitHub CI acceptance — October 14, 2026

- **Accepted source-only feature:** `12b698bf092672dab28ff76578783121cd238a3e`.
- **GitHub Actions:** [38580360504](https://github.com/KaranBarua01/CHUCK/actions/runs/38580360504) — SUCCESS, full source suite, no-deploy safety, isolated local D1 and three Worker dry-runs.
- Code was tested using synthetic/manually constructed metadata only; no publisher file byte authenticity was established. GitHub source CI is not Census publication verification.
- No local PowerShell replay, Census bulk ZIP fetch, paid provider, production D1 or Worker deployment. All source and collection gates remain FALSE.
- **BUILD_10J.3 source-only implementation ACCEPTED; overall BUILD_10J data-authentication milestone remains OPEN.**

## Superseding CBP API key requirement verified in BUILD_10J.4 (2026-10-14)

The Census 2023 CBP API documentation at
https://www.census.gov/data/developers/data-sets/cbp-zbp/cbp-api.html
(last revised May 20, 2026) now states that **ALL Census Data API queries
require an API key** and illustrates the key parameter in its example.
The earlier generic 500 unkeyed-query figure must **not** be used as
a basis for active or no-key 2023 CBP API calls. The BUILD_10J.4 code
changes the legacy unkeyed allowance to **0**, records required key and
keeps key provisioning and all requests unapproved. This does not
change bulk ZIP publisher-host access policies and does not enable
any source collection.
