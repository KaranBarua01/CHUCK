# Chuck Build 09B — Offline Bing Feed Quality Comparison

**Status:** source-only, read-only diagnostic workflow. This does not
establish market intelligence, grant automated publisher rights, verify
publication dates, download articles, issue public Bing requests, or change
Cloudflare/AI settings. Bing's unversioned RSS query behavior is uncertain.

## Confirmed operator observations, October 13, 2026 UTC

Two separately authorized and successful public RSS requests were completed
earlier in the operator's development terminal:

| Observation | Broad Automotive/USA | Automotive/USA technology lens |
| --- | ---: | ---: |
| RSS entries returned | 9 | 2 |
| Feed timestamps within strict 30-day window | 1 | 0 |
| Feed timestamps before window | 8 | 2 |
| URL candidates retained | 1 | 0 |
| Original article documents read by Chuck | 0 | 0 |

The one broad candidate was a ChartMill automotive-retail stock-industry
listing, not established as news. Both feed snapshots were saved on the
operator's computer. The second was replayed offline and reproduced two
out-of-window entries, no retained links and zero network requests.

These are observations for these TWO provider responses, not proof that
focused searches perform worse in general. The remaining daily Bing quota
for October 13 was exhausted at two reservations.

## Comparison command (read-only)

From the phase2-market-intelligence development directory, run:

    npm run research:compare-bing -- \
      --market "Automotive" \
      --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,technology,risk \
      --lookback-days 30 \
      --baseline-feed-file automotive-oct13.bing-feed.xml \
      --baseline-as-of "2026-10-13T08:44:08Z" \
      --focused-feed-file automotive-tech-oct13.bing-feed.xml \
      --focused-as-of "2026-10-13T09:55:43Z" \
      --focused-lens technology

The tool:
1. Checks that each input is a local non-symlink XML file at most 64 KiB.
2. Replays the same safe RSS structure, date and URL checks as live discovery.
3. Applies the pending-source review logic to retained links WITHOUT
   fetching any publisher document.
4. Prints feed counts, date-window counts, retained candidate URLs, and
   a weak shape warning for potential listing pages.
5. Lists limitations and next human verification actions, with no
   automatically established market direction, publisher permission,
   source independence, publisher dates or factual evidence.

The exact capture timestamps are essential for reproducible date filtering.
Query text and selected lens are OPERATOR-DECLARED: the raw XML snapshots
DO NOT cryptographically authenticate which query generated each feed.
SHA-256 hashes refer to the local XML bytes, not verified publisher articles.

The comparison does not write report files, term memory, daily budget
ledgers or any D1 records. It issues zero provider or publisher requests.
The command is intentionally NOT given the live approval token.

## Source strategy to investigate after diagnostics

The two broad/focused Bing samples did not demonstrate a useful source
pipeline. Consider an operator-reviewed, publisher-first approach with
relevant source classes already recognized in the Chuck registry:

- official statistics — determine a specific approved publication, source
  metadata, release schedule and dates
- regulator — check official bulletin feeds and source access policies
- industry body — review dated market surveys, methodology and licenses
- trade publication — identify original, dated reporting rather than
  directory/category pages

These are RESEARCH DIRECTIONS, not registered approved endpoints. No
publisher has been approved for automatic crawling. A new real source
requires the existing rights, terms, robots and security release gates.

A next Bing query experiment should only be considered after an operator
checks a NEW UTC-day quota, previews ONE prospective query, and explicitly
authorizes ONE bounded request. No automated re-search, budget resets,
publisher crawling or relaxing the 30-day filter should be performed.

## Tests and boundaries

GitHub CI uses synthetic RSS fixtures with nine baseline entries, two
focused entries, a listing-shaped candidate and historical provider dates.
Those fixtures exercise exactly the same offline normalization and review
functions as the production-disabled library, but are not the operator's
real files. Only the operator's local command can confirm the comparison
for the two saved October 13 snapshots.

No external provider availability, search accuracy, live source rights,
model quality or production-readiness claim is implied by a passing CI run.
