# Build 06B.3B — Local Concurrency and Static Egress Contract

**Version:** 0.2.0-dev.11  
**Scope:** Source-only offline tests. Not approved for production.  
**CI status: PASS.** [GitHub Actions run 38234426376](https://github.com/KaranBarua01/CHUCK/actions/runs/38234426376): **190/190 tests**,
0 failed/skipped, local Wrangler D1 migration smoke and API,
Collector and Analyst dry-runs all passed.
Tested code commit: 5d183f721d3e97db0805fe6b750c2adbbcefe0fa. Nothing deployed.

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

Part 2 engineering estimate increased from **57% to 59% (+2 percentage
points)** after 190 tests, three Worker dry-runs and a local Wrangler
D1 schema smoke passed. Overall Phase 2 is now estimated at **~53%**.
The complete live collection milestone is NOT accepted. Permission,
remote D1 and actual Cloudflare egress remain unverified.


## Accepted run and no-deployment boundary

- The tests use temporary file-backed SQLite for two-connection locking
  and the previous Wrangler local fixture for D1 migration smoke.
- Request construction does not itself send HTTP or authorize a source.
- Federal Reserve automated use and robots.txt remain unverified.
- No production D1 migration, outbound request, AI inference,
  Collector activation or Worker deploy happened.
