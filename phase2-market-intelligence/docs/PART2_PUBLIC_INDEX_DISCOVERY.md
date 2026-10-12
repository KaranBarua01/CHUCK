# Build 07D.1 — Dynamic Live Public-Index Discovery (opt-in)

**Scope:** A bounded, LOCAL-ONLY one-shot query of the public
GDELT DOC 2.0 ARTICLE INDEX API. This is not Google scraping,
automatic publisher crawling, company lead generation, or AI.
The operator must explicitly consent before each remote query.

Provider documentation:
https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/

This uses the legacy publicly documented DOC API, not the
separately offered GDELT Cloud account/API subscription.

## Step 1 — inspect a dynamic plan, no network

    npm run research:discover -- \
      --market "Automotive" --region "USA" \
      --question "Where might automotive markets be growing?" \
      --signals demand,technology,risk \
      --max-sources 5 --lookback-days 30

Without the confirmation flag, it outputs the exact public-index
URL and makes ZERO remote requests.

## Step 2 — explicitly authorize ONE real metadata query

Only run this after reviewing your research query and accepting
the external provider's terms and normal API availability risks:

    npm run research:discover -- \
      --market "Automotive" --region "USA" \
      --question "Where might automotive markets be growing?" \
      --signals demand,technology,risk \
      --max-sources 5 --lookback-days 30 \
      --memory-file chuck-term-memory.json \
      --save-cards-file automotive.gdelt-discovery.json \
      --confirm-live-search I_APPROVE_ONE_GDELT_PUBLIC_SEARCH

This uses a public third-party API; ONE request per invocation,
no redirects, retries or article-page fetches, bounded 8-second
timeout, 96 KiB streamed-response cap, at most 8 accepted links
and 10 unique publisher domains. The local budget ledger
chuck-gdelt-budget.json (Git-ignored) permits at most TWO
one-shot requests per UTC day; the quota is reserved BEFORE
network traffic and remains consumed if the API errors.
Do not delete or reset the budget file to bypass the limit.

The research market/region, timeframe and signal set are dynamic,
not hardcoded industries. A research "signal" on index results
is only the requested SEARCH LENS, not a classification of any
article's actual content. Relevance and geography are unverified.

Source links can be returned from arbitrary news publisher domains,
but only the GDELT INDEX endpoint is ever contacted.
No news article content is downloaded or reproduced.
Publisher approval and reuse terms remain UNKNOWN.

A provider may return zero items, errors or rate limits; no
live success is claimed until the actual terminal output proves
it. Real source indexing is not a guarantee that claims are
accurate or that the publisher permits automated collection.

Every returned card is tagged origin=search_discovered,
source_discovery_*, polarity=context_only, publishedAt=null,
note=null. GDELT's seendate is an INDEX date and deliberately
is NOT passed off as publisher publication time. The Markdown
brief marks all items unverified and NOT READY. The optional
JSON output is source-link metadata only and is NOT an approval
or a verified evidence record.

If --memory-file is present, candidate terminology found in these
unverified indexed titles is locally remembered as PENDING with
publisher URLs. Only explicitly reviewed terms can expand future
SEARCH SUGGESTIONS. Source notes do not train an LLM.
Add --focus-reviewed-term yes to limit a provider query using one
operator-reviewed term from that market and region. Omitting it
uses the market/region only and maximizes discovery breadth.

## Safety, cost and rollout boundary

- No paid LLM API, Cloudflare Worker calls, production D1 writes,
  migrations, Queues, Cron, source approvals or deployment.
- Publisher article URLs are DATA only; never HTTP GET targets.
- The local request budget is a convenience safety control,
  NOT an account billing ceiling or robust distributed rate limiter.
- No real publisher crawling until a separate documented source,
  terms/robots and secure network review is explicitly approved.
- Never schedule repeated calls; the first use is manual.
- AI market interpretation remains a future separate stage.

Developer tests use MOCKED JSON and never query GDELT on CI.


## Failure diagnosis — no live retry required

