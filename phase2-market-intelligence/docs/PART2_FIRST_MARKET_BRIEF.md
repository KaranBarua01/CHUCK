# Build 07A — Chuck's First Offline Market Brief

**Scope:** A useful, readable report generator for operator-supplied,
unverified links and short notes. No real automated source fetching,
publisher approval, Cloudflare D1 access, paid LLM call, or deployment.

## Run the demonstration in one command

From phase2-market-intelligence after pulling this development branch:

    npm run brief:demo

For a local Markdown file:

    npm run brief:demo > market-brief-demo.md

The five-note demonstration uses three entirely FICTIONAL example.org
publisher domains. Do not mistake it for current market intelligence.

## Create a brief for a real market — manual, free input

Copy examples/market-brief-template.v1.json to a local file and edit:
- research.market, region, question, signalTypes and lookbackDays;
- asOf: a real UTC timestamp;
- cards: zero to 30 manually gathered links and source notes
  from at most 10 sources.

Each card requires sourceId (prefix source_manual_), publisher,
url (canonical public HTTPS link), title, publishedAt (strict UTC
or null if unknown), capturedAt (strict UTC), signalType from the
request, polarity (supports, contradicts, mixed, context_only), and
note (a 20–700-character operator-authored paraphrase, or null
if context_only). No verified/publication flags are accepted.

To generate the local report:

    node scripts/build-market-brief.mjs your-input.json > market-brief.md

The output includes a source-linked evidence inventory, counts of
operator-tagged conflicting notes, missing-date coverage, research
priorities, and a prompt to audit the sources using ChatGPT manually.

**No claims are automatically verified.** Even ten agreeing notes
never become a verified market direction, recommendation or source
approval. The output explicitly says NOT READY.

## Next practical milestone

Use this reporting format with several actual, operator-selected
primary-source links for one market. Then connect the existing
bounded RSS staging modules after terms, robots and rights review,
without crossing the $5 monthly Cloudflare cost target. The target
is not an account-enforced billing cap.

Phase 1 remains frozen. No production Worker changes or remote D1
operations occur in this increment.


## Integrated demonstration: RSS fixture to first market brief

Run:

    npm run brief:rss-demo

This starts from the EXISTING fictional RSS fixture in
tests/fixtures/market-sample.rss.xml. Chuck applies the already
developed bounded response reader, structural XML guard,
unverified RSS metadata normalization and deterministic D1
document INSERT planning. Without running any SQL or network calls,
the demo transforms the two accepted fixture records into a
human-readable market brief. One duplicate and one off-source
item are already rejected upstream by the offline parser.

The resulting two cards have context_only polarity and NO
factual claim; mere headlines cannot establish market direction.
The demonstration identifies a lack of independent corroboration
rather than inventing an opportunity. This is an actual integration
of existing collection-preparation code into a reporting output;
real publisher access and production parsing still require review.


## Build 07B — Runtime-selected dynamic research, no hardcoded market

The fixed U.S. precision-manufacturing sample is ONLY a fictional
demo. Production-oriented input now comes from runtime arguments.

From the project folder:

    npm run research:dynamic -- \
      --market "Battery recycling" \
      --region "European Union" \
      --question "How are demand and regulatory risks changing?" \
      --signals demand,policy,risk \
      --lookback-days 120 \
      --max-sources 6

Run again with ANY different market or region; no source edits,
deployment or fixed company list is necessary. The command
generates market-and-region-specific search queries (including
counter-evidence and an approximate after:YYYY-MM-DD filter) and
an initially empty, clearly UNVERIFIED market brief. It does
NOT execute those searches, fetch pages or approve sources.

To include previously *manually collected and checked* source notes:

    npm run research:dynamic -- \
      --market "Battery reuse" \
      --region "Europe" \
      --question "Which evidence should we examine about reuse?" \
      --signals demand,risk \
      --cards-file local-cards.json > report.md

The cards file is a JSON array using the same exact card schema
documented above: source_manual_ ID, publisher, url, title,
publishedAt, capturedAt, signalType, polarity, note.
Source URLs are data, not fetch instructions; reports remain
nonpublishable, non-decision-ready and unverified.
The --as-of UTC timestamp is optional (the local clock is used
when omitted); supplying it makes research output reproducible.

**Dynamic means the RESEARCH REQUEST controls the scope**;
not that the tool autonomously ignores publisher rights or generates
verified evidence. The eight reusable signal labels form a common
taxonomy; they are not a hardcoded sector. For future LYNX UI,
market, region, question, period and signals must come from user
inputs, not source-code constants. The next major delivery is
approved-source discovery and bounded collection, with real rights
review and a hard runtime budget check before fetching. No new
Cloudflare resources or paid LLM calls in 07B.
