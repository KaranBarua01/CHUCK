# MI09B Manual Selective Refresh Design

**Date:** 2026-10-27  
**Status:** Local design for implementation; not deployed, enabled, pushed, or merged

## Purpose

Step 9B adds the first deliberately small execution slice on top of the Step 9A bounded-work foundation. An authorized human reviewer can preview and manually process one exact, already-archived Bremer/Circleback source revision. Every mutation remains explicit, preview-approved, idempotent, source-pinned, checkpointed, attributable, and disabled by production configuration.

This step proves a safe Stage A/Stage B selective pilot. It does not introduce autonomous discovery, ingestion, scheduling, queue dispatch, external fetching, connected-graph replacement, or case reassessment.

## Selected approach

Use a synchronous operator-controlled state machine with five exact operations:

1. `workspace-job-preview` validates the current archived source, rights, policy, cost, and quota revision without writing and returns a short-lived actor-bound signed approval receipt.
2. `workspace-job-start` verifies and revalidates that exact preview receipt, admits one `extract` work item through Step 9A, and creates its job plus manual-execution ledger.
3. `workspace-job-advance` obtains the Step 9A single-job lease, revalidates source/rights/policy, runs the existing deterministic extractor once, commits sanitized execution metadata and the Step 9A checkpoint, then releases the lease.
4. `workspace-job-pause` records an actor-attributed owner pause without deleting source or published results.
5. `workspace-job-resume` verifies the complete job and execution history, source pins, current rights, flags, and expected revisions before returning the job to a resumable state. It does not execute work by itself.

This approach is preferred over wiring the queue now because queue ownership and cron activation remain unapproved. It is preferred over control-only UI because 9A already supplies non-executing controls and status.

## Scope

### Included

- One exact `client_private:bremer` internal source per job.
- Source ID `cb_<40 hex>`, exact source hash, and exact positive source version.
- Existing complete archived source only; no Slack or public network retrieval.
- Existing deterministic `processArchivedBremerIntelligence` implementation and existing private client-intelligence service binding.
- Step 9A admission, quota, job, checkpoint, and single-active-job lease APIs.
- A separate signed, hash-chained, CAS-protected manual execution ledger.
- LYNX Access authentication, explicit reviewer authorization, an independent refresh gate, same-origin checks, actor-bound CSRF for mutations, strict request allowlists, and strict response projections.
- Sanitized status sufficient to show current phase, generic reason, attempts, source pins, algorithm version, last successful output hash, and the next operator action.
- Fictional local tests, failure injection, TypeScript, build, Wrangler dry-run, and Chromium smoke coverage.

### Explicitly excluded

- Slack capture, source discovery, whole-channel backfill, automatic ingestion, or deletion.
- Queue producers/consumers, scheduled handlers, cron triggers, or automatic retry timers.
- External URLs, web crawling, external source refresh, redirects, or SSRF-related network code.
- Connected graph generation/publication and case assessment/reassessment.
- Database migrations, new Workers, Durable Objects, queues, databases, buckets, service bindings, dependencies, paid APIs, or secrets.
- Production configuration changes or enabling `MI_WORKSPACE_WRITE_ENABLED`, `MI_EXTRACTION_ENABLED`, collection flags, or any other activation flag.
- Push, merge, deployment, or GitHub Actions.

## Authorization and gates

The browser never supplies actor identity, role, grant, approval, policy, scope, arbitrary R2 key, Slack locator, parser version, or request ID.

- LYNX verifies the Cloudflare Access JWT and the existing `mi-03/v1` actor policy.
- Preview and commands require an explicit Bremer reviewer. Reader and writer roles alone are insufficient.
- Every LYNX refresh route requires a new independent `MI_WORKSPACE_REFRESH_ENABLED=true` code gate in addition to `MI_PRIVATE_ENABLED=true`. Source configuration does not add or enable the refresh gate.
- LYNX mutations also require `MI_WORKSPACE_WRITE_ENABLED=true`, the distinct write credential, exact same-origin POST, and an actor-bound ten-minute CSRF token. Source configuration keeps the write flag false.
- CHUCK verifies the distinct write credential and server-derived opaque actor subject, then grants exactly `source.review` (and `read` only when status is requested) for `client_private:bremer`.
- Admission and every advance/resume require `MI_EXTRACTION_ENABLED=true` and a valid trusted `CHUCK_MI_WORKLOAD_POLICY_JSON` whose extraction activation remains false as specified by Step 9A. Source configuration provides neither activation.
- Preview, start, advance, and resume reject if either global collection flag (`CHUCK_INTEL_ENABLED` or `CHUCK_CB_EVIDENCE_ENABLED`) is true. Step 9B never calls collection code.