If the first provider request stops, DON'T run it again immediately
and DON'T delete or edit the request-budget ledger.

After pulling the newest development branch, run:

    npm run research:status

This reads only chuck-gdelt-budget.json. It reports the most recent
UTC day, how many local requests were reserved and how many remain.
It sends zero HTTP requests and changes zero files. A reserved
request is NOT proof that the remote provider received it.

The earlier v07D.1 command incorrectly hid DOMException timeouts
and certain local filesystem failures under one generic message.
The fixed CLI reports a failure STAGE and CATEGORY (for example,
REQUEST_TIMEOUT, PROVIDER_RATE_LIMIT, DNS_RESOLUTION,
OUTPUT_FILE_EXISTS). No raw provider payloads, credentials or
stack traces are printed.

In addition, a pre-existing --save-cards-file destination is now
rejected BEFORE a provider quota is consumed, and the one-shot
request timeout is bounded at 15 seconds rather than 8 seconds.
This does not prove which error caused a past attempt, since the
original handler discarded its details.

Only if you decide to issue ANOTHER real provider request, use
the exact opt-in command from Step 2 and do not bypass the
two-per-UTC-day local budget. Local tests and source-only CI
never issue an actual GDELT query.


## Build 07D.2 — Bing News RSS as a separate opt-in alternative

Both initial GDELT search attempts returned no article results; the
second was a confirmed NETWORK_TIMEOUT during provider_request.
Do NOT reset the GDELT quota ledger or automatically retry it.

Bing News search offers a public RSS format. It is an unversioned
feed, not a supported/documented News Search REST API. The endpoint
may change, throttle, refuse access or impose additional terms.
Operators must review provider conditions before each opted-in use.

First, PREVIEW a query for any market and region. This does not
contact Bing, write files, or reserve any requests:

    npm run research:discover-bing -- \
      --market "Automotive" --region "USA" \
      --question "Where are automotive growth opportunities?" \
      --signals demand,technology,risk --lookback-days 30

If and only if you choose to make one real RSS request, append
the separate consent flag and optional filename:

    npm run research:discover-bing -- \
      --market "Automotive" --region "USA" \
      --question "Where are automotive growth opportunities?" \
      --signals demand,technology,risk --lookback-days 30 \
      --memory-file chuck-term-memory.json \
      --save-cards-file automotive.bing-discovery.json \
      --confirm-live-search I_APPROVE_ONE_BING_NEWS_RSS_SEARCH

Safety bounds: one request per consented run, separate Bing
local quota of TWO requests per UTC day, fixed Bing news RSS
endpoint, 15-second max timeout, no redirect, no retry,
64 KiB max response, RSS structure validation, max eight
accepted unique source links. Local quota is reserved before
the request; a timeout still counts locally. Never modify
or delete a budget ledger to bypass its limit.

Read-only Bing quota status, without calling any provider:

    npm run research:bing-status

The RSS item links are only treated as unverified metadata;
Bing news click wrappers are decoded to HTTPS article URLs but
no article pages are fetched. Any feed time used for excluding
old items is NOT considered a verified publisher publication
date. The brief remains NOT READY for a market verdict, does
not assert that headlines prove geographic relevance, and
requires separate evidence and publisher terms reviews.

Optionally, use --focus-reviewed-term yes together with a
market-scoped memory file. This includes one reviewed term in
the Bing query, without automatically promoting new terms.

The separate local Bing ledger is chuck-bing-news-budget.json.
This neither spends nor resets the original GDELT ledger.
Cloudflare Workers, production D1 and paid LLM calls are
not accessed. Tests use mocked HTTP responses and synthetic
XML fixtures only; live Bing connectivity is NOT yet verified.


## Build 07D.2A — Rejection diagnostics after first real Bing response

Operator's **first live Bing request succeeded** on 2026-10-12 UTC:
the public RSS index supplied nine items. Chuck accepted zero
because every item failed existing metadata validation. The
old command reported only the TOTAL number rejected and
discarded the original RSS response after parsing, so the
precise cause of those nine rejections cannot be reconstructed
from the terminal output alone.

