# BUILD_11E — Independent Census source-document policy and release review

**Accepted source commit:** `f5435c0070a745e1504cf1a8a998eb887d8a09bd`.
[No-deploy CI 38894054899](https://github.com/KaranBarua01/CHUCK/actions/runs/38894054899)
**PASS 621/621 tests**, frozen Phase 1, isolated local
D1 safeguards and three Worker dry runs.

**Review date:** 2026-10-16 (UTC/IST calendar date).
**Repository:** `KaranBarua01/CHUCK`, branch `phase2/market-intelligence-collection`.
**Scope:** Review **public original Census documentation**, directory index
and current publisher policy context **without downloading or
requesting `cbp23st.zip`**, activating collectors or using paid/cloud
resources. Search and document-page browsing occurred; no new CHUCK
collector or publisher-data acquisition ran. Observations are
web-browser/indexed-page findings, **not a cryptographically verified
live connection receipt or legal permission opinion**.

## Target source

```text
Source ID: census_cbp_state_2023
Candidate original: https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip
Reference year: 2023
Declared NAICS vintage: 2017
```

Previously operator-observed BUILD_10I local ZIP SHA-256:
`9fc306ecc4f9633092e2432c2db2acdf53798da0480e6f6beeb953d583b41ede`.
This **does not authenticate the Census original**.

## Evidence from official Census-hosted pages

| Check | URL and publisher-document evidence | What it actually establishes |
| --- | --- | --- |
| 2023 published dataset | [2023 CBP publication](https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html) | Release listed as **2025-06-26**. Census links a **State File [10.9 MB]** and identifies disclosure-review approval CBDRB-FY25-0158. A public link does not attest exact bytes or autonomous scraping permission. |
| Exact state ZIP listing | [www2 2023 directory](https://www2.census.gov/programs-surveys/cbp/datasets/2023/) | Shows `cbp23st.zip`, **2025-06-26 08:00**, displayed **11M** (rounded). The directory view may be indexed/cached; modification timestamp/size are not a publisher-signed checksum, complete revision ledger or real download receipt. |
| Latest CBP reference year | [CBP data overview](https://www.census.gov/programs-surveys/cbp/data.html) | Current indexed version says **2023 is the latest reference year**; page revised **2026-09-16**. It reports no planned 2024 data release date while Census responds to the June-2026 Department of Commerce order on noise infusion. Older cached renderings of this page did not show the newer notice; capture date matters. |
| Historical methodology | [CBP methodology](https://www.census.gov/programs-surveys/cbp/technical-documentation/methodology.html) | Explicitly lists **2017–2023 using 2017 NAICS**; differences in survey/geography/NAICS affect comparability. This page now warns parts of its methodology text are not current due to changing noise-infusion requirements. Do not treat suppression or noise as exact 2026 values. |
| Public-file citation | [Census citation guidance](https://www.census.gov/about/policies/citation.html) | Recommends Census author, program/table/file, vintage, version/access date and URL. Derived analysis conclusions belong to the analyst, not Census. Citation guidance does **not** independently license unbounded automatic archive requests. |
| API terms, **different transport** | [Census API terms](https://www.census.gov/data/developers/about/terms-of-service.html) | Census's published terms cover the **Data API**; indexed text includes non-identification and nonendorsement restrictions. Direct current page rendering failed in the review browser, so this is indexed-document evidence. API terms do **not** establish the `www2` static ZIP host policy. |
| CBP release updates | [CBP updates](https://www.census.gov/programs-surveys/cbp/news-updates/updates.html) | The visible updates include the June 26, 2025 release. These entries do not constitute a certified full ZIP correction/errata/revision ledger. |
| Errata visibility | [Census errata notes](https://www.census.gov/data/errata-notes.html) | The page displayed dynamic-loading placeholders without a populated 2023 CBP filter/result list. **Cannot certify that no corrections exist.** |
| Other-host robots | [`www.census.gov/robots.txt`](https://www.census.gov/robots.txt) | Text could be viewed for documentation host `www`. This is a **different host** and cannot substitute for the `www2` archive host's robots directives. |
| Exact-host robots | [`www2.census.gov/robots.txt`](https://www2.census.gov/robots.txt) | Research browser returned **not accessible via this tool**. Do not interpret this as a `Disallow` or `Allow`. Exact-host rules **remain unverified**. |

All URLs above were reviewed or attempted on 2026-10-16.
Web-search index freshness varies; the `www2` directory and some
page views may be cached older than this review. Those limitations
are retained in the machine-readable evidence packet.

## What is and is not verified

**Supported from publisher documentation:**
- Census hosts a publication page for 2023 CBP, dated 2025-06-26.
- Census publicly lists a State ZIP file in the exact `www2`
  directory and shows an approximate size and index timestamp.
- Census's indexed CBP overview describes 2023 as the latest
  reference year as of its 2026-09-16 update; no 2024 schedule.
- The old CBP series uses 2017 NAICS through 2023 and includes
  suppression/noise caveats.
- Census documents how to cite public data and distinguish
  Census statistics from conclusions drawn by third parties.

**Not supported / not independently verified:**
- The content of `https://www2.census.gov/robots.txt` for CHUCK's
  actual planned user agent, or an official host-specific
  unrestricted automated ZIP access/rate/retention policy.
- An exact static archive license/reuse statement authorizing
  CHUCK's proposed automated acquisition. An openly linked file
  and broad citation guidance are not the same as access clearance.
- Any Census-published SHA-256 or signed manifest for exact
  `cbp23st.zip` bytes. No such authenticator was located on the
  pages reviewed, which **does not imply one cannot exist**.
- Original archive TLS/DNS custody, actual byte identity,
  signed release timestamp or a complete authoritative errata/
  edition history. A directory timestamp cannot establish this.
- Costs, real enforcement of byte/timeout/stream abort limits,
  legal clearance for a crawler, statistical comparability with
  BLS QCEW, or 2026 market growth.
- Whether a Census documentation-server `www` robots
  instruction is relevant to `www2`: **it is not equivalent**.

**Conclusion:** This review confirms the *existence and context*
of the official historical publication; it does NOT authorize a
real publisher download or make historical file bytes admissible
as independent market evidence.

## Back-end machine contract

The source-review findings are tracked in:
- `docs/CBP23_OFFICIAL_DOCUMENT_EVIDENCE_11E.json` — ten
  original public-document URLs, evidence classification and
  observation limitations; ten authorization gates remain BLOCKED.
- `shared/cbp23PublishedSourceReview.js` — deterministic,
  source-only validation that the written record is non-promotable,
  its URLs/host provenance are in scope, its permissions remain
  false and its proposed limits still match preexisting 10J.
- `tests/cbp23-published-document-review.test.mjs` — adversarial
  tests reject altered Census origins, malicious URLs, declared
  approved rights, fake original checksum, modified limits,
  claimed active collector/spend and forged review summaries.

The checks validate **record structure and denial invariants only**.
They do not independently authenticate the web pages or re-fetch
them. The SHA-256 of the local record is not a publisher signature.
No new Worker imports the module and no source registry permissions
can be changed by this packet.

## Request ceiling if separately authorized later — not implemented now

| Property | Proposed future limit | Current authorization |
| --- | --- | --- |
| Target | One exact HTTPS `www2.census.gov` `cbp23st.zip` | Zero ZIP requests |
| GET count | 1 maximum; zero retries or redirects | 0 allowed |
| ZIP bytes | 25,165,824 bytes (24 MiB) | No live fetch |
| Deadline | 30 seconds real wall-clock, streaming abort | Not implemented or verified |
| Concurrency | 1; no scheduled polling | Disabled |
| Credentials | None; no cookies, authorization or proxy secrets | Disabled |
| Cloudflare | ~$5 monthly spending **target only** | No hard billing cap; no new spend authorized |
| D1, models, publication | No production writes, no LLM or source promotion | All disabled |

## Next genuinely useful action

The key block is **original-source access policy and provenance**,
not additional simulated ZIP logic. Before any real ZIP request:
independently establish exact-host robots/automation and reuse
conditions; review 2023 correction/release history; define how to
capture and authenticate the actual original archive; and review
execution-cost controls. Then obtain a **separate user authorization**
limited to the exact endpoint and a single bounded request.

If those publisher rights cannot be independently cleared,
prefer an alternative official open-data channel with explicit
documented machine-access terms, or a human-provided official
file with appropriately qualified provenance, rather than
implying the collector is authorized.

**BUILD_11E is a documentary-source evidence milestone, not
production-release approval.** Part 1 100% within frozen scope,
Part 2 ~65% (engineering estimate), Part 3 0%, overall
Phase 2 ~55%. Those numbers are unchanged until real source
quality and live acquisition readiness materially improve.
