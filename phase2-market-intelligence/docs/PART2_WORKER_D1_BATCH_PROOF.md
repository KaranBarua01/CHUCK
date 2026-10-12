# Build 06B.3C — Local Worker D1 Batch Proof

**Version:** 0.2.0-dev.12
**Status:** Source-only, local-runtime candidate; GitHub validation pending.
**Deployment:** None. The Federal Reserve source remains pending.

## What should happen

Chuck must reserve exactly one source request in a D1 transaction
before any future live collection. Two competing Collector invocations
must never bypass per-source pacing, daily limits or the global limit.

## What works now

The earlier tests checked the six-statement quota reservation SQL
against Node SQLite connections. This build adds a separate Worker
that runs under Wrangler's LOCAL workerd + D1 runtime and tests
the Worker binding batch API itself.

The dedicated test files are:

- tests/worker/localD1QuotaProof.js — local-only HTTP test Worker.
- tests/fixtures/wrangler.local-d1-proof.jsonc — unique dummy database
  name/UUID with remote=false, workers_dev=false and crawler disabled.
- tests/local-d1-worker-proof.mjs — Node driver contacting loopback
  port 8789 and inspecting quota counters.
- tests/local-d1-worker-configuration.test.mjs — checks fixture
  isolation and absence of live Worker imports.
- GitHub CI — applies migrations 0001/0002/0003 locally, starts
  Wrangler dev in LOCAL mode, tests, and deletes temporary state.

All seeded sources are fictional example.org records. The real
Federal Reserve source is excluded.

## What is being tested

1. D1 binding batch accepts and commits one valid source reservation.
2. Another same-second request fails without incrementing counters.
3. A previously used reservation token fails without consuming quota.
4. Two source requests and the shared three-request global limit hold.
5. Eight competing local HTTP calls at the same time cannot all
   obtain the same source clock slot.
6. A revoked fictional source cannot reserve additional requests.
7. The real pending source cannot be seeded by the local test route.

If the Worker binding behaves differently from the previous SQLite
assumptions, this build must be corrected before it can pass.

## Limitations and remaining blockers

- Wrangler local D1 is not an actual remote D1 concurrency test.
- The pilot test Worker is not the deployed Collector and must never
  be deployed or exposed on public routes.
- No publisher rights, robots.txt, feed bytes or network egress
  restrictions have been independently verified for live collection.
- Real Cloudflare request budgets, billing and an independent stop
  switch remain untested.
- The 5-dollar target is NOT a hard Cloudflare monthly spending cap.
- No real source, Cloudflare Worker, remote D1 migration or new paid
  service is created in this build.

## Remote test prerequisite

Before creating any nonproduction remote D1 or deploying a temporary
probe, obtain a separate explicit operator approval for its scope,
resource identity, expense, cleanup and expiry. Never use the existing
chph2-mi-db ID or the live Phase 1 database.

Once a fully isolated remote D1 probe passes, review publisher
automated-access permission, the actual robots and RSS bytes, robust
XML parser behavior, outbound destination protection, and cost stop.
Only then seek explicit approval for a single live collection request.

## References

- https://developers.cloudflare.com/d1/worker-api/d1-database/
- https://developers.cloudflare.com/d1/best-practices/local-development/
- https://developers.cloudflare.com/workers/wrangler/commands/workers/
- https://www.federalreserve.gov/feeds/feeds.htm

## Progress

Starting Part 2 estimate: 59%. Proposed after a green Worker-runtime
proof and all existing CI checks: approximately 62% (+3 points).
Overall Phase 2 approximately 54%. These are source engineering
estimates; live collection remains OFF.
