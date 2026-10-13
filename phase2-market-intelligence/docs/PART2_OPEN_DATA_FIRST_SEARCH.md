# CHUCK Phase 2 — Open-Data-First Source Search (2026-10-13)

**Direction approved by the operator:** Do not contact publishers or companies to
request individual permission. Prefer openly documented, reusable data sources
with compatible published use conditions. If rights cannot be determined from
published terms, omit that source and choose another. Do not treat public web
pages, unlicensed content or scraped search results as unrestricted open data.

## Purpose and scope

The data engine must be market-neutral: runtime market, region, question and
signal lenses (demand, capacity, supply, cost, policy, technology, risk and
confidence context) control discovery. Source-specific adapters are curated,
and every inference must be traceable to original records. Market research
considers competing hypotheses instead of treating isolated headlines as facts.

The source-selection workflow is:

1. Prefer a published official data API or explicitly licensed bulk dataset.
2. Check terms for machine access, commercial/research reuse, attribution,
   AI-assisted transformation (if applicable), service limits and revisions.
3. Drop sources requiring individual negotiation or with unclear restrictions.
   An optional free self-service API key may be separately evaluated later.
4. Preserve dataset identifiers, indicator definitions, geographic/temporal
   coverage, release/revision timestamps, original document URL and raw hash.
5. Compare substantively independent organizations and opposing indicators.
   The G.17 CSV/TXT values matched locally but share one original publisher
   and DO NOT constitute independent corroboration.
6. Publish analysis only after later engineering and human release checks.

Do not scrape Google, Bing, DuckDuckGo or their SERP HTML as a way around
published API conditions. Search operators may help a human find candidate
documentation, but do not create a licence or an approved crawler endpoint.

## Initial no-signup public API candidates (planning only)

- NHTSA vPIC Vehicle API:
  https://vpic.nhtsa.dot.gov/api/Home/Index
  FAQ explicitly says no registration and free public access:
  https://vpic.nhtsa.dot.gov/api/Home/Index/FAQ
  Context: vehicle and manufacturer specifications, NOT sales volumes.
  Automated traffic control still applies; terms and usage must be reviewed.

- NHTSA recall and complaint APIs:
  https://www.nhtsa.gov/nhtsa-datasets-and-apis
  Public data query examples and a separate historical download directory.
  Context: safety/risk, NOT market demand. Check reuse/traffic rules for the
  chosen endpoint, as the NHTSA vPIC FAQ is NOT necessarily a licence for
  every NHTSA service.

- World Bank Indicators API:
  https://datahelpdesk.worldbank.org/knowledgebase/articles/889392
  V2 API needs no key. Standard World Bank-produced open datasets are
  typically CC BY 4.0 with possible indicator/dataset exceptions:
  https://data.worldbank.org/summary-terms-of-use
  Context: macro demand, costs and industrial conditions; not a substitute
  for market-specific U.S. automotive sales/production figures.

- U.S. BLS Public Data API v1:
  https://www.bls.gov/developers/home.htm
  No registration (unregistered limit 25 requests/day; v2 registration
  provides more). See
  https://www.bls.gov/developers/api_faqs.htm
  Context: jobs, industry wages and labor context. Exact series and data
  license/presentation obligations need independent published-terms review.

**Deferred without inquiry:**
- U.S. Census economic-indicators API is a strong demand candidate, but
  currently published example URLs require a free API key:
  https://api.census.gov/data/timeseries/eits/mrts/examples.html
  Its terms explicitly permit apps to search, display, analyze and retrieve
  Census API data, with an attribution/non-endorsement notice:
  https://www.census.gov/data/developers/about/terms-of-service.html
  The user may later choose free self-service key registration if needed.
- Data.gov's *current* catalog v4 API uses a free key for automated usage:
  https://resources.data.gov/catalog-api/
  Data.gov is a *metadata index*, not a licence for every linked dataset.
- World Bank/NHTSA/BLS are candidate data sources; FRED terms are distinct,
  and the Federal Reserve G.17 auto_sa.txt is NOT an approved crawler URL.

## Offline CLI

From the existing CHUCK development branch and phase2-market-intelligence
directory:

    npm.cmd run research:open-data -- --market "Automotive" --region "USA" --question "Where are emerging automotive market opportunities?" --signals demand,capacity,technology,risk

This only prints a market-specific set of candidate official data APIs, each
source's documentation, published reuse reference and limitations, plus
unsupported research lenses and counter-evidence instructions. It makes
ZERO network requests, Cloudflare writes or AI calls. No source is approved,
no collector is enabled and no actual market conclusion is produced.

Code:
- config/open-data-sources.v1.json — curated published documentation.
- shared/openDataFirstDiscovery.js — bounded, fail-closed offline matching,
  deduplication, safe exact documentation-host validation and source-status
  checks.
- scripts/preview-open-data-sources.mjs — read-only source preview.
- tests/open-data-first-discovery.test.mjs — filters, negative cases, no-API
  key requirement, no-contact rule, zero outbound calls.

The legacy publisher-first G.17 source worksheet is retained for history and
manual offline imports. The UNSENT publisher inquiry draft is archived as a
superseded approach, not a pending action to execute.

## Cost and release boundaries

Projected plan: reuse free/no-signup public APIs, batch queries by market,
cache source snapshots and reuse local statistics rather than re-fetching.
Actual budgets depend on provider response sizes, cadence and Cloudflare
usage. About $5/month is a spending target, NOT an enforced billing cap.

This change has NO publisher automation, production D1/Worker mutation,
paid AI inference or source approval. Existing Part 2/Part 3 percentage
estimates stay unchanged until a separately reviewed controlled release.
