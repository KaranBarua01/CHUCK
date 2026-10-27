# MI09 Activation Matrix and Rollback

## Current MI09A configuration

All new gates are intentionally absent from Wrangler configuration. The runtime treats absent values as false.

| Gate | MI09A value | Capability when true in a later reviewed step | MI09A behavior |
| --- | --- | --- | --- |
| `MI_SOURCE_CAPTURE_ENABLED` | absent / false | Admit source capture | No capture |
| `MI_EXTRACTION_ENABLED` | absent / false | Admit extraction | No extraction |
| `MI_CONNECTED_ENABLED` | absent / false | Admit connected-intelligence work | No connection work |
| `MI_CASE_ASSESSMENT_ENABLED` | absent / false | Admit case assessment | No assessment work |
| `MI_EXTERNAL_REFRESH_ENABLED` | absent / false | Permit bounded external refresh | No HTTP fetch |
| `MI_SCHEDULED_DISPATCH_ENABLED` | absent / false | Permit reviewed schedule dispatch | Preview reports disabled; no dispatch |
| `MI_WORKSPACE_REFRESH_ENABLED` (LYNX) | absent / false | Expose reviewer-controlled manual refresh UI/API | Route returns disabled; zero CHUCK calls |

These gates are independent. Enabling one must never imply another. Admission requires the matching exact-string gate and a separate strict server policy for the same scope and permission-policy revision. The policy cannot be supplied by the browser. Scheduled dispatch remains a preview-only boundary in MI09A even if its gate is true.

## Existing controls retained

- LYNX `MI_PRIVATE_ENABLED` continues to protect the private read gateway.
- CHUCK `CHUCK_LYNX_READ_ENABLED` and the distinct read token continue to protect Data Engine reads.
- Existing workspace write and ingestion gates remain unchanged and off unless already configured by an operator.
- MI09B additionally requires LYNX `MI_WORKSPACE_WRITE_ENABLED`, CHUCK `MI_EXTRACTION_ENABLED`, a strict workload policy, and both global collection flags off. No one gate implies another.
- The existing Data Engine 04:00 UTC maintenance cron is unchanged. MI09A adds no scheduled handler.
- Existing request and cleaner queues are unchanged. MI09A registers no message type and sends no message.

## Emergency disable

Because MI09A performs no work, rollback for the new status surface is to remove the MI09A source revision or keep either existing private read gate false. No data migration is required.

For any later step that introduces execution, disable in this order:

1. Set `MI_SCHEDULED_DISPATCH_ENABLED` false.
2. Set `MI_EXTERNAL_REFRESH_ENABLED` false.
3. Set the operation-specific gate false.
   For MI09B, disable `MI_WORKSPACE_REFRESH_ENABLED` first, then `MI_EXTRACTION_ENABLED`; do not delete signed audit objects.
4. Allow an already committed worker to reach a recorded terminal or paused checkpoint under operator review.
5. Preserve manifests, checkpoints, quota heads, leases, and audit history. Do not delete them as rollback.

Changing a flag is a production configuration action and requires a separate reviewed deployment. This document does not authorize that change.

## Verification after rollback

- scheduled preview reports `scheduled-dispatch-disabled`
- no MI09 queue payload is emitted
- no new quota, manifest, checkpoint, or lease head appears
- existing CHUCK queues and the existing 04:00 UTC maintenance task retain their prior behavior
- existing Domain Engine, SDR Chat, Market Analytics, and Step 1–8 private routes still pass regression checks
