# BUILD_10J.4 - One-off Census CBP source access preflight (OFFLINE ONLY)

**Review date:** 2026-10-14
**Branch:** phase2/market-intelligence-collection
**Scope:** source-only safeguards and decision checklist, zero network requests, no publisher ZIP, API, production D1, Worker or paid services.

## Decision boundary

BUILD_10J.4 implements the **nonexecuting, operator-gated** plan for a possible single Census 2023 CBP State ZIP retrieval. The operator approved working on this safe implementation, NOT the later publisher data download. No execution is authorized. The prior Build 10I Census-format archive read (348,204 rows, 3 selected) remains accepted without rerun. Its locally calculated ZIP SHA-256 does not prove official publisher byte identity.

## Verified documentary basis

- [2023 Census CBP release](https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html) is for reference year 2023, published June 26, 2025.
- [Census CBP datasets directory](https://www2.census.gov/programs-surveys/cbp/datasets/2023/) lists **cbp23st.zip** dated 2025-06-26 08:00 with rounded 11M size. This index is NOT an archive signature, authoritative published checksum, immutable historical version ledger or automatic permission for programmatic downloading.
- [Census CBP data status](https://www.census.gov/programs-surveys/cbp/data.html) still describes 2023 as its latest reference year as of 2026-10-14. Its historical figures use 2017 NAICS and are not contemporaneous 2026 CapEx or market-growth evidence.
- [Census data citation guidance](https://www.census.gov/about/policies/citation.html) calls for the program, file, vintage, URL and access date. Conclusions belong to the analyst.
- [Census Data API terms](https://www.census.gov/data/developers/about/terms-of-service.html) prohibit identifying respondent businesses and require a nonendorsement notice for applications using its API. These are **API** terms, not an authorization of unattended static ZIP downloads from the www2 host.
- **Critical update:** [Current CBP API documentation](https://www.census.gov/data/developers/data-sets/cbp-zbp/cbp-api.html), last revised May 20, 2026, states that **all Data API queries now require an API key**. An earlier general 500-unkeyed-queries statement in BUILD_10J.3 is superseded for the current CBP API. The earlier code and focused test are adjusted here. No key is needed for this offline preflight.
- **Still unknown:** exact host-specific automated bulk ZIP access conditions, current www2 robots directives, publication revisions/errata completeness and a signed official checksum for this particular ZIP. A limited review not locating a checksum is not proof that none exists. These unresolved findings block actual requests.

## Proposed maximum limits (NOT EXECUTABLE)

| Proposed property | Planned bound | Authority today |
| --- | --- | --- |
| URL | https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip only | No publisher request authorized |
| Method | GET, exact HTTPS URL | No transport enabled |
| Requests | At most 1 in any separately approved one-shot exercise | **0 approved now** |
| Redirects/retries/schedules | 0/0/disabled | Disabled |
| Concurrency | 1 if later approved | Disabled |
| Timeout | 30 seconds planning ceiling | No executable transport |
| Archive bytes | 25,165,824 (24 MiB) | Proposed, not real network enforcement |
| Expanded data | 268,435,456 (256 MiB) | Existing Build 10I parser boundary |
| Maximum inspected source rows | 1,000,000 | Existing Build 10I parser boundary |
| Selected rows / projected CSV | 1,000 / 262,144 bytes | Existing Build 10I parser boundary |
| Cookies, auth headers, proxy credentials | Forbidden for proposed ZIP route | None provided |
| Cloudflare cost | ~USD 5/month target, **not a guaranteed cap** | No new billed resource |
| Production D1, Workers, paid LLM or API | Off | No authorization |

A future executable fetch would need independent security review, actual byte/timeout/redirect enforcement, correct Content-Length and response validation, TLS and proxy controls, cancellation and audit trail. This document is not that transport. No original ZIP bytes or confidential review files are committed, fetched or sent to GitHub/ChatGPT/D1.

## Source-only implementation

- **shared/cbp23AccessPreflight.js:** Pure zero-I/O manual review validator, fail-closed checklist and blocked summary. Fixed publisher URL and seven review dimensions; manual notes never grant access.
- **scripts/preview-cbp23-access.mjs:** Local read-only command. Optional ignored, no-overwrite JSON draft and summary. Rejects unknown or executable flags, traversal and symlinked input.
- **tests/cbp23-access-preflight-offline.test.mjs:** Negative cases for URL spoofing, fake approvals, time and documentation falsification, source scope and no-clobber.
- **package.json and .gitignore:** New npm preview target, syntax checks and ignored local outputs.
- **Existing 10J.3 module and tests:** Current CBP API key requirement supersedes generic historical unkeyed guidance; no API calls were made.

The seven operator-review checks are: archive listing; bulk download access rights; host robots/automation; citation/reuse; revision/errata; confidentiality/NAICS; and transport/budget safeguards. They start **not_reviewed**. Human observations must have an official HTTPS citation, a bounded note and recent UTC time. The only alternative is **operator_reported**, never approved or independently authenticated. Even when all seven are reported: **trustedSourceApproval=false; operatorReleaseAuthorized=false; sourceCollectionEnabled=false; executable=false; activePublisherRequests=0.**

Optional local read-only preview from phase2-market-intelligence:

    npm run research:cbp-access-preflight

Optional ignored no-overwrite review artifacts:

    node scripts/preview-cbp23-access.mjs --save-draft-file example.cbp-access-review.json --save-packet-file example.cbp-access-preflight.json

**No local PowerShell replay is needed to accept code**. Existing GitHub Actions CI runs the synthetic source-only and safety tests. The documentation and code cannot authenticate a Census release or override independent permission requirements.

## Next safe step

After CI acceptance, separately decide whether a single controlled official archive acquisition is necessary at all; first establish precise publisher-host access and robots rules, and request a new scoped operator approval before any GET. A narrow CBP API check would be a separate, key-requiring, still-unapproved workflow. Neither is implied by BUILD_10J.4.

Frozen Phase 1 and Phase 2 Part 1 unchanged, dataset catalog not promoted, collectors and publisher watchlist disabled, no production access. Part 2 estimated 65%, Phase 2 overall ~55%, Part 3 0%.

## GitHub source-only CI acceptance — 2026-10-14

- Accepted 10J.4 code SHA: `2a4db029eeca2caa5adcf87677fc9d2b6b9c24a1`.
- [GitHub Actions CI 38585230513](https://github.com/KaranBarua01/CHUCK/actions/runs/38585230513): **SUCCESS**. Full source suite, negative tests for fake approvals and unsafe URLs, current Census CBP API-key correction, frozen-branch checks, local D1 integration and API/Collector/Analyst Worker dry-runs passed.
- No production D1, Worker deployment, paid models/APIs, new Cloudflare resources, publisher ZIP retrieval, Census API request or Build 10I operator re-run.
- **BUILD_10J.4 SOURCE-ONLY IMPLEMENTATION ACCEPTED.** Publisher-byte authenticity, exact bulk-host rights and robots directives remain unverified. BUILD_10J overall stays OPEN. Engineering estimates remain Part 2 ~65%, overall ~55%, Part 3 0%.

## BUILD_10J.5 independent bulk-distribution documentation (2026-10-14)

The official Census Open Data page states that users should visit its
FTP server for full public datasets. Combined with the official 2023
CBP State ZIP release page and directory, this documents public bulk
distribution. Host-specific unattended collector rights and exact
www2 robots contents remain NOT VERIFIED; public manual availability
must not silently promote source collection to true. The robots URL
could not be retrieved in this research interface; no Allow/Disallow
result is invented. The Census API key has a documented free
registration path but is still unprovisioned and unapproved.
See docs/PART2_CBP23_BULK_HOST_REVIEW_10J5.md for citations,
confidence tiers and the next meaningful offline engineering task.

