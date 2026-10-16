# BUILD_11F — Source route decision, official API intake, and CLOSE BUILD 11

**Accepted source commit:** `b7f6d7ee72c545528865ef4d1db2665ca1e18822`.
[GitHub full CI 38897820256](https://github.com/KaranBarua01/CHUCK/actions/runs/38897820256)
**PASS: 632/632 tests**, frozen Phase 1,
isolated local D1 and all three Worker dry-runs.
**BUILD_11 SERIES IS CLOSED AT 11F.**

**Decision date:** 2026-10-16.  
**Branch:** `phase2/market-intelligence-collection`.  
**Scope:** MI backend only. No real dataset queries, publisher archive ZIP request, API key creation/storage, D1 production write, AI/model call, LYNX/CQI integration, deployment, or new Cloudflare expense.

## Decision

**Close BUILD_11 at 11F — do NOT continue to 11Z.**

**Preferred first real-source path for a separately approved, small pilot:
the official `2023 Census County Business Patterns Data API`**, not
the still-unresolved direct ZIP host. This delivers the **same
historical dataset/program**, not byte-identical media. It does not
make 2023 into current market data. The first market conclusion
requires actual independently verified publisher response custody,
clear statistical definitions, and corroborating signals.

The exact official dataset documentation is:

- [2023 CBP dataset/API](https://api.census.gov/data/2023/cbp.html)
- [2023 CBP variable definitions](https://api.census.gov/data/2023/cbp/variables.html)
- [State/geography API examples](https://api.census.gov/data/2023/cbp/examples.html)
- [Census CBP API developer page](https://www.census.gov/data/developers/data-sets/cbp-zbp/cbp-api.html)
- [Census Data API terms](https://www.census.gov/data/developers/about/terms-of-service.html)
- [May 2026 API key guidance](https://www.census.gov/data/developers/guidance/api-user-guide.API_Key.html)

Official Census documentation confirms that 2023 CBP is available
through `https://api.census.gov/data/2023/cbp` with state and
industry fields such as `NAICS2017`, `LFO`, `EMPSZES`, `ESTAB`,
`EMP`, `PAYANN`, `NAME` and state geography. The published
example filters legal-form and employment-size class with
`LFO=001` and `EMPSZES=001`, and also supplies an API key.

**Key required:** The CBP API developer and example pages currently
say all API **data queries require a key**. Census documents **free
registration** for keys. Do not assume older generic unauthenticated
query examples or 500/day historical guidance override the
current CBP-specific requirement. No key was generated, requested,
received, stored or used in this build. A future key belongs in
server-side secret storage, not a client URL, Git repository,
application log or evidence JSON. A key being free does NOT
guarantee Cloudflare activity has no cost.

**Terms constraints:** Census Data API terms allow retrieval,
display and analysis for permitted purposes, but require a
visible attribution/non-endorsement notice, prohibit identifying
survey respondents by joining other data, and prohibit falsely
representing derived/modified data as Census's original work.
Current usage limits and per-key conditions require review
before any live one-query approval. Terms for this API are
**not** a grant for automated ZIP collection on the different
`www2.census.gov` archive host.

## Retain two other source candidates, without enabling either

**Static Census CBP 2023 State ZIP — DEFER:** The 11E
archive listing is credible evidence of public distribution;
it is NOT original publisher byte custody, robots rules,
or blanket permission for unattended ZIP GET. Keep
`https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip`
blocked and the original 10I hash operator-local only.

**BLS Quarterly Census of Employment and Wages — NEXT independent
source candidate:** Official BLS QCEW
[Open Data Access](https://www.bls.gov/cew/additional-resources/open-data/home.htm)
and [CSV slices](https://www.bls.gov/cew/additional-resources/open-data/csv-data-slices.htm)
document machine-readable area, industry and time-slice data.
The documentation includes recent-year and quarterly
files with explicit columns for source year, period,
disclosure markers and geographic/NAICS fields. It is
a strong separate direction for more current indicators,
**not automatically comparable** to Census 2023 CBP's
2017 NAICS or scope. No BLS dataset response was downloaded
or independent 2026 quarter value was claimed here.

## Delivered backend code

1. `docs/PART2_SOURCE_ROUTE_DECISION_11F.json`: machine-readable
   selection of the Census API route, ZIP deferment, BLS QCEW
   secondary path and a strict 0-request/0-spend proposal.
2. `shared/cbp23ApiPilotReview.js`: accepts one original, bounded
   **locally supplied** Census 2023 CBP API-shaped JSON Buffer;
   requires one state, one 6-digit 2017 NAICS, legal-form total
   `001`, establishment-size total `001`, and checked header,
   metrics, flags, optional year and geography. Recomputes
   SHA-256 from the original local bytes; this fingerprint is
   **not a publisher signature or trusted capture receipt**.
3. `scripts/review-cbp23-api-local.mjs`: strictly read-only local
   command; refuses path traversal, symlinks, remote URLs,
   key/secret flags, unknown options, huge files and JSON
   fields pretending to provide publisher authentication.
4. `tests/cbp23-api-pilot-local.test.mjs`: positive/negative
   offline fixture tests for API schema, year/state/NAICS,
   suppressed/flagged values, zero vs missing, fake approvals,
   secret injection, source URL misuse and no live execution.
5. New package scripts `research:review-cbp-api` and
   `research:review-cbp-api:test`, with syntax check.

This is a **different data medium** from the source ZIP:
SHA-256 of JSON cannot be compared as if it were the same
raw ZIP file. Any source captured outside a trusted transport
still has the status **OPERATOR FILE UNVERIFIED**, regardless
of schema validity. No source gets admitted, enabled,
scheduled, analyzed as current-year demand, or connected
to LYNX.

### Local operator-file preview

```sh
npm run research:review-cbp-api -- \
  --json-file fictional.operator-cbp-api.json \
  --as-of 2026-10-16T00:00:00Z \
  --naics 336412 --state 39
```

The filename must end with `.operator-cbp-api.json` and
the file must already exist locally (max 128 KiB).
An example 2023 API response contains an array of
header fields then an array of string-valued rows;
the parser checks `NAME`, `NAICS2017`, `ESTAB`,
`EMP`, `PAYANN`, `LFO`, `EMPSZES`, `state` and
optionally `YEAR`, `NAICS2017_LABEL` and the
three metric disclosure flags.
An explicit numeric `0` remains zero; blank,
suppressed or flagged metrics remain unavailable,
never silently converted to zero. The response is
still labeled UNVERIFIED even if the bytes happen
to match authentic-looking data.

```sh
npm run research:review-cbp-api:test
```

## Requirements for the NEXT milestone (BUILD_12A)

**Only if the operator separately approves real source access:**
a single specifically defined 2023 CBP API query with
state, 6-digit industry, `LFO=001`, `EMPSZES=001`,
a server-held Census API key, a **1-request maximum**,
0 redirects/retries, a real 15-second deadline,
128-KiB response body ceiling, response SHA/capture
time and redacted audit record. The goal is to obtain
one original Census API response with authenticated
transport custody and safe schema parsing, not to
activate the entire collector or market analysis.
Before that action, explicitly review current API
terms, respondent-protection rules, scope of API-key
use, quotas, privacy, and Cloudflare rate/cost exposure.
A $5 monthly target is not an enforceable spending cap.
Do not expose API key in the browser, logs, GitHub or
captured research evidence.

If the user does **not** authorize an API call or key,
a human-supplied CSV/JSON with documented receipt may
undergo separate manual nonpromoting review. Another
route is the documented BLS QCEW API-style CSV access,
again with separate source-specific permission and
custody checks. Neither substitutes for trustworthy
publisher provenance or independent market evidence.

**BUILD_11 end criterion:** official API route selected,
ZIP route explicitly deferred, independent BLS candidate
identified, working bounded local response review,
GitHub CI passing, and canonical handoff updated.
No need to extend BUILD_11 to G–Z.
The established engineering estimates should NOT jump
until an original, permissible publisher response has
been safely captured. Part 1 100% scoped, Part 2 ~65%,
Part 3 0%, overall Phase 2 ~55%.
