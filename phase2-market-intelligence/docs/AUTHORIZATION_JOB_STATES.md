# CHMI Part 1 — Job identity, roles, transitions, and audit

**Version:** 0.1.5 source-only. **Not deployed.**

## Authentication boundary

The only deployed identity source in Part 1 is a private server-to-server
`MI_API_TOKEN` bearer secret. After verifying it, the API assigns exactly one
trusted principal: `phase2-operator` with role `operator`. It must not trust
`X-MI-Requester-ID`, `X-MI-Role`, request bodies, URLs, or browser
authentication claims as identities. Those fields are ignored if received.

This is **not** LYNX multi-user authentication. That requires a signed,
time-bound identity from a trusted server-side issuer and a separate
review before any role assignments are enabled. No new secrets are required
for this source-only increment.

## Roles and permissions

* `operator`: database schema health; research-job creation when feature
  flag is explicitly enabled; read/cancel jobs it owns; read its own evidence.
* `researcher`: future own-job create/read/cancel. Not activated.
* `viewer`: future own-job read. Not activated.
* `reviewer`: no active API operations; an assignment and
  independent review model must be implemented first.
* `collector_service` and `analyst_service`: no API operations,
  no active service authentication, no Queue consumers.

Every job-read, evidence-read, and cancellation checks
`chmi_jobs.requester_id` before returning a response. Non-owner jobs return
404 without exposing existence. A guessed Response ID or a forged requester
header does not grant access.

## Legal transitions (not public endpoints)

`planned -> collecting -> ready_for_analysis -> review_required`.
Only the future collector service advances the first two transitions, and
only the future analyst service advances to review required. Only an
independent future reviewer can approve or reject review-required work.
The API exposes none of these transitions in v0.1.5.

The owning operator/researcher can request cancellation from nonterminal
states. Approved, rejected, cancelled, and failed states are terminal.
Cancellation uses a conditional state compare-and-swap, guarded owner ID,
and an audit insertion inside one D1 `batch` transaction. Retries do not
duplicate successful cancellation audits.

## Audit controls and caveats

Audit records include actor ID, action, job ID, timestamps and a fixed reason;
never store raw bearer tokens, arbitrary request headers, or full prompts in logs.
This is an append-only **application convention**: the current SQL table does
not prevent a future privileged process from deleting or modifying audit rows.
The audit system is not yet tamper-evident.

Idempotency keys are scoped to the authenticated operator. Reusing the same
key with different normalized research request fields is a 409 conflict
rather than returning an unrelated prior job.

## Operational gates

Do not change `PHASE2_INTEL_ENABLED=false` in Cloudflare.
There is no source crawling, inferred analysis, queued processing,
published thesis, or LYNX frontend identity. The current production API is
still v0.1.3; this v0.1.5 work is a GitHub-only proposal awaiting CI.
