# Part 2 Build 05 — Offline D1 Document Storage and Deduplication

**Version:** 0.2.0-dev.6
**Status: SOURCE-ONLY PASS.** [GitHub CI run 37969637031](https://github.com/KaranBarua01/CHUCK/actions/runs/37969637031)
passed **126/126 tests**, zero failures or skips, plus three Wrangler
dry-runs for API, Collector and Analyst.
Tested source commit: `209722116563c15f10ffec6b0203d71c2911be7f`.
No Cloudflare deployment or remote D1 writes occurred.
**Deployment:** none. This build never contacts Cloudflare or external publishers.

## What should happen (simple explanation)

When Chuck reads an approved RSS news feed, it should save *one* document
record for each unique article, with the original publisher, link and date.
If it sees the same article on the next run, it should not save a duplicate
or silently rewrite the original record. No market conclusion should be
produced just from a headline.

## How it works right now

Build 03 reads a fictional RSS feed already supplied in memory.
Build 04 simulates destination checks and safe response sizes.
Build 05 adds \`shared/offlineDocumentIngestion.js\`, a **pure function**
which prepares parameterized SQLite/D1 INSERT statements from those
unverified records. It never executes SQL itself.

The local test harness then applies those statements within an **isolated
in-memory SQLite transaction**, using the existing
\`db/migrations/0001_phase2_foundation.sql\` \`chmi_documents\` table.
This tests the D1-compatible schema without touching the actual
\`chph2-mi-db\` remote database.

### Fictional example

- Input: 4 feed entries in \`tests/fixtures/market-sample.rss.xml\`.
- RSS reader: 2 valid articles, 1 duplicate, 1 off-host link rejected.
- Document planner: 2 parameterized INSERTs, **0 actual writes**.
- Local SQLite test: **2 new documents inserted**.
- Same feed imported again: **0 new documents**.
- Existing headline, capture date, original URL and publisher metadata
  stay unchanged (first-seen record wins).
- Database evidence, claims, research jobs and analysis: **0**.

These numbers are local synthetic test expectations, not production data.

## Technical implementation

Each document stores:

- deterministic document ID from SHA-256(source ID + canonical URL);
- source ID, canonical article URL and verified URL SHA-256 fingerprint;
- headline, optional publication date and fixture capture date;
- \`fixture_unverified\` status; empty content hash because no article
  body was retrieved;
- small \`metadata_json\`: fictional publisher, source RSS feed,
  \`fixtureOnly=true\`, \`manualReviewRequired=true\`,
  \`publicationEligible=false\`, and \`metadata_only\`.

The existing unique key on \`(source_id,url_hash)\` prevents re-importing
an article under a second document ID. The INSERT uses
\`ON CONFLICT(source_id,url_hash) DO NOTHING\`, so the first record is
preserved. The local test harness executes all statements in one
transaction and rolls back the entire batch on an error.

The planner rechecks source identity, exact HTTPS hostname, pending
and disabled source status, original feed, MIME-normalized RSS
attributes, dates, article-title bounds, publisher attribution,
URL digest and batch limits. All text goes through SQL bind
parameters; no document data is interpolated into SQL.

**Important:** This is a fixture-only planner and test implementation.
It deliberately accepts a *pending, disabled fictional source* rather
than an approved real publisher, because no live collection has been
authorized. It is not wired to either Cloudflare Worker, an HTTP route,
a D1 binding or any background schedule. Nor does it insert into
\`chmi_evidence\` or \`chmi_observations\`.

## Main remaining problem

A local SQLite transaction is NOT proof that independent Cloudflare
D1 requests will preserve the same behavior under load or deliver
source fetches exactly once. We have not applied any new source
review migration to remote D1, reviewed publisher permissions, or
implemented real request budgets, safe outbound transport and live
metadata retention rules.

Before enabling real collection we still need real source permissions,
Cloudflare-compatible SSRF/redirect protections, atomic request-budget
reservation, controlled deployment/rollback, and a limited independent
production acceptance run. The $5/month target is not a hard account
billing lock.

## Completion tracking

**Part 2 starting estimate:** 38%.
**Build 05 source-only accepted:** ~46% (+8 percentage points).
**Whole Phase 2:** approximately ~47% engineering completion, not
47% live production capability.

**Build 06:** Review and safely retrieve one expressly approved real
source under a separately authorized limited Cloudflare acceptance run.
Live activation is not part of Build 05.


## Confirmed CI acceptance

GitHub Actions run [37969637031](https://github.com/KaranBarua01/CHUCK/actions/runs/37969637031)
completed successfully with 126 source tests and all three Worker
build dry-runs. Its tests imported two synthetic records into
in-memory SQLite, re-imported the same feed without duplicates,
rejected untrusted metadata, tested FK failures and transaction
rollback, and verified no evidence or automated market conclusion
was created.

The D1 SQL remains an **unexecuted plan** outside the local test
harness, rather than a new live ingestion route. Production D1
concurrency and the source-rights/egress gates are deferred.
