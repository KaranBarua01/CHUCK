# Part 2 Build 02 — Manual Review Decision and No-Fetch Preview

**Status:** source-only development candidate, not deployed.
**Branch:** phase2/market-intelligence-collection.
**Version:** 0.2.0-dev.2.

## In simple terms

Chuck now has a **source permission notebook**. An authorized operator can
record that an exact website feed was approved, rejected or had approval
revoked. It stores the reason and an audit entry.

**Approval is not activation.** The source stays disabled even after an
approval is saved. The Collector still returns 404 and cannot contact sites.

### Worked example — fictional feed, local tests only

1. A candidate RSS feed is entered: statistics.example.org/feed.xml.
2. It becomes **Pending**, with 0 pages/day and no execution.
3. The operator must actually examine the source's terms, robots guidance,
   data rights, collection method, daily cap and review expiration.
4. If the operator supplies an explicit affirmative attestation, valid
   reference URLs, and strict quotas, the internal function can write
   **Approved — still disabled**. A rejection instead records **Rejected**.
5. A review can later be **Revoked**. Chuck will not plan hypothetical
   fetches against a revoked source.
6. A read-only preview shows the exact feed URL, permitted method, hypothetical
   request count and response-size cap. It always reports **0 real requests**.

The example host is fictional/test-only: no publisher was contacted or
given actual approval. The code cannot independently establish that the
publisher's terms truly permit collection.

## Technical contract

Internal exports in shared/sourceReviewDecisions.js:

- decideSourceReview(db, decision, {principal, now}): uses a trusted
  Part 1 operator principal and a D1 transactional batch. Reviewers supply
  source ID, decision, explanation and timestamp. Approval requires a
  positive rights basis, three HTTPS review reference links, recent
  timestamps, attestation, an expiry no more than 30 days away, a
  1–5 page/day cap, at least one hour between fetches, and a
  1–256 KiB maximum response size.
- previewSourceFetchPlan(sourceRow, policyRow, options): uses trusted hydrated
  rows, checks source and exact endpoint match, reuses the Part 1 source
  policy validator and returns a hypothetical plan **without calling fetch,
  D1 writes, any external network service or Workers AI**.

Review transitions are Pending -> Approved or Rejected, and Approved ->
Revoked. An existing accepted/rejected decision cannot simply be repeated.
Every successful decision records one review event. Conditional SQL updates
and the event action CHECK cause stale concurrent updates to roll back in
the local SQLite transaction test.

Approved rows deliberately maintain chmi_sources.enabled=0 and
chmi_sources.max_pages_per_day=0. This is independent of the approved review
policy's potential future cap. The collector is never given the virtual
enabled row used solely for the human-readable preview.

## What can go wrong

| Problem | Expected Chuck behavior |
| --- | --- |
| Website denies automated access | Operator rejects, source remains disabled |
| Permission expired or revoked | Preview blocks hypothetical collection |
| Someone claims approval from browser input | No public API route to the approval function; trusted server entrypoint is still required |
| Quota too high | Reject approval; at most five pages/day per source in pilot |
| Two reviewers race to approve | Conditional updates allow at most one successful event |
| Website redirects to another host | No fetch occurs; a later collector must enforce no redirects |
| Source publishes misleading data | Save attributed evidence later; no conclusion at this stage |

## What is NOT yet built

No independent review service, signed multiuser reviewer, actual source
permission investigation, production approval endpoint, trusted LYNX
identity, Cloudflare D1 migration deployment, HTTP fetch, DNS/IP/redirect
guard, robots retrieval, retry control, schedule, Queue, or AI cost stop
is provided by this code. The helper's principal can only be safely passed
from an already authenticated trusted internal caller. Do not wire it
directly to any external user request.

This is an internal **offline decision helper**, not a user-facing approval
dashboard. A checked box cannot substitute for genuine rights review.

## Acceptance and next build

A new CI test suite checks approve/reject/revoke, invalid rights, unsafe
URLs, deadlines, cost bounds, stale retries, forbidden actors, and preview
remaining no-fetch. All three Worker builds must dry-run successfully. They now have:
[GitHub Actions run 37961580233](https://github.com/KaranBarua01/CHUCK/actions/runs/37961580233)
— **86/86 source tests PASS**, plus all three Wrangler dry-runs PASS.
This is a source-only validation; no real publisher is approved.

**Build 03 next:** Implement source-independent fetch preflight and strict
response limits using fixture data. Before ANY live network retrieval,
require an approved real source, reviewed redirects/DNS/SSRF handling,
robots/terms rights, request/CPU budgets, and explicit live pilot approval.
