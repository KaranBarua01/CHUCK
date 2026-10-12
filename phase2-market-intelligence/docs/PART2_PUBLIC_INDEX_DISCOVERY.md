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