`permissionPolicyRevision` is the server-owned normalized value `mi-03-v1`. The processor exports one immutable descriptor containing its `parserExtractorVersion` and exact `rulebookVersion`; the gateway imports that descriptor rather than inventing version strings. None may come from the browser.

## Source selection and immutable work identity

Preview accepts only:

```json
{
  "meetingId": "cb_<40 hex>",
  "expectedSourceHash": "<64 hex>",
  "sourceVersion": 1
}
```

CHUCK looks up the meeting by ID in the existing intelligence D1 database, requires Bremer client scope and a complete archive, compares the exact hash/version, and reassembles the archived source through the existing read-only archive validator. It returns metadata only; no title, note, message, locator, or raw evidence is returned.

Start also requires the previewed quota revision and an operator idempotency key. CHUCK derives `originatingApprovedRequestId` as `req_` plus the first 40 hex characters of a SHA-256 digest over the verified actor, normalized source pins, operation, and idempotency key. Therefore neither the browser nor LYNX can choose another actor's request identity.

The resulting `CHUCK_MI09_WORK/v1` always has:

- scope `client_private:bremer`;
- source domain `internal`;
- operation `extract`;
- exact current source ID/hash/version;
- server-derived processor, ruleset, and permission-policy versions;
- server-derived approved request ID.

## Preview contract

Preview is side-effect-free. It may read D1/R2 and verify a quota head, but must not call R2 `put`/`delete`, D1 mutation, the extraction binding, queue APIs, or public `fetch`.

Successful preview returns a strict `CHUCK_MI09_MANUAL_PREVIEW/v1` projection containing:

- `ok`, `status: "eligible"`, scope and operation;
- source ID/hash/version;
- processor/rulebook/policy versions;
- `changedMeetingRevisions: 1`;
- quota UTC day, current revision, used, limit, and remaining units;
- whether an identical processed result already exists (`wouldReuseOutput`), determined only after validating its source pins;
- `writes: false`, `externalFetches: 0`, and `automaticDispatch: false`.
- a short-lived HMAC-signed `previewReceipt` bound to the verified actor ID, source pins, operation, UTC quota day/revision, processor/rulebook/policy versions, one-unit cost, issued time, and expiry.

Quota inspection verifies signatures and full allocation structure using the same Step 9A verifier. Missing quota means revision/used zero. Any unreadable or tampered quota fails closed rather than estimating availability.

Start accepts only the complete signed preview receipt plus an idempotency key. It verifies the signature, exact schema, actor binding, trusted versions, signed quota day/revision, current source pins, rights, flags, and policy, then derives the actor-bound approved request/work identity. A verified admission-recovery lookup runs before freshness/day checks: an existing matching receipt is reused, while an existing matching pre-quota claim is allowed to finish through `admitWorkspaceWork` using the actual current instant (the claim itself preserves the original attempted admission day/time). If no matching claim or receipt exists, the preview must still be within ten minutes and its UTC day must equal the actual current UTC day; admission then records the actual current instant and enforces the previewed expected revision. Start never separately rejects an already-admitted request merely because the quota head advanced. Thus duplicate/crash recovery converges across expiry or midnight, a first-time post-midnight start from yesterday's preview is stale, and genuinely new work from an outdated quota revision still fails stale. A caller cannot bypass preview by constructing source fields directly.

## Manual execution ledger

Step 9A's signed job schema is deliberately not changed. Step 9B stores operation-specific state beneath the same private prefix:

```text
workspace/v1/operations/{jobId}/manual/head.json
workspace/v1/operations/{jobId}/manual/history/{revision}-{hash}.json
workspace/v1/operations/{jobId}/manual/commands/{actorId}/{keyHash}.json
```

The head is HMAC-signed with the existing server secret, conditionally replaced by ETag, and backed by immutable hash-linked events. Every read verifies the head signature, exact keys, complete history, event hashes, links, transitions, command hashes, source pins, job/work IDs, and correspondence with the Step 9A job.

The ledger contains sanitized metadata only:

- exact job/work/source/algorithm/policy pins;
- revision and phase;
- attempt count, generic reason code, next operator action, and retry time where relevant;
- last good Step 9A checkpoint revision/hash;
- deterministic output hash and safe counts after success;
- actor ID and absolute timestamps;
- bounded usage counters for this manual step;
- no raw source, excerpts, titles, email, JWT, token, URL, arbitrary storage key, SQL, or report body.

Phases are:

