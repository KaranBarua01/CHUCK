# Part 2 Build 04 — Secure Collection Preflight (OFFLINE ONLY)

**Version:** 0.2.0-dev.5
**Status: SOURCE-ONLY PASS.** 114/114 GitHub Node tests passed, 0 failed
or skipped. API, Collector and Analyst Wrangler dry-runs all passed.
[Validation run 37968402734](https://github.com/KaranBarua01/CHUCK/actions/runs/37968402734)
at tested code commit `2e25ef2e49338f5e57ac02b0496270ff89e85597`.
**Deployment:** NONE. Frozen Part 1, Phase 1, and main remain unchanged.

## What should happen? (Simple explanation)

Before Chuck visits a publisher's RSS feed, it should check:
1. **Permission:** Is this exact URL approved, reviewed and still valid?
2. **Address:** Does it point to a safe, publicly routable website IP?
3. **Usage:** Do we still have a daily request allowance, and did we wait
   at least an hour since the previous request?
4. **Response:** Did the publisher return an allowed content type and a
   response small enough to process safely?
5. **Stop conditions:** Block redirects, errors, oversized replies,
   malformed content, excessive duration and repeated attempts.
6. **Provenance:** Convert the accepted feed to metadata-only, unverified
   records. Do not treat headlines as proven evidence.

If a check fails, Chuck must stop. It must not silently retry or
switch to another website.

## How it works right now

The source-only code includes two modules:

- \`shared/offlineNetworkPolicy.js\`: compares an exact HTTPS feed URL
  with the stored review, then checks **fake test DNS answers** against
  conservative public IP rules. It rejects IPv4 private networks,
  localhost, link-local, CGNAT, test/documentation ranges, multicast,
  invalid hosts, and private/reserved IPv6 ranges.
- \`shared/offlineCollectionAdapter.js\`: evaluates the Part 2 review
  policy and a **fake usage snapshot**. For each source, it sets a
  pilot allowance of at most 5 requests/day, at least one hour between
  requests, and a global maximum of 15 requests/day. The simulated
  response reader stops after 64 KiB, 64 chunks, or 4 seconds of
  **simulated elapsed time**, with 0 retries and 0 redirects.
  It passes valid fixture bytes to the offline RSS metadata reader
  from Build 03.

**Critical distinction:** Even when the simulated checks pass, the
result says \`executable:false\`, \`collectionEnabled:false\`,
\`networkRequests:0\` and \`cloudflareWrites:0\`. It does NOT run a DNS
lookup, connect to an external website, or reserve a real D1 quota.
Only a fictional RSS fixture is processed.

## Main remaining problem

An address printed by a DNS lookup does not guarantee that Cloudflare's
real outbound connection will use that same address. An attacker may
change DNS between checking and connecting (DNS rebinding). Workers'
fetch path may use a different resolver.

**Therefore the simulated DNS classifier is NOT production SSRF
protection.** Do not connect a network function to this adapter based
on its \`hypotheticalReady\` result. Production needs a reviewed
Cloudflare-compatible destination enforcement architecture, verified
IP/connection routing or a trusted egress proxy, redirect isolation,
robust name resolution, and adversarial tests.

Other important open problems:

- Real publisher terms, licensing and robots review are not yet done.
- Real per-source and account-level quota reservation must be atomic in
  D1 (or an equivalent dedicated budget store), not a caller-provided
  simulated \`ledger\`.
- Actual network timeouts require AbortController/stream cancellation
  and total request deadlines; fake \`elapsedMs\` is only a test value.
- Chunked/streaming response handling and compression risks need
  production tests using a trusted transport and response parser.
- The existing RSS XML parser is deliberately a narrow fixture-only
  subset. Do not expose it directly to arbitrary web responses.
- On Cloudflare, $5/month is an **operational target**, not a verified
  billing lock or a measured total spend.
- No trust is placed in web page input for approvals, DNS records,
  request quotas or permissions.

## Tests expected for this build

- Public IPv4 and IPv6 samples pass fixture policy; private, CGNAT,
  metadata IPs, documentation, reserved and malformed addresses fail.
- Mismatched or credential-bearing URL, unreviewed source or revoked
  rights fail before a hypothetical request is offered.
- Invalid usage counters, spent daily quota, short waiting period and
  excess response cap fail closed.
- A small fictional RSS sample returns its two valid unverified records.
- Simulated oversize, timeout, redirects, HTTP errors, mismatched MIME,
  missing bytes and malformed chunks fail closed.
- No real external requests, schedule, AI inference or D1 changes;
  API, Collector, Analyst Wrangler **dry-runs only**.

## Progress and next task

**Part 2 previous estimate: 30%.** After a green 114-test run and
full scope isolation, the proposed engineering estimate is **38%**:
the local network/response planning layer exists, but no live
website retrieval, real source approval or stored evidence does.

**Next:** Build 05 — database ingestion and deduplication using only
synthetic, normalized RSS metadata and local D1 tests. Real production
deployment and external fetching require a separate explicit
review/authorization.

**Source-only acceptance completed.** GitHub CI passed 114 tests and
three dry-runs. No production rollout was requested or performed.
Any real network connection still requires a separate, reviewable
egress implementation; these fixture DNS checks cannot be reused as
an authorization token for real fetching.
