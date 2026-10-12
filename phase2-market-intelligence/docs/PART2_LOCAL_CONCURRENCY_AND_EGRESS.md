# Build 06B.3B — Local Concurrency and Static Egress Contract

**Version:** 0.2.0-dev.11  
**Scope:** Source-only offline tests. Not approved for production.  
**CI status:** Pending.

## What should happen?

Before the first real RSS fetch, Chuck should contact exactly one
reviewed HTTPS origin, never pass user secrets, and reserve request
quotas atomically even when different Collector instances overlap.

## How does it work now?

The earlier quota tests shared one SQLite connection. This build
introduces file-backed tests with TWO distinct connections to the same
temporary local database, applying existing Phase 2 migrations.
They verify writer lock contention, rollback, replay prevention,
review revocation, per-source spacing and the global request cap.

A new source-only Request factory constructs a Request object for
the literal candidate feed URL without making any HTTP calls. It
requires an external AbortSignal, GET, manual redirect mode, omitted
credentials, disabled cache and one static Accept header. Its
inspector rejects changed URLs, injected headers, POST requests,
auto redirects, cache changes or aborted requests.

Even when the Request shape passes, the result is NOT authorized.
It reports zero HTTP calls, zero remote D1 writes, no verified real
DNS/connection destination and no publisher permission. This is
a structural unit test, not a live outbound transport.

## Main problem

The real Federal Reserve robots.txt remains inaccessible in public
lookup, so intended automated access has not been independently
reviewed. Real RSS bytes are not validated and human approval has
not been recorded. Cloudflare's actual egress connection and
nonproduction remote D1 concurrent writes remain untested.

Cloudflare's Request documentation warns that automatic redirects
can forward sensitive headers to another origin. The future live
implementation must use manual redirects, an independently reviewed
fixed-origin policy, and a real request AbortController and response
stream deadline. The fixture-level DNS checker does not pin the
Cloudflare connection to an IP address.

## What changed

- shared/offlineEgressContract.js — pure construction and inspection
  of a Request object with hardcoded feed origin and zero HTTP.
- tests/offline-egress-contract.test.mjs — origin, headers, redirect,
  credentials, cache, method, AbortSignal and no-live-network tests.
- tests/offline-pilot-multiconnection.test.mjs — temporary two-
  connection SQLite quota contention and rollback tests.
- Package checks and GitHub branch CI cover both test modules.
- Collector, Analyst, API, real source approval, original migration
  scripts and production Wrangler configs remain unchanged.

## What is still required?

1. Human review of true publisher robots and machine-use rights.
2. Authentic feed XML validation, links and parser security review.
3. Cloudflare-compatible outbound connection security verification.
4. Explicitly authorized nonproduction remote D1 tests for true
   concurrency, instead of file-based SQLite simulations.
5. Real usage and stop controls within the $5/month operating target,
   which is NOT a verified hard Cloudflare spending cap.
6. Separate operator approval before any real fetch, migration,
   Cloudflare Worker deployment or other paid activity.

## References

- https://www.federalreserve.gov/feeds/feeds.htm
- https://www.federalreserve.gov/robots.txt (unverified)
- https://developers.cloudflare.com/workers/runtime-apis/request/
- https://nodejs.org/api/sqlite.html

## Completion estimate

Part 2 starts at ~57%; after all source tests and three Worker
dry-runs pass, proposed estimate: ~59% (+2 percentage points).
Overall Phase 2 would be ~53%. These are engineering estimates,
not production readiness metrics. The full live Build 06B.3B
milestone remains incomplete until the rights, egress and
remote D1 verification are done.