```text
ready -> running -> output_committed -> completed
ready|running -> pause_pending -> paused
paused -> ready
running -> failure_committed -> stale | needs_operator | quarantined
output_committed -> completed
```

`completed`, `stale`, `needs_operator`, and `quarantined` are terminal for this exact source work item. A changed source is a new work item and never resumes the old one.

The manual ledger stores the last verified Step 9A checkpoint revision/hash/state. Stable correspondence is:

| Manual phase | Step 9A state |
| --- | --- |
| Initial `ready` | `admitted` |
| Resumed `ready` or `running` | `running` |
| `pause_pending` | prior nonterminal state while its deterministic suffix is incomplete |
| `paused` | `paused` |
| `failure_committed` | `running` until its deterministic failure suffix is complete |
| `stale`, `needs_operator`, `quarantined` | `failed` |
| `output_committed` | `running` until lease release and success suffix complete |
| `completed` | `succeeded` |

Every operation uses actor-bound deterministic subcommand keys derived from the outer idempotency key. A handler first recognizes and finishes a previously committed transition suffix; it never starts a different transition over `pause_pending`, `failure_committed`, or `output_committed`.

## Advance transaction and failure semantics

Advance requires `{jobId, expectedJobRevision, expectedExecutionRevision, idempotencyKey}`. Lease revision is read and verified server-side; callers cannot guess or select another lease.

1. Load and verify the complete Step 9A job and manual ledger.
2. Require operation `extract`, matching work/source/version/algorithm/policy pins, resumable state, and exact expected revisions.
3. Re-run authorization, trusted policy, extraction flag, source/rights, complete archive, and source-hash checks.
4. Acquire the Step 9A scope lease by CAS.
5. Record execution `running` and Step 9A `running` checkpoints with idempotent commands.
6. Call the existing deterministic processor. Its immutable content-addressed run makes an exact replay safe; it revalidates source before run reuse, before immutable run write, and before latest-pointer promotion.
7. Re-run exact archived-source verification after the processor returns. A revision/hash/rights change at this boundary is stale and can never become job success.
8. Strictly project the processor receipt to source ID/hash/version, ruleset version, `processed|unchanged`, and bounded coverage counts. Exclude `processedKey`, `runKey`, and every other storage detail. Hash and persist only this projection as manual `output_committed`.
9. Release the lease using a command key derived from the outer advance command.
10. Record Step 9A `succeeded` with one changed meeting revision.
11. Record manual `completed` from the verified `output_committed` receipt.

Each sub-step uses a deterministic key derived from the outer command. Exact replay verifies and returns an existing sub-step or continues only the missing suffix of the sequence. A crash after `output_committed`, lease release, or the Step 9A success checkpoint is therefore recoverable without redoing a completed prefix or multiplying business evidence. Terminal success is never recorded while the lease is still active.

Failure classification is explicit:

- Source hash/version/client/completeness changed: record manual `failure_committed` with target `stale`, release the lease if held, checkpoint Step 9A `failed`, then record terminal `stale`. The operator must preview the new revision.
- Rights, policy, feature gate, invalid/tampered contract, missing source, oversize source: record manual `failure_committed` with target `needs_operator`, release any held lease, checkpoint Step 9A `failed`, then record terminal `needs_operator`.
- Temporary R2/D1/service-binding/unavailable condition before output commit: record manual `pause_pending`, release the lease, checkpoint Step 9A `paused`, then record manual `paused`, incrementing attempt at most once for the idempotent command and setting a generic retry time.
- Fourth failed attempt (initial plus three retries): record `failure_committed` with target `quarantined`, release the lease, checkpoint Step 9A `failed`, then record terminal `quarantined` with reason `retry_exhausted`.
- Owner request: record manual `pause_pending` with `owner_pause`, checkpoint Step 9A `paused`, then record manual `paused`. Owner pause is refused while another advance command holds the lease.
- Quota exhaustion/contention occurs at start and creates no job beyond an already-idempotent admitted job.

No retry happens automatically in 9B. Retry times are advisory operator metadata only.

If a lease release itself is unavailable, the handler must not claim success or write a terminal job/manual state. It returns unavailable and preserves the nonterminal transition for exact-command replay.

## Pause and resume

Pause requires expected job and execution revisions, a new idempotency key, and the exact reason `owner_pause`. It checkpoints the job as paused and records the execution event. It does not disable global configuration, revoke reads, or delete data.

