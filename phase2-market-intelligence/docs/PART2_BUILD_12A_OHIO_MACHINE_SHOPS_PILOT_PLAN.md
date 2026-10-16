# BUILD_12A — Ohio Machine Shops, Census 2023 CBP API: bounded pilot specification

**Status: PLANNING ONLY — NOT AN APPROVED LIVE DATA REQUEST.**
**Prepared:** 2026-10-16 UTC; **Branch:** phase2/market-intelligence-collection; **Scope:** CHUCK Phase 2 backend documentation only.
**Accepted predecessor:** BUILD_11F at b7f6d7ee72c545528865ef4d1db2665ca1e18822; [632/632 source tests and no-deploy CI](https://github.com/KaranBarua01/CHUCK/actions/runs/38897820256).
**Prior accepted docs head:** 925ac5c19e0e4cb5ad7f2d10eb6107d2965d0e60; [docs CI succeeded](https://github.com/KaranBarua01/CHUCK/actions/runs/38898312575).
**Machine-readable companion:** [PART2_BUILD_12A_OHIO_MACHINE_SHOPS_PILOT_PLAN.json](PART2_BUILD_12A_OHIO_MACHINE_SHOPS_PILOT_PLAN.json).

## Mission and non-mission

Move from simulated or operator-uploaded Census-like files to exactly **one** separately approved, original Census Data API JSON response, captured through independently verified HTTPS transport, with a redacted origin receipt, original-byte SHA-256, and bounded schema validation.

This document authorizes and implements **no network code or live request**. BUILD_12A is NOT complete; this is its documentation/readiness checkpoint. No Census API key was created, requested, stored or used by this work. A local response-shape parser exists from BUILD_11F, but it does NOT verify publisher transport. Do not confuse a successful offline fixture, a manual ZIP checksum or documentation research with authenticated data.

## Fixed selection

| Field | Fixed pilot value |
| --- | --- |
| Official publisher | U.S. Census Bureau |
| Dataset | 2023 County Business Patterns (CBP) |
| API origin and path | https://api.census.gov/data/2023/cbp |
| HTTP method | GET (proposed after approval only) |
| Geography | Ohio, state FIPS **39**, not all states |
| Industry | 2017 NAICS **332710**, Machine Shops |
| Legal Form of Organization | LFO=001 (total) |
| Employment Size | EMPSZES=001 (total) |
| Metrics | ESTAB, EMP, PAYANN; optional disclosure flags requested |
| Expected shape | Header row + precisely one state/NAICS total row; anything else fails closed |
| Survey reference | 2023 historical snapshot, never a 2026 growth estimate |

Census's current [2023 CBP variables](https://api.census.gov/data/2023/cbp/variables.html) list relevant variables and attributes; its [examples](https://api.census.gov/data/2023/cbp/examples.html) show the state geography, NAICS filter, LFO=001, EMPSZES=001 and key parameter. The [2017 NAICS industry description](https://www.census.gov/naics/resources/archives/sect31-33.html) identifies 332710 as Machine Shops.

## Exact non-executable proposed request shape

The following URL is for **review only**. It intentionally has **no key** and MUST NOT be executed as part of this planning work:

~~~text
https://api.census.gov/data/2023/cbp?get=NAME,NAICS2017,NAICS2017_LABEL,ESTAB,EMP,PAYANN,LFO,EMPSZES,YEAR,ESTAB_F,EMP_F,PAYANN_F&for=state%3A39&NAICS2017=332710&LFO=001&EMPSZES=001
~~~

- Exact approved-after-review parameter names/values: get=NAME,NAICS2017,NAICS2017_LABEL,ESTAB,EMP,PAYANN,LFO,EMPSZES,YEAR,ESTAB_F,EMP_F,PAYANN_F, for=state:39, NAICS2017=332710, LFO=001, EMPSZES=001.
- The Census-issued key would be appended as the **key** parameter inside a private, separately approved capture runner. The actual key must never appear in the repository, command-line history, browser URL, CI logs, exception logs, raw evidence, or audit JSON.
- Do not print a full key-bearing URL, even for failed requests. Log only allowlisted method, host, path and nonsecret query fields.
- Current CBP documentation requires a Census API key. [Official registration guidance](https://www.census.gov/data/developers/guidance/api-user-guide.API_Key.html) says registration is free and describes email activation. **Registration, secret creation and secret insertion are not authorized by the current user instruction.**
- The exact requested attributes, returned headers and API behavior must be reviewed and then validated by the one approved response. Failure does not authorize a retry, a broader query, another state or a different dataset.

## Authorization and credential preconditions (all still open)

Before any HTTP GET, request **separate operator approval** identifying this exact publisher, state FIPS 39, NAICS 332710, fixed parameters, one-request envelope, whether it runs operator-local or on an explicitly approved nonproduction host, retention policy, and cost restrictions. Approval for this Markdown/JSON planning work is NOT permission to obtain a key or to fetch data.

1. Operator independently registers and activates the Census API key under [Census developer instructions](https://www.census.gov/data/developers/guidance/api-user-guide.API_Key.html), after expressly authorizing that step. Do not paste it into chat or an issue.
2. Store the key only in a private local secret/environment variable, or in separately approved server-side secret storage. A browser, LYNX frontend, GitHub environment log or public function is not a secret store. Secret injection into Cloudflare is a separate gated operation.
3. Reconfirm [Census CBP key rules](https://www.census.gov/data/developers/data-sets/cbp-zbp/cbp-api.html), [Data API terms](https://www.census.gov/data/developers/about/terms-of-service.html), actual quotas and applicable published policies immediately before approval. Do not reuse older generic unauthenticated 500/day examples.
4. Census permits API retrieval and statistical analysis under its terms, but forbids re-identification or identifying joins, requires prominent Census API non-endorsement attribution in products, and disallows presenting altered/derived work as the original Census output.
5. Check current [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and the operator's account usage before any Cloudflare-hosted execution. The existing approximate USD 5/month objective is NOT an enforced cap; free Census registration does not make Cloudflare execution universally free.

## Hard envelope for a later separately approved run

| Control | Proposed maximum |
| --- | --- |
| Publisher data GETs | **1 total** |
| Retries and redirects | **0 and 0** |
| Real wall-clock deadline | **15,000 milliseconds** |
| Response body (measured while streaming, no oversized buffering) | **131,072 bytes / 128 KiB** |
| Expected accepted data rows | **1**, plus headers |
| TLS and exact origin | Validate api.census.gov; reject other hosts and redirects |
| HTTP status / content-type | Validate before accepting JSON |
| Schedule/cron/queue | Disabled |
| Worker deployment | None approved |
| Production D1, AI and LYNX | None approved |
| New paid resources | None authorized |

If a connection fails or response is malformed, record a redacted failure; do not automatically perform a second request. Do not fall back to www2.census.gov ZIP, BLS, search engines or a wider industry/geography. The previously deferred static ZIP host remains blocked.

## Capture, integrity and statistical interpretation

A future operator-approved trusted runner should capture original JSON bytes outside GitHub, an exact UTC request start/end timestamp, response status and content-type, original SHA-256, original byte size, and a redacted TLS/hostname/audit receipt. The key and full key-bearing request URL must not be captured. HTTPS origin plus a credible runner receipt can support transport custody, but SHA-256 alone is NOT a Census digital signature or signed release manifest.

Reuse BUILD_11F shared/cbp23ApiPilotReview.js as the existing strict response-shape validator, but do NOT silently promote its OPERATOR_FILE_UNVERIFIED label to publisher-authenticated. A new separately reviewed capture-to-provenance boundary is required. Validate NAME, NAICS2017=332710, state=39, LFO=001, EMPSZES=001, optional YEAR=2023, and ESTAB/EMP/PAYANN with their optional suppression flags.

- **ESTAB** is establishments, **EMP** is employment during the March 12 reference week, **PAYANN** is annual payroll in **thousands of U.S. dollars**.
- An explicit numeric 0 stays 0; flagged, suppressed, blank and sentinel values stay **unavailable**, not 0.
- CBP measures employer establishments; never claim it is the full population of all machine shops, including nonemployer activity.
- One historical 2023 state-industry observation cannot prove 2026 manufacturing demand, employment momentum, reshoring or a market opportunity.
- Do not combine CBP with BLS/QCEW or other datasets to re-identify employers. Cross-series growth/comparability requires a separate definition and vintage review.

## Acceptance gates and next safe engineering action

**Planning checkpoint (this task):** machine handoff synchronized to BUILD_11F; this plan and matching JSON reviewed; canonical handoff and progress tracker point here; dev-branch GitHub CI runs with no deployment. This does not close BUILD_12A or change the ~55% Phase 2 engineering estimate.

**Future BUILD_12A live acceptance (NOT authorized now):** explicit exact-run permission + private key + current policy/billing review; one bounded original HTTPS response and trustworthy redacted receipt; structural/metric/suppression checks; independent record of no added live calls, no production side effects and cost observations. If any gate fails, keep BUILD_12A open with a blocker.

**Next safe step after this documentation-only checkpoint:** design and test a local, entirely simulated transport/capture adapter and independent redaction/quota guards, then separately ask for permission before provisioning an API key or making a real Census data GET. Keep the frozen Phase 1/main and Phase 2 Part 1 branches and all production D1/Workers unchanged.

**Actions taken by this planning checkpoint:** zero data API GETs, zero archive GETs, zero key registrations/secrets, zero model calls, zero production D1 writes, zero deployments, zero new billed resources.
