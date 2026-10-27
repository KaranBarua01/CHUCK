# CHUCK × LYNX MI09A Bounded Job Foundation

## Release state

MI09A is a local, source-complete foundation. It has not been pushed, merged, deployed, or enabled. No Cloudflare binding, secret, database, bucket, queue, or cron configuration changed.

MI09A cannot capture, extract, connect, assess, fetch, enqueue, or schedule market-intelligence work. It provides the safety records required before those capabilities are considered in MI09B or MI09C.

## Components

### CHUCK Automation

`workspaceAdmission.js` defines the six independent activation gates and validates the fixed pilot workload policy. A gate is enabled only when its server environment value is exactly `true`; missing values, booleans, alternate casing, and padded strings remain false.

`workspaceScheduler.js` produces a side-effect-free preview. In MI09A it reports `scheduled-dispatch-disabled` when the schedule gate is off and `mi09a-preview-only` when it is on. Neither path accesses a queue or service binding. CHUCK Automation's worker entry point still contains only `fetch` and the existing `queue` handler.

### CHUCK Data Engine

`workspaceJobManifest.js` validates the `CHUCK_MI09_WORK/v1` contract and derives a deterministic SHA-256 work ID from canonical JSON. The identity contains only scope, opaque source identity, source pin, operation, processing version, applicable rulebook version, permission-policy revision, and approved-request ID.

The future queue schema `CHUCK_MI09_QUEUE/v1` is also validated here. It contains identifiers, hashes, versions, and operation metadata only. MI09A does not produce or consume this payload.

`workspaceCheckpoints.js` uses the existing `CHUCK_CB_ARCHIVE` R2 binding and existing server write-token material. It implements:

- admission only when both the strict server-owned policy and the exact operation gate are enabled
- HMAC-signed quota heads with conditional writes
- one authoritative head per UTC day, scope, and operation
- a signed, create-once scope-wide admission claim established before any UTC-day quota mutation
- an immutable approved-request receipt reconstructed from the signed quota head after interrupted publication
- exact approved-request retries across UTC-day boundaries without a second allocation
- immutable admission receipts
- create-once job manifests that pin the source hash, parser/extractor, rulebook, permission policy, and admission receipt
- immutable checkpoint history with a signed current manifest
- full-history verification during every status read
- monotonic progress bounded by the admission and per-checkpoint policy limits
- one active-job lease per scope with conditional acquisition, release, and full immutable event-chain verification
- strict stale-revision checks
- a safe, allowlisted status projection

R2 namespaces are versioned beneath `workspace/v1/operations/`. User values cannot become unchecked key segments.

### CHUCK and LYNX gateways

CHUCK exposes one read-only operation at `/v1/lynx/bremer/workspace/job-status`. It uses the existing read feature gate, distinct read token, server actor subject, role checks, and fixed Bremer scope.

LYNX exposes `/api/mi-private/workspace-job-status` through the existing private market-intelligence gateway. It requires the existing Cloudflare Access JWT and actor policy, accepts only one valid opaque job ID, forwards only the server read credential and derived actor identity, and allowlists the response.

The browser receives job ID, work ID, scope key, operation, source version, revision, revision hash, state, bounded numeric progress, and timestamps. Source IDs, source text, URLs, client names, contacts, approval IDs, prompts, model output, and arbitrary backend fields are not returned.

## Pilot policy

The schema is `CHUCK_MI_WORKLOAD_POLICY/v1`, policy version `mi09-pilot-001`.

| Control | Limit |
| --- | ---: |
| Active jobs per scope | 1 |
| Changed meeting revisions per checkpoint | 4 |
| Approved meeting revisions per UTC day | 25 |
| External fetches per UTC day | 10 |
| Minimum external fetch interval | 86,400 seconds |
| Retries after the initial attempt | 3 |
| Decompressed response | 1,048,576 bytes |
| Fetch timeout | 10,000 milliseconds |
| Redirects | 3 |
| Warning threshold | 0.8 |
| Pause threshold | 1.0 |

The policy bounds work but cannot guarantee an exact Cloudflare invoice. MI09A adds no new billable resource and performs no new scheduled or external work.

## State and idempotency

An admission call must present its expected quota revision, a strict approved policy for the same scope and permission revision, and the exact server operation gate set to the string `true`. Before quota mutation, CHUCK conditionally creates a signed global claim that pins the original UTC day, server timestamp, actor, work and job IDs, units, policy, limit, and expected revision. Concurrent calls at a UTC boundary converge on that claim. An exact retry returns or reconstructs the original recorded receipt without consuming quota, including after an interrupted receipt publication or a retry on another UTC day. Reusing an approved-request ID with different facts returns `IDEMPOTENCY_CONFLICT`. A competing writer with an old revision returns `STALE_REVISION`.

Checkpoint and lease commands derive an actor-bound idempotency hash. Their server timestamp is stored before immutable history preparation, so an exact retry can reproduce the same object after an interrupted head publication. Prepared objects are never treated as current until the signed head advances successfully. Progress counters cannot move backward, exceed the admission, or grow beyond the per-checkpoint limits. Every immutable checkpoint and lease event is hashed and verified from the first revision to the signed head.

Job transitions are bounded:

- `admitted` to `running`, `paused`, `failed`, or `cancelled`
- `running` to `running`, `paused`, `succeeded`, `failed`, or `cancelled`
- `paused` to `running`, `paused`, `failed`, or `cancelled`
- terminal states cannot transition

## Failure behavior

Missing R2, signing material, authorization, or a trusted head fails closed. A bad signature, malformed record, missing immutable revision, altered historic revision, mismatched source pin, or invalid chain returns an integrity failure. The gateways convert internal details to bounded 4xx or 503 responses and never echo upstream bodies.

## Deferred to later Step 9 parts

- manual refresh requests and review UI
- source capture and extraction execution
- queue dispatch or consumption
- external HTTP fetching
- scheduled refresh jobs
- automatic ingestion or workspace writes
- production flags or configuration
