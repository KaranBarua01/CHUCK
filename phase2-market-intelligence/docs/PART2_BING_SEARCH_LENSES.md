# Build 09A - Bing News RSS Search Lens Planning

Status: **local-only preview + optional ONE operator-approved Bing RSS query**.
No automatic search runs, publisher fetching, Worker deployment, remote D1
writes, AI calls, schedules, quota increases or provider credential setup.

## Why this build exists

On 2026-10-13 UTC, the broad Automotive/USA Bing News RSS search yielded
nine feed items: eight rejected for feed dates older than the 30-day
lookback, and one remaining candidate URL. The surviving URL was a
ChartMill stock-industry listing, not independently verified news.
The strict RSS timestamp filter worked, but broad query relevance did not.

This build adds deterministic per-angle query previews, selected by
the OPERATOR rather than silently executing a multi-search campaign.

## Step 1 - Plan ALL lenses offline (no requests)

    npm run research:plan-bing-lenses -- \
      --market "Automotive" \
      --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,technology,risk \
      --lookback-days 30

For these signals the plan contains four distinct candidate queries:
demand, technology, risk and counter_evidence. Other allowed research
signal types (capacity, supply, cost, policy and confidence_context)
get their own plans when explicitly requested. The query text is
based on static, fixed phrases with a narrow market/region context.

For the operator-selected USA region, the plan includes alternate
geographic names such as "United States" and "U.S.", not just "USA".
The alternate terms are only query hints; they NEVER independently
establish the region of any returned source.

Every planned query is shown with its encoded Bing News RSS URL. The
preview makes **zero** HTTP requests, quota reservations, D1 writes,
cloud deployments or model calls.

## Step 2 - Preview ONE selected lens, still offline

    npm run research:discover-bing -- \
      --market "Automotive" \
      --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,technology,risk \
      --lookback-days 30 \
      --search-lens technology

This is the existing plan-only discovery command, now with the
new optional flag --search-lens. It prints exactly one query and
one URL; without an explicit confirmation token, it performs
no network request and makes no quota reservation.

If --search-lens is omitted, the existing broad query format is
unchanged, for compatibility with all previously saved feeds.
The flag can specify only a signal present in --signals or
the special counter_evidence lens. It may not be combined with
--focus-reviewed-term yes.

## Future optional live request (do NOT execute without operator consent)

After selecting the lens, checking read-only quota and ensuring new
output filenames, a separate consented request may add all of:

    --search-lens technology
    --save-feed-file new-filename.bing-feed.xml
    --save-cards-file new-filename.bing-discovery.json
    --confirm-live-search I_APPROVE_ONE_BING_NEWS_RSS_SEARCH

One process still reserves at most ONE provider request before a network
call, honors the same two-per-UTC-day local Bing quota, issues exactly one
GET, follows zero redirects, makes zero retries, caps the response at
64 KiB and 15 seconds, and NEVER fetches any publisher article page.
Do not run multiple lenses merely because they are shown in a preview.
Do not delete or reset the local request ledger to bypass controls.
This build itself does not authorize spending the remaining quota.

## Offline replay of a feed captured with a selected lens

When a focused live request has been separately authorized, replay it
later with the exact same market, region, signal set, --as-of UTC capture
and --search-lens. Example:

    npm run research:replay-bing -- \
      --feed-file new-filename.bing-feed.xml \
      --market "Automotive" --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,technology,risk \
      --lookback-days 30 \
      --search-lens technology \
      --as-of "2026-10-13T08:44:08Z"

The as-of timestamp above is EXAMPLE ONLY; always use the actual clock
of the corresponding saved feed. Replay is fully offline. The lens
in replay is operator-declared context, not authenticated metadata
stored inside a raw RSS XML snapshot. Prior broad snapshots should
be replayed without --search-lens.

## Provider syntax and factual safety

- Bing News RSS is unversioned. The provider might ignore, narrow,
  reinterpret, or reject Boolean OR, parentheses and quoted phrases.
  No improved relevance or coverage is claimed without new authorized
  real results.
- The 30-day recency filter remains LOCAL. A provider may still return
  historical index entries; they are excluded, not silently accepted.
- RSS pubDate is only index metadata. Publisher article publication
  dates remain UNKNOWN until independently inspected.
- Search lens tags identify which query was used, not what the article
  says. The card polarity remains context_only, title remains
  unverified, note remains null, and source rights remain unknown.
- A counter_evidence query is not contradictory evidence. When risk
  is requested, index cards may carry risk as a QUERY tag, still
  with context_only polarity and no asserted claims.
- Selected and previewed queries never promote source candidates
  to approved publisher registries or market recommendations.

Next acceptance condition: the operator can reproduce a focused
preview offline, then optionally choose ONE carefully bounded
test request to compare actual feed freshness and source relevance
with the historical broad query. No auto-run or recurring research
is included in Build 09A.
