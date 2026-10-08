# CHMI-P1-005/006/007 — Source, Search and Taxonomy Governance

All source records are pending by default, never automatically approved or fetched.
A demo domain in a test is not a permission or a licensed source. The live source
registry begins empty. Operator review is required **per concrete endpoint**.

## Required checklist before collector queueing

1. Named publisher and legitimate public hostname (not arbitrary URL submission).
2. Publisher terms reviewed for that endpoint, including reuse restrictions.
3. robots.txt instructions reviewed and recorded for the requested path.
4. Content reuse/excerpt and attribution permission reviewed separately.
5. Approved methods explicitly selected: RSS, public API, or permitted public HTML.
6. Maximum pages/day and spacing established; absolute stop and budget thresholds.
7. TLS HTTPS; reject private/loopback/metadata networks, redirect violations and DNS-rebinding risks.
8. Source approval event recorded with actor, timestamp and reason.
9. Content retained only as publisher URL, dates, metadata, excerpt as allowed, and attributed facts.

Never evade login requirements, paywalls, CAPTCHA, IP restrictions or access blocks.
Search-engine operator queries are **human/planning previews**, not permission
to scrape a search results page, and syntax differs across search engines.
No source is now eligible to be fetched. `sourceRegistry.js` is a *pure validation*
layer. Before Part 2, approved review metadata needs an explicit D1 migration and
collector must recheck URL/redirect policies at each hop.

## Classification

Industries: general manufacturing, precision manufacturing, industrial automation,
aerospace/defense public data, automotive supply chains, electronics/semiconductors,
and energy equipment. Signals: demand, capacity, supply, cost, policy, technology,
risk, and confidence context. Polarity (supports, contradicts, mixed, context)
is independent from the signal name. Unknown signals are unclassified for review.

## Search output constraints

`compileSearchPreview` produces a maximum of 12 deterministic queries, with a
counter-evidence query, but every query has `executable: false` and no source IDs.
There is no source adapter, queue producer, crawler or inference path in Part 1.
