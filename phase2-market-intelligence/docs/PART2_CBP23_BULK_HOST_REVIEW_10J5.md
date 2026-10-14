# BUILD_10J.5 — Census bulk-distribution and robots documentary review

**Reviewed:** 2026-10-14
**Status:** OFFICIAL PUBLIC BULK-DOWNLOAD ROUTE DOCUMENTED; EXACT WWW2 AUTOMATED-ACCESS AND ROBOTS DIRECTIVES NOT VERIFIED.
**Scope:** Human-directed reading of public documentation and the official HTML directory, then source-only GitHub code/test/doc revisions. NO Census ZIP was fetched, parsed, or placed in GitHub. No CHUCK publisher collector, API call, paid operation, production deployment, or D1 write was enabled.

## Evidence hierarchy and findings

1. **Census officially distributes full public datasets through its FTP server.** The Census Open Data page, last revised July 8, 2026, states that users can visit its FTP server to download full datasets. This gives affirmative official evidence of a public bulk-file distribution route, not a separate license for unbounded automated crawling. Official URL: https://www.census.gov/topics/research/research-transparency-public-access/open-data.html .
2. **The named State ZIP is listed in its official 2023 CBP release and directory.** The Census 2023 CBP release identifies a State File ZIP. The www2 file directory identifies cbp23st.zip with a displayed 2025-06-26 08:00 directory last-modified time and rounded 11M size. Neither is a signed version history or checksum. Official URLs: https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html and https://www2.census.gov/programs-surveys/cbp/datasets/2023/ .
3. **Published Census policies do not, in the pages inspected, establish an unrestricted www2 bulk-download automation allowance.** The general Census Policies and Notices page links to program and data policies but does not itself provide a specific robots decision for the exact CBP ZIP path. The Census API Terms of Service are specific to API operations; a rule applicable to API queries is not automatically a rule granting unattended access to the www2 bulk-file host. Official URLs: https://www.census.gov/about/policies.html and https://www.census.gov/data/developers/about/terms-of-service.html .
4. **Exact www2 robots text was NOT verified.** A human-directed public-document retrieval attempt at https://www2.census.gov/robots.txt via the available research interface returned an inaccessible/not-renderable result. No contents, HTTP status, dates or instructions were obtained. Do not assert the file is missing or that it contains Allow/Disallow. Do not infer the host permits or prohibits any specific path. This unresolved evidence must remain an access-policy blocker.
5. **CBP API is separate, and its key is free.** Current Census CBP API documentation says an API key is required. The Census Data API User Guide (May 2026) describes registering for a key free of charge. This does not provide a key to CHUCK or authorize any API request, and API data checks could corroborate content but not prove the exact bulk ZIP file's bytes. Official URLs: https://www.census.gov/data/developers/data-sets/cbp-zbp/cbp-api.html and https://www.census.gov/data/developers/guidance/api-user-guide.API_Key.html .
6. **Census published data vs. restricted-use data.** The Open Data page distinguishes openly published statistical datasets from restricted-use information. CHUCK must not use disclosed aggregates to reconstruct individual business records, and must preserve NAICS vintage and disclosure caveats. The prior operator ZIP parser success remains evidence of compatibility only, not official hash authentication.

## Decision: distinguish a public file from an approved unattended collector

| Question | Evidence decision |
| --- | --- |
| Does Census deliberately distribute the 2023 CBP State ZIP as a public bulk download? | YES, documented by the official release, official directory and Open Data page |
| Are the exact original publisher ZIP bytes independently authenticated? | NO; there is still no trusted official digest or controlled retrieval audit |
| Does the available review prove that www2 allows an unattended CHUCK downloader? | NO; current robots/host-specific access material was not verified |
| Does an inability to retrieve robots.txt prove Disallow or Allow? | NO to both |
| Is the Census API a free-key alternative for narrowly scoped comparisons? | Documented free key registration; actual access NOT approved; not equivalent to bulk ZIP signature verification |
| Can the project enable a production collector, paid service, or D1 write now? | NO; explicit permissions remain false |
| Do published historical CBP aggregates establish current market demand or individual companies? | NO |

**Practical effect:** source-only code now distinguishes *official public file distribution documented* from *automated source access not cleared*. The former is TRUE. The latter remains unverified and nonexecutable. Do not change the dataset catalog to authenticated or production-trusted.

## Recommendation and next meaningful step

Stop producing consecutive redundant provenance worksheets without new external evidence. The operator already possesses an accepted local Census-format archive with its reported checksum, and a second unapproved direct download would consume effort without proving a historical signed release if no official signature can be located.

1. In a separately approved discussion, choose whether an exact-host, one-time download is worth doing to corroborate the local archive bytes, or instead pursue a free Census API key for a later, narrowly limited content check. An API-key route still needs use/attribution review and is not a direct ZIP hash signature.
2. In the meantime, **move development to independent offline evidence-quality and cross-source comparison engineering**, using synthetic fixtures and clearly flagged, operator-supplied historical data. Do not turn 2023 employment, establishments or payroll into 2026/27 growth predictions. This moves CHUCK toward useful market intelligence without violating its present production/source restrictions.
3. A real source-data request, company harvesting, paid model, production write, or Cloudflare deployment remains outside the scope of this work. The $5 Cloudflare target remains an unenforced goal, not a spending guarantee.

**Build 10J.5 is an evidence classification and fail-closed source-only code/test update, NOT completion of overall BUILD_10J source authentication.** Existing estimates remain Part 1 100% frozen; Part 2 ~65%; Part 3 0%; overall Phase 2 ~55%. The next safe coding milestone should be an offline cross-source quality/competing-signals gate, NOT another copy of the same unverified ZIP review.

## CI acceptance — 2026-10-14

- Source-only feature accepted: deee1dbd021bd83a0c33ce0adc15df8235682b64.
- GitHub Actions CI: https://github.com/KaranBarua01/CHUCK/actions/runs/38586648663 — SUCCESS (new source-status safety assertions, all other source tests, local D1 safeguards, frozen branch checks and API/Collector/Analyst Worker dry-runs).
- Official public bulk distribution is documented; unattended Census www2 access rules remain UNKNOWN and source ZIP bytes are NOT independently authenticated.
- No new publisher requests, paid services, data collection, production D1 writes, deployment or cloud resources. Engineering estimates unchanged.
- NEXT engineering task: offline multi-source signal quality / contradictory-evidence handling rather than another redundant Census provenance packet. An actual Census file GET still requires separate scoped permission and host policy review.

