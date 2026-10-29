# CHUCK × LYNX MI09B Manual Selective Refresh

Status: local source complete; not deployed. All gates remain absent/off in Wrangler.

MI09B lets an authorized reviewer preview and manually execute deterministic extraction for one exact, already-archived Bremer source revision. It does not fetch Slack, enqueue work, schedule work, replace graphs, reassess cases, or expose raw evidence.

## Contract

LYNX exposes `POST /api/mi-refresh/{preview,start,advance,pause,resume,status}` plus `GET /api/mi-refresh/csrf`. CHUCK accepts the corresponding internal `refresh-*` routes under `/v1/lynx/bremer/workspace/`. Unknown paths and fields fail closed. Mutations require the independent refresh gate, existing workspace-write gate, Access reviewer policy, same-origin request, signed double-submit CSRF token, and a distinct CHUCK write capability.

LYNX enforces request and upstream-response limits as streamed UTF-8 byte counts (16 KiB and 512 KiB respectively for refresh routes; 4 KiB and 10 KiB for case writes). Oversized streams are cancelled before parsing or projection.

Preview verifies the exact archive hash/version and quota head without writes, then issues a ten-minute HMAC-signed, actor-bound receipt. LYNX wraps that receipt as an opaque `previewToken`; actor identity is not projected into browser data. Start derives request/work/job identifiers server-side. It first inspects any existing admission claim or receipt so an exact crash retry can recover across UTC rollover; only a new admission enforces receipt expiry, matching UTC day, quota revision, and current source.

## Execution ordering

The separate signed manual ledger records `ready → running → output_committed → completed`. Success is ordered: acquire lease, checkpoint running, process deterministic archive, recheck source, commit safe processor receipt, release lease, checkpoint succeeded, record completed. Pause and failure first persist intent, then release the lease, update the Step 9A checkpoint, and finish the manual suffix. Exact idempotency keys recover interrupted suffixes. A terminal result is never recorded while the lease is active.

Failures are classified as transient pause, stale source, permanent operator review, or retry exhaustion/quarantine. Storage keys, raw evidence, actor details, signatures, tokens, internal exceptions, and full audit histories are excluded from LYNX/browser projections. Reported processor output remains a processing receipt; it does not change the separate human verification status of evidence or outcomes.

## Gates and rollback

`MI_WORKSPACE_REFRESH_ENABLED`, `MI_WORKSPACE_WRITE_ENABLED`, and CHUCK `MI_EXTRACTION_ENABLED` are independent and default off. Either global collection flag being true blocks the workflow. Rollback is to keep/remove the refresh gate while preserving admission, job, lease, and manual audit objects. No database migration or destructive cleanup is required.

An interrupted active lease is deliberately not force-reclaimed: the current R2 contract has no atomic cross-object execution fence. Only the original exact command may recover it; otherwise an operator must investigate. This safety limit prevents concurrent output publication.

## Monitoring and non-goals

Monitor disabled/unauthorized/stale/unavailable classifications, quota use, active lease age, paused/quarantined jobs, and exact-retry recovery. MI09B adds no Worker, database, bucket, queue, cron, binding, dependency, paid API, automatic page-load request, polling, or automatic retry.

## Step 9C-3 queue dispatch

The connected-refresh path remains separate. Step 9C-3 also supports queueing exactly one already-approved manual-refresh command or one existing selective-batch advance through the existing `chuck-request-pipeline` consumer and Data Engine service binding. The queue contains only a schema, opaque dispatch ID and matching request ID; it does not contain source evidence or authorization tokens. Manual and batch targets keep their existing signed ledgers, revisions, source checks, quota, leases and idempotency behavior.

Generic dispatch admission requires `MI09C_QUEUE_DISPATCH_ENABLED=true`; selective batch additionally requires `MI09C_SELECTIVE_BATCH_ENABLED=true`. Both are absent/off in delivered configuration. The existing cron gate applies only to the connected-refresh scan; generic manual/batch commands are never scanned or scheduled. A reviewer explicitly queues each command. A signed R2 ticket pins one target, target revision, exact idempotency key and operational-policy hash. A target reservation prevents parallel commands. Retries are capped at four; explicit pause/resume is limited to queued or retry-wait work. A durable running claim is never stolen: its status is `outcome_unknown` until an explicit, safe reconciliation is possible.

Generic dispatch policy requires `source.review` plus the requested `dispatch.approve`, `dispatch.execute`, or `dispatch.control` permission. Unlike connected refresh, manual/batch dispatch does not require `assessment.run`. Ticket status is sanitized and distinguishes queue completion from the target phase. An ambiguous outcome is not success, and a processor receipt remains unverified until a human review records verification. No generic dispatch flag, schedule, queue, Worker, database or bucket is enabled or added by this implementation.