Resume requires the same revision checks and a new idempotency key. It fully revalidates the source, rights, trusted policy, feature gates, collection-off boundary, and all histories. It first checkpoints Step 9A `running`, then records manual `ready` with that checkpoint reference. Exact replay completes either missing suffix. It does not invoke the extractor. Generic resume is allowed only from stable manual `paused`; it cannot reinterpret `pause_pending`, `failure_committed`, or `output_committed` as extractor-ready. Stale, needs-operator, quarantined, and completed work cannot be resumed.

## Status and LYNX projection

The existing Step 9A job status remains compatible. Step 9B adds a composed manual status route returning a strict `CHUCK_MI09_MANUAL_STATUS/v1` object. It exposes only:

- job/work/source pins and versions;
- Step 9A revision/hash/state/progress;
- manual revision/hash/phase/attempt/reason/next-action/retry time;
- sanitized lease revision, active-for-this-job flag, and acquisition time (never lease actor identity);
- last successful sanitized output hash/status/counts;
- timestamps and whether the source is currently available at the pinned revision.

LYNX revalidates every scalar, enum, bound, hash, timestamp, and nested allowlist before returning it. `not_found`, disabled, stale, conflict, unauthorized, and unavailable remain distinguishable without forwarding internal exception text or backend extras.

The UI is an operator panel inside the existing Market Analytics intelligence area. It accepts only an exact source ID/hash/version, shows the preview before enabling start, requires explicit clicks for every command, displays UTC and local time, and never runs on page load. Published existing results remain readable while manual execution is disabled or paused.

## Idempotency and crash recovery

- Preview performs no writes and its signed receipt expires after ten minutes.
- Start's actor-bound request ID converges duplicate submissions on the Step 9A admission receipt and job.
- Exact start replay after admission, after another allocation, or across a UTC boundary recovers the original signed claim/receipt before preview freshness/day and stale quota checks; it never consumes a second unit or falsifies the actual admission timestamp.
- Each manual command has an actor-bound key hash and immutable command record. Reuse with a different request hash is an idempotency conflict.
- Every mutation checks both Step 9A and manual expected revisions.
- CAS loss produces a stale conflict, not last-writer-wins.
- A processor replay uses its immutable source/ruleset run and returns `unchanged` after validation.
- A completed job returns the original result to a duplicate identical advance and never recomputes retry state.
- A crash with an active lease can be recovered only by replaying the original command key. The LYNX client keeps the pending opaque key in same-origin session storage until a verified terminal/stable response is received. A different command cannot seize or release the lease.
- Step 9B intentionally provides no forced lease expiry/reclamation because the existing extractor and R2 objects have no atomic fencing token. If the original key is irretrievably lost, status reports `needs_operator` and the job stays safely blocked for a later separately reviewed reconciliation design; it never pretends the worker is gone.

## Test strategy

Tests are written red before implementation and use only fictional actors/source content.

CHUCK tests cover:

- preview no-write/no-fetch behavior and exact source validation;
- actor authorization and every disabled gate;
- deterministic work/request identity and duplicate start charging once;
- stale preview quota revision and concurrent start races;
- signed ledger integrity, full-chain tamper detection, CAS loss, and stale revisions;
- single active lease, exact transitions, pause/resume, and terminal-state rejection;
- source change before and during extraction;
- post-processor source change before `output_committed`;
- processor run reuse and no duplicate evidence;
- transient/permanent/stale classification, four-attempt quarantine, and no automatic retry;
- release-failure visibility;
- preview receipt forgery, cross-actor replay, expiry, quota revision changes, and direct-start bypass;
- exact-command recovery of every dual-ledger suffix and refusal of unprovable orphan-lease reclamation;
- strict route/body/header/response behavior and legacy route regressions;
- proof of zero queue, scheduler, Slack, public fetch, external URL, and collection calls.

LYNX tests cover:

- default-off behavior and no downstream call;
- independent refresh gate in addition to the existing private/write gates;
- signed Access reviewer requirement; readers/writers cannot operate;
- exact same-origin, CSRF, credential separation, body-size, and field allowlists;
- no forwarding of browser actor/role/policy/raw content/arbitrary paths;
- strict success/status projections and backend-extra stripping;
- stale/conflict/unauthorized/disabled/unavailable distinctions;
- browser panel no-call-on-load, preview-first start, explicit controls, and safe status rendering.

Final verification includes full CHUCK regressions, all LYNX security tests, TypeScript, production build, all four Wrangler dry-runs, production dependency audits, and available local Chrome/Chromium suites. No GitHub Actions or deployment is run.

## Production-readiness boundary

Passing 9B means the source is ready for human review and a later explicitly approved deployment/configuration plan. It does not mean the feature is live. Production remains inert because no production flag, trusted workload policy, secret, binding, route policy, or Access configuration is changed or enabled.