A documented Bing News RSS format uses an HTTP Bing tracking
wrapper around a separate HTTPS publisher destination
(FreshRSS discussion https://github.com/FreshRSS/FreshRSS/discussions/7788).
The old parser rejected that HTTP tracking wrapper before
extracting the destination. The updated parser now accepts
HTTP **ONLY for the exact Bing apiclick.aspx wrapper**, with
a single validated HTTPS publisher target. It never fetches
or follows the Bing wrapper, never downloads publisher URLs,
never upgrades HTTP publisher destinations to HTTPS and
never approves publishers.

The next opted-in run will show fixed-name COUNT totals for
each rejected condition: outside_time_window, invalid_title,
unsafe_link, non_https_publisher, unsupported_bing_wrapper,
missing_wrapper_target, duplicate_link, source_domain_limit
and card_limit. No raw link, article body or credential is
included in diagnostics. This is a metadata parser fix, not
evidence verification.

IMPORTANT: The first run with --save-cards-file
automotive.bing-discovery.json probably created a local file
containing an EMPTY JSON array ([]). The CLI deliberately
refuses to overwrite existing files. If a further operator-
authorized request is chosen AFTER reviewing CI and provider
terms, use a DIFFERENT file such as
automotive-round2.bing-discovery.json. Do not clear, reset or
bypass the previous GDELT or Bing ledgers. Read-only status:

    npm run research:bing-status

No second Bing request is authorized, scheduled or executed
by this commit. GitHub tests use only in-memory synthetic
RSS fixtures, never the public news service.


## Build 07D.2B — All nine live items failed the date window

On the SECOND operator-authorized Bing RSS request, nine of nine
live RSS items were specifically rejected for outside_time_window
under a 30-day search window. No article link was accepted.
The HTTP Bing wrapper fix was not enough to resolve the
date-rejection problem. Two of two local Bing requests were
reserved on 2026-10-12 UTC. Do not reset the ledger or immediately
attempt further Bing/GDELT queries.

Without preserving the original RSS payload, it is NOT possible
to tell whether those nine feed timestamps were too old,
unexpectedly future-dated or incorrectly supplied by Bing.
The strict date filter remains in place. Chuck does not
relabel stale news as current research evidence.

The normalizer now counts, separately, provider feed timestamps
that are (1) before lookback, (2) after as-of UTC (with a 5-minute
tolerance), (3) within the requested window, or (4) missing/
unparsable, plus the earliest and latest parsed timestamps.
These are provider-feed observations, NOT independently
verified publisher article dates.

A future EXPLICITLY approved Bing RSS call can optionally save
its bounded raw RSS payload (at most 64 KiB) locally:

    --save-feed-file automotive-new.bing-feed.xml

This setting does not authorize an extra call; it only saves
the one already authorized result to a new local file for
offline diagnosis. Files are ignored by Git, never sent to
Cloudflare, and never downloaded from publishers. Feed
metadata may carry third-party rights obligations; keep any
local snapshot private, purpose-limited and short-lived.

A saved local snapshot can later be reprocessed with ZERO
network requests, zero source/publisher downloads, no term
memory mutations, and no budget reservations:

    npm run research:replay-bing -- \
      --feed-file automotive-new.bing-feed.xml \
      --market "Automotive" --region "USA" \
      --question "Where are automotive growth opportunities?" \
      --as-of "2026-10-12T18:55:33Z" \
      --signals demand,technology,risk --lookback-days 30

Use the ACTUAL as-of UTC timestamp from the same original
capture; the example date above reproduces the prior
unsaved request ONLY as a clock example. No .bing-feed.xml
snapshot exists for those prior two Bing runs, so they
cannot be replayed after the fact. The previous output
automotive-round2.bing-discovery.json is an empty-card array,
not a raw RSS response.

The next appropriate action is to inspect the new local
date diagnostics on a future, separately authorized feed
capture, not blindly increase the lookback or reinterpret
historical headlines as fresh growth opportunities.
