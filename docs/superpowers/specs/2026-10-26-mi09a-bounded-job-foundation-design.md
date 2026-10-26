# MI09A Bounded Job Foundation Design

**Status:** Approved for local implementation by the request to complete Step 9A  
**Date:** 2026-10-26  
**Scope:** CHUCK and LYNX local source only; no deployment, push, merge, production mutation, ingestion, queue dispatch, or scheduled work

## Goal

Step 9A establishes the safety and accounting foundation required before Step 9 can execute any market-intelligence workload. It gives every proposed workload a deterministic identity, admits work against a versioned server policy, protects quota and concurrency state with compare-and-swap updates, stores immutable manifests and checkpoints, and exposes a sanitized read-only status projection.

The implementation must preserve all Step 1–8 behavior. With every MI09 activation flag absent or false, the system performs no new work and sends no new queue messages.

## Safety boundaries

Six gates remain independent and default off unless their value is exactly the string `true`:

- `MI_SOURCE_CAPTURE_ENABLED`
- `MI_EXTRACTION_ENABLED`
- `MI_CONNECTED_ENABLED`
- `MI_CASE_ASSESSMENT_ENABLED`
- `MI_EXTERNAL_REFRESH_ENABLED`
- `MI_SCHEDULED_DISPATCH_ENABLED`

Step 9A implements policy evaluation and persistent records only. It does not ingest sources, fetch external URLs, invoke extraction, assess cases, enqueue work, register a new cron, change the existing 04:00 UTC maintenance handler, or expose a mutation endpoint. Policy objects are server-owned and never accepted from a browser request.

## Selected architecture

### Automation boundary

CHUCK Automation receives pure policy and schedule-preview modules. They validate an immutable workload policy, read the six activation gates, and calculate whether a scheduled candidate is disabled. The scheduler never sends a queue message in Step 9A. Existing queue types and handlers remain unchanged.

### Data Engine authority

CHUCK Data Engine owns job identity, admission counters, leases, manifests, checkpoints, and status projections in the existing R2 binding. A deterministic work ID is the SHA-256 digest of canonical JSON containing only these exact facts:

- scope key
- source domain and opaque source ID
- expected source hash and version
- operation
- parser or extractor version
- rulebook version when applicable
- permission-policy revision
- originating approved-request ID

The quota record is one signed R2 head per UTC day, scope, and operation. All idempotency entries and the aggregate count live in that same compare-and-swap object. This avoids an unprovable transaction across multiple objects. A successful retry with the same approved request returns the existing allocation without consuming quota again. A competing request must present the current revision and only one writer can claim the final slot.

Active-job leases use a separate signed compare-and-swap head per scope. The initial pilot policy permits one active job. Admission and lease acquisition remain separate explicit operations; no caller may infer that one makes the other atomic.

Manifests and checkpoint events are immutable objects. A signed mutable head points to the current revision and is updated conditionally. If a head write succeeds but an immutable receipt write is interrupted, an exact retry repairs the receipt without changing the authoritative result.

### LYNX boundary

LYNX receives one exact private-gateway route for a read-only job-status projection. It uses the existing private read gate and service authentication. The response is allowlisted to identifiers, state, revisions, timestamps, counters, and hashes. Raw source text, URLs, names, contact details, prompts, model output, and arbitrary backend fields are excluded.

## Policy contract

The policy schema is `CHUCK_MI_WORKLOAD_POLICY/v1`. The Step 9 pilot policy fixes these limits:

- one active job per scope
- four changed meeting revisions per checkpoint
- twenty-five approved meeting revisions per UTC day
- ten external fetches per UTC day
- at least 86,400 seconds between external fetches
- three retries after the initial attempt
- 1 MiB maximum decompressed response
- ten-second fetch timeout
- three redirects
- warning at 80 percent and pause at 100 percent

An enabled policy requires a valid server actor, approval timestamp, policy version, and permission-policy revision. Disabled policy may be inspected without an approval. These limits constrain workload; they do not constitute a guaranteed Cloudflare bill.

## Namespaces and integrity

Records use a versioned MI09 namespace under `workspace/v1/operations/`. Object keys contain only validated opaque identifiers. Mutable heads are HMAC signed using the existing server write-token material and are rejected if their signature, schema, identity, or revision is invalid. Conditional `onlyIf` writes supply compare-and-swap behavior. The implementation fails closed when R2 or signing material is unavailable.

Queue payload schemas are defined as pure validators for later steps and permit only IDs, hashes, versions, and operation metadata. Step 9A does not connect them to a producer or consumer.

## Alternatives considered

### Implement the user interface first

This would make progress visible quickly, but would create controls before the server can safely identify, admit, or account for work. It is deferred to Step 9B.

### Connect the existing queue before persistent admission

This would exercise the full pipeline sooner, but duplicate delivery and concurrent requests could consume quota more than once. Queue dispatch is deferred until the authoritative records are proven.

### Store counters and idempotency receipts in separate objects

This looks simpler per record, but R2 does not provide a transaction spanning those objects. A crash could reserve quota without a receipt, or write a receipt without quota. One conditional head keeps the admission decision atomic.

## Threat model

- Duplicate requests must not consume quota twice.
- Parallel requests must not both claim the last quota unit or active-job lease.
- A stale revision must fail rather than overwrite newer state.
- A client-scoped actor must not read another client's job status.
- Disabled flags must not cause queue, fetch, service-binding, or scheduled side effects.
- User-controlled values must not become R2 path traversal segments.
- Corrupt or unsigned records must fail closed.
- Status responses must not reflect raw or unknown backend fields.

## Verification

Focused tests cover deterministic identity, canonicalization, strict schemas, exact retry, quota exhaustion, concurrent final-slot admission, scope and UTC-day isolation, stale revisions, immutable history, one-active-job leases, record tampering, disabled scheduling, unchanged legacy queue handling, private-gateway authentication, and response allowlisting.

Completion also requires fresh CHUCK regression suites, LYNX security tests, TypeScript checks, production builds, Wrangler dry-runs, and available Chromium tests. No failing check may be hidden or skipped.

