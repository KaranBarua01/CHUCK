# Part 2 — Build 03: Offline RSS Reader

**Version:** v0.2.0-dev.4 on \`phase2/market-intelligence-collection\`.
**Execution: PASSED.** Fixture-only Node tests, no live network or D1 changes.
GitHub Actions [run 37967387694](https://github.com/KaranBarua01/CHUCK/actions/runs/37967387694):
**102/102 tests passed**, zero failed/skipped; API, Collector and Analyst
Wrangler dry-runs all passed. Tested source commit:
`1899c8c667d01a99dda977fef045dafb28fae8ab`.

## Plain-language explanation

A news feed is like a small list of article announcements published by
a website. Chuck needs to read those announcements reliably before
it can save useful evidence.

| Question | Simple answer |
| --- | --- |
| What should happen? | Chuck reads an allowed news feed and lists each item's headline, source, original link and publication date. |
| How does it work right now? | The source-only reader accepts a fictional feed **already supplied in memory**, normalizes metadata and returns an unverified list. |
| What was the problem? | We had source approvals and a collection preview, but no working extractor to understand even a basic RSS response. |
| What did we build? | A bounded UTF-8 RSS fixture reader with URL checks, size limits, duplicate filtering and attribution. |
| What's still missing? | Production XML parser, real source rights, DNS/IP/redirect protection, source request quotas and an authenticated live collector. |

### Example from fictional feed

The fixture at \`tests/fixtures/market-sample.rss.xml\` contains four
article announcements:

1. Factory orders & capacity update — retained with its publication date.
2. Manufacturing investment outlook — retained with an **unknown** date,
   because the feed supplies none.
3. A second announcement with the same article link — counted as a duplicate,
   not another independent report.
4. An announcement linking to an unapproved different hostname — rejected.

Result: **two unverified metadata records**, one duplicate and one rejected
link. The sample publisher is fictional and has not been approved.

## What the reader does

\`shared/rssFixtureReader.js\` exports \`normalizeOfflineRssFixture()\`
and the fixed \`RSS_FIXTURE_LIMITS\`.

- Requires a named, fictional/test source and an exact HTTPS hostname.
- Accepts only a pre-supplied array of Uint8Array chunks, not a Request or
  Response object. **No code path invokes \`fetch()\`.**
- Checks a synthetic HTTP status and headers. Allows UTF-8 RSS/XML types;
  refuses redirects, compression, declared oversized bodies and MIME
  mismatches.
- Stops after **64 KiB**, **64 chunks**, or **20 entries**.
- Decodes UTF-8 strictly; rejects XML DTD/entity declarations, processing
  instructions and malformed feed/item structure.
- Extracts an RSS 2.0 subset (\`item > title/link/pubDate\`), not a general
  XML parser. Atom, RDF RSS, HTML newsletters, JavaScript-rendered pages,
  PDFs and enclosures are intentionally unsupported.
- Keeps URLs only from the exact expected source hostname. Rejects
  credentials, IP literals, dangerous encoded paths, fragments and
  secret-like query parameters.
- Hashes canonical article URLs with SHA-256 for later deduplication in
  D1. No D1 write happens in this release.
- Keeps a missing publication date as \`null\`; never fabricates dates.
- Returns an audit-friendly count of valid, duplicate and rejected entries.
  All returned records have \`status='unverified'\`,
  \`manualReviewRequired=true\`, \`publicationEligible=false\`.

**Note:** A publisher's RSS feed may legitimately link to a different
hostname. This first design conservatively rejects those items and counts
them; a later manual policy review would be needed before supporting
publisher-owned alternate hostnames.

## What the reader does NOT establish

- The test-only parser is **not** a production-grade XML/XML namespace
  parser. It intentionally supports a narrow subset and must be replaced or
  independently security-reviewed for real publisher input.
- A syntactically safe URL is not proof its DNS answer points to a public
  address. The future network boundary must prevent SSRF, DNS rebinding,
  private-network and metadata endpoint access. Redirects start forbidden.
- Duplicates by canonical URL are not equivalent to independent publisher
  corroboration. Part 3 will assess contradictory evidence separately.
- Headlines may be misleading. Neither RSS nor these records prove facts.
- A processed **fixture** does not imply an authorized live source, free
  Cloudflare capacity, or a binding $5 account-wide spending limit.
- The actual Cloudflare collector still returns 404, while the API and AI
  activation flags remain false. No Cron, Queue, browser secret or Worker
  deployment is included.

## Acceptance checklist

Source-only GitHub CI must pass:
- Valid sample, duplicates, missing dates, canonical URL digest.
- Malformed data, bad content types, oversized chunks and declared sizes.
- Unsafe URLs, XML instructions and encoded malicious input.
- No network requests, D1 writes, AI, or activation changes.
- All three Wrangler **dry-runs** without deploying.

## Next build — a separate gate

Build 04 will create the *network-safety design and disabled adapter* with
per-source rate limits, response streaming bounds, timeouts and explicit
redirect/DNS policy tests. It still must not fetch a real website without
operator sign-off, actual source-permission review, a cost-stop mechanism and
a small controlled acceptance window.

This work does not require the temporary Chuck Control Room or LYNX.

## Build verification boundary

The tested implementation is a source-only parsing utility. GitHub Actions
did not deploy a Cloudflare Worker or apply the proposed D1 source-review
migration. No RSS publisher was contacted, and the Collector remains
inactive. The original frozen Part 1 branch and the Phase 1 `main` branch
were untouched.
