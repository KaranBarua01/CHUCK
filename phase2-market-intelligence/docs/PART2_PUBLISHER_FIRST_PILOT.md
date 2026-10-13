# Build 10A — Publisher-first US Automotive source pilot (review only)

**Scope:** A concrete, *disabled* candidate catalog for manual inspection of
primary US automotive-market datasets. No publisher crawling, automated
rights approval, D1 write, Workers deployment, LLM call, source promotion,
scheduled query, new Cloudflare charge or Bing quota reservation.

## Motivation

The two explicitly approved Bing RSS requests on 2026-10-13 produced
9 and 2 index results. The former retained one stock-directory candidate;
the technology-focused latter retained none. RSS feed-date exclusion
worked as expected, but neither query produced verified evidence.

To avoid spending scarce search requests without a clear source strategy,
Build 10A switches to a publisher-first pilot, *not* another Bing parser.

## Primary-source landing pages and intended research lenses

| Pilot signal | Organization and official page | Possible research use | What remains unverified |
| --- | --- | --- | --- |
| demand | [US Census Monthly Retail Trade](https://www.census.gov/retail/marts/www/timeseries.html) | Motor vehicle and parts dealers retail sales | Exact data table, release date, adjustment rules, rights/robots, collection endpoint |
| capacity | [Federal Reserve G.17 Table 3](https://www.federalreserve.gov/releases/g17/current/table3.htm) | Motor vehicle assemblies and production context | Revisions, refresh cadence, reuse rules and exact machine format |
| risk | [NHTSA Datasets and APIs](https://www.nhtsa.gov/nhtsa-datasets-and-apis) | Vehicle recalls and safety-risk investigation | Specific bounded dataset/API, scope, refresh date, terms |
| technology | [Joint Office EV Charging Data](https://driveelectric.gov/data-analytics) | Federal EV charging-data research leads | Underlying data origin, measuring unit, current snapshot, rights and API |

These pages were checked as PUBLIC ONLINE REFERENCES for existence on
October 13, 2026. That DOES NOT verify whether automated collection,
reuse, crawling, commercial redistribution or a particular URL is permitted.
Their content is not treated as evidence by this build. Dataset values are
not ingested, interpreted, stored or used to assert a market direction.

The URLs are **landing/documentation pages**, not approved data endpoints.
All four candidate records are explicitly disabled, with review_status
pending and max_pages_per_day=0. The pilot includes a capacity signal
even though the initial market query focused on demand, technology, risk.
It is included only when the operator explicitly requests capacity.

## Offline operator command

    git pull --ff-only origin phase2/market-intelligence-collection

    npm run research:publisher-first -- \
      --market "Automotive" \
      --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,capacity,technology,risk \
      --save-packet-file automotive-usa.publisher-review.json

This reads ONLY a bounded local catalog from
config/automotive-usa.publisher-candidates.json. It prints a manual
review packet for the selected signals. The optional JSON file is
created with a no-overwrite restriction and Git-ignored. To avoid
writing a file, omit --save-packet-file.

For another market, an operator must provide a NEW, explicitly scoped,
validated local catalog with a safe name ending .publisher-candidates.json
via --catalog-file. The Automotive/USA catalog must never be silently
reused to claim relevance to unrelated markets.

## Required human review BEFORE activating even one source

1. Identify a specific original dataset or documented release endpoint.
2. Confirm the original publisher and its authority for the data.
3. Read current terms, robots instructions, copyrights and reuse conditions.
4. Record a positive legal basis for the intended collection and use.
5. Validate publication timestamps, methods, units, geography and revisions.
6. Confirm a safe exact HTTPS endpoint, bounded response, no redirect,
   and realistic request frequency. Do not infer permission from public HTTP.
7. Check at least one genuinely independent source and contrary evidence.
8. Use Chuck's existing trusted source approval and release gates separately.
   This pilot itself cannot approve or enable a source.

The packet is *not* a publisher rights decision. Existing
sourceRegistry.validateSourceCandidate and
sourceApproval.prepareSourceReviewDraft check structural source safety,
then deliberately return pending/disabled records, not scheduled requests.
The original D1 database, production Workers and all network transports
remain untouched.

## Outcome and acceptance criteria

Passing this build proves the operator can obtain a concrete, source-scoped
manual review list and keep it safely non-executable. It does not increase
Part 2's 65% completion estimate, because original data rights, live
source access and real dated evidence still need to be established.

The next meaningful progress checkpoint is to manually verify **one**
specific official source's permitted exact data endpoint, publication-date
behavior and rights, then implement a separately authorized, safely bounded
collection pilot. That next work requires explicit operator consent and
must remain within the project's Cloudflare spending goal.
