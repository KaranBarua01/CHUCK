# Part 2 Source Review v1 — Technical Contract

**Proposed only:** `db/migrations/0002_phase2_source_reviews.sql`
is additive, repeatable, Phase 2-only and *not applied* to live D1.

## Storage

`chmi_source_review_policies` is keyed by `chmi_sources.source_id`.
It stores one exact HTTPS endpoint, chosen collection method, reviewer,
terms/robots/rights references and check dates, rights basis, expiry,
pages-per-day, minimum spacing, response size, and a zero-redirect rule.

`chmi_source_review_events` holds a draft/approved/rejected/revoked event.
A normal SQL table **is not tamper-evident**; production audit protection
and independent reviewer identity still require separate implementation.

Both tables begin empty, and the SQL migration itself approves nothing.
Policy rows default to `pending` and `max_pages_per_day=0`.
The SQL CHECK rejects an `approved` status without mandatory recorded
reviews, positive rights basis and finite quota. SQLite constraints
cannot prove whether a review claim is *true*; actual publisher review
is a separate operator responsibility.

## Source-only functions

- `prepareSourceReviewDraft(candidate,{endpointUrl,method})` ensures a
  source matches the existing source registry rules and endpoint.
- `stageSourceReviewDraft(db,draft)` stages source, pending review and audit
  in one batch, only under the hard-coded trusted Part 1 operator identity.
  **No API route calls it.** Attempts to stage an approved/active source fail.
- `previewSourceCollection(sourceRow,policyRow,{url,method,now})`
  checks *hydrated trusted D1 row shapes*, exact URL/method, expiry,
  independent reviews, trusted human identity and quotas.
  It **always** returns `executable:false`, `networkRequests:0` and
  `collectionEnabled:false`, including for locally simulated approved rows.

One approved endpoint is intentionally a narrow pilot constraint; broader
source/path matching must be separately designed and reviewed.

## Security and cost limits at this stage

The source record is only a review book, not a collector, resolver or
HTTP client. Approved-policy simulation is **not** a substitute for SSRF,
DNS rebinding, redirect checks, robots/terms enforcement at fetch time,
retry/circuit-breaking, per-day worker budgets, or manual operator approval.
The end-to-end fetch path does not exist.

No D1 migration, Worker deploy, Queue, Cron, HTTP fetch or Workers AI call
is performed in GitHub validation. There is no guarantee of a strict
$5 account-wide billing cap.

## Current acceptance

The new branch's `phase2-collection-validate.yml` executes the full
Phase 2 Node test suite and three Wrangler dry-runs without credentials.
**Source-level CI result: PASS** — run
[37950985357](https://github.com/KaranBarua01/CHUCK/actions/runs/37950985357)
with 77 tests passing and three Wrangler dry-runs. Passing tests
**does not** authorize collection activation or mean the migration
was applied to the live database.
