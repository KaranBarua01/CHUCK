# CHUCK × LYNX Operations

**Status: development draft — not an approved production runbook.** This document describes the local MI-10 implementation and safe operator boundaries. It does not assert that a Cloudflare Worker, binding, Access policy, secret, R2 bucket, D1 database, queue, cron job, or feature flag is live or correctly configured.

## Operating boundaries

- Data Engine remains authoritative for source rights, signed records, revisions, processing, and publication.
- LYNX is the user-facing boundary. Private reads require a verified Cloudflare Access identity, a matching versioned actor policy, and the existing server-side CHUCK binding.
- The new Overview reads only the actor-authorized `client_private:bremer` case scope through the existing R2-backed case/event read service. It does not use offline demo objects, a global search, or an indexed D1 projection.
- Overview scans are bounded to 50 case records, up to 50 events per current case, and the existing shared R2 request-work ceiling of 400 operations. Stale or incomplete records and work-limit exhaustion make the result `partial`; a partial value is not a complete total.
- Event counts use immutable `recordedAt` in a half-open UTC period `[start, end)`. Case and review-state counts are labeled as a current snapshot, not activity during that period.
- Decision, action, and outcome events are human reports. The current event service does not independently verify outcomes; the Overview reports verified outcomes as unavailable, never as zero or as sales.
- Overview requests are read-only and `private, no-store`. The browser does not persist the returned private aggregate. Hidden-page and pagehide events clear the Overview state; a new explicit read is required to show it again.
- MI automatic collection, scheduled work, writes, and queue dispatch remain separately gated. Do not enable a flag as part of this runbook.

## Routine operator checks

1. Confirm the current release commit and the approved environment before any operational action. Do not infer deployed source from a local branch or a green build.
2. Verify Cloudflare Access issuer, audience, actor policy, client scope, Worker bindings, and separate read/write credentials through the authorized owner process. Never copy credentials into logs, tickets, screenshots, or browser code.
3. Use the authorized Overview read only when there is a specific operator need. Check `current` versus `partial`, the UTC period, `current_snapshot` versus `recorded_at_in_period`, and the reliability note before interpreting a value.
4. If the read is denied, stale, unavailable, or partial, do not use a previous screen or an offline sample as a fallback. Resolve authorization or data integrity through the responsible owner.
5. Keep scheduled collection and dispatch paused unless separately approved, measured, and enabled through the documented release controls.

## Incident response (local procedure; owner assignment pending)

| Signal | Immediate safe action | Recovery authority / evidence |
|---|---|---|
| Access/JWT/policy denial or expired session | Stop private reads and writes; clear the affected view; do not bypass Access. | Access administrator confirms issuer, audience, and current grants; rerun an unauthorized-reader negative test. |
| Source or assessment becomes stale/revoked | Treat affected case and derived data as unavailable; do not copy cached text or reuse stale counts. | Source-rights reviewer restores/revokes rights; analyst revalidates the changed source and assessment. |
| Overview is `partial` or unavailable | Do not describe partial values as totals. Keep discretionary processing disabled. | Data Engine maintainer inspects sanitized failure state and authorized R2 manifests; re-read only after repair. |
| R2 hash/head integrity error | Quarantine affected record/view; preserve immutable evidence and receipts; do not rewrite or delete objects manually. | Data Engine maintainer follows a separately approved repair/restore procedure and records the before/after hashes. |
| Queue redelivery or unknown dispatch outcome | Pause new admissions; retain queue receipts; do not blindly rerun an ambiguous operation. | Operator reconciles the signed dispatch status with the pinned target and ledger before any explicit retry. |
| Unexpected Cloudflare usage or spend | Pause optional MI admissions/refresh first; preserve evidence and unrelated essential functions. | Billing owner checks account-wide usage and approves any change to quotas or workload. |
| LYNX shared-shell regression | Stop the release; preserve the known-good version reference; do not change unrelated routes or bindings. | LYNX maintainer verifies Domain Engine, SDR/CQI, static assets, and CHUCK bindings before an approved rollback. |
| Deletion or rights-withdrawal request | Do not perform blanket cleanup. Restrict affected derived views while scope is assessed. | Legal/source-rights owner authorizes a record-specific retention, tombstone, revocation, or deletion action. |

## Rollback principles

- Pause new work or the narrowly affected feature before considering a code rollback.
- Use only a recorded, reviewed Worker version and an owner-approved procedure.
- Preserve signed source, event, and dispatch history unless a separately authorized lawful deletion requires otherwise.
- Do not delete a D1 database, R2 bucket, queue, or broad prefix as a normal rollback.
- Verify unrelated CHUCK conversations, Domain Engine, SDR/CQI, and LYNX routes after a rollback.

## Ownership still required

The account/budget owner, CHUCK Data Engine maintainer, LYNX shared-Worker maintainer, Access administrator, source-rights reviewer, capability/rulebook approver, incident owner, and backup/restore owner must be named and accept their responsibilities before any live operational sign-off. Their names, contact details, account identifiers, and production secrets are intentionally not invented or recorded here.

## Source architecture and operator navigation

| Component | Responsibility and existing boundary |
|---|---|
| LYNX | Shared UI/Worker; five areas are Overview, Internal Intelligence, External Intelligence, What It Means to Us, Evidence & Review. Existing `CHUCK_DATA_ENGINE`, `DOMAIN_ENGINE`, `CQI_ECHO`, `ASSETS` bindings are preserved. |
| Data Engine | Authoritative case/source/assessment/job/dispatch records. Private archive uses `CHUCK_CB_ARCHIVE`; existing D1 bindings include `CHUCK_INTEL_DB`, `CHUCK_DATA_DB`, `COE_CLEANER_DB`. MI10 adds no D1 index or schema. |
| Client Intelligence | Existing deterministic connected/strategy engines. It supplies computation, not actor authority or independently verified business outcomes. |
| Automation | Existing queue consumer relays opaque approved dispatch IDs to Data Engine; delivery itself grants no authority. Existing unrelated collection/cleanup behavior remains separately owned. |

Overview uses explicit `POST /api/mi-private/overview`, forwarded server-side to `/v1/lynx/bremer/workspace/overview`. Browser input accepts only optional `periodStart`/`periodEnd`; actor and scope are server-owned. Private case reads use the existing `/api/mi-private/cases`, `/case`, `/case-events` routes. Source-rights and assessment navigation remain in the existing External Intelligence and Evidence & Review panels; do not expose internal recovery modules as public endpoints.

Access JWT signature/issuer/audience/expiry and versioned actor policy are checked on each guarded LYNX read. Read and write service credentials are distinct. Shared source/case workflows require their own scope grants; possession of a queue message, URL or browser role field is insufficient. Employee departure follows Access administrator revocation, not a browser-only role edit.

R2 authoritative families include workspace case heads/revisions/events/receipts, external source revisions/rights, strategy/connected outputs and MI09 workload ledgers. Use sanitized IDs and current hashes from an authorized detail/receipt view; do not paste full object bodies, private URLs, emails or tokens into incident records. Case event IDs, immutable case history and source/assessment reference hashes prove provenance; Overview deliberately exposes none of these individual record details.

Checked-in `CHUCK_LYNX_READ_ENABLED`, private LYNX reads and intelligence processing remain false; workspace writes, shared writes, selective/connected/generic dispatch and scheduling gates remain false or absent. Absence denies optional work. See `MI09C3-FLAGS-RECOVERY-ROLLBACK.txt` for exact flag distinctions. `keep_vars` does not prove live flags are off; dashboard/runtime parity must be owner-reviewed. No flag activation is part of this runbook.

## Interpreting and recovering state

- Current means validated for this read, not permanently fresh. Stale means a version/dependency mismatch; insufficient means missing facts in an otherwise accessible assessment; revoked means current rights prohibit use; pending/blocked/unknown processing is a separate work state. Never promote one state to another for display convenience.
- A stale/revoked history or changed case revision during Overview scanning removes that case from snapshot and event aggregates. Work-limit exhaustion leaves a consistently counted validated case subset and explicitly partial event coverage. Complete pagination is required before a case's events enter period counts.
- Overview is enforced read-only at the archive boundary, including `put` and `delete`. Its event-period cutoff is fixed at request admission; computation timestamp is taken after record reads. No snapshot is claimed to be atomic.
- Pause new discretionary admissions through an owner-authorized narrow gate change or the exact reviewer pause control; preserve existing queue history. Inspect status first. Restart/resume only against the current signed revision after rights, policy, quota and lease validation. Cron owns only its existing eligible connected tickets; manual/batch tickets are never silently scheduled.
- Exact retry must use the same actor-bound idempotency key and identical payload. A changed payload conflicts. If a head committed but receipt finalization failed, replay returns the accepted identity; if a head never committed, preparations are excluded. Unknown running work requires supported explicit reconciliation, never a new idempotency key or forced lease takeover.
- Existing bounded APIs include selective-batch and connected-dispatch reconciliation, generic approved-dispatch reconciliation and admission/job recovery inspection. They reuse current signed pins, current authorization and immutable history. There is no blanket MI10 repair endpoint and no automatic corrupt-head rewrite. Unprovable repair remains quarantined for the maintainer.
- Indexed search is not used by MI10. Existing D1 meeting metadata is not authority to publish stale evidence. If an owner later approves a shared index, its reconciler/restore needs a separate scoped implementation and acceptance; this document does not invent a working rebuild.

## Missing operational telemetry and incident escalation

The Overview displays account usage, live queue/schedule/incident state and operational approval as unavailable. It cannot promise a $5 invoice limit. Before optional work, the billing owner must record account-wide requests/CPU, D1 rows, R2 bytes/operations, queue deliveries/retries and logging costs, including unrelated workloads. Missing telemetry keeps discretionary expansion on HOLD; published authorized reads and security/rights checks remain independent of that decision.

An Access expiry or reviewer removal stops guarded reads/writes and clears private UI on denial; require a newly approved session before reuse. A rights withdrawal suppresses source and derived views; restoration requires current rights and version-aware reassessment. Correction creates a new immutable version; deletion requires separately authorized legal/retention handling. Never repurpose existing retention flags as a source-deletion schedule.

For an R2 hash/head incident, preserve accepted receipts and a sanitized hash/status manifest; stop affected views and obtain a record-specific recovery decision. For queue replay/backlog, preserve opaque tickets and reconcile the last proven checkpoint before retry. For a cost incident, pause only discretionary MI work first. For a shared LYNX regression, preserve the approved full Worker/asset/config version and require a maintainer-approved compatibility rollback. Public source crawling, mass reingestion, bucket/D1 purges and forced lease reclaim are never normal recovery.

The incident record must identify the approved operator and owner, timestamp, affected sanitized IDs/version hashes, last proven checkpoint, status/uncertainty, chosen safe pause, recovery authorization, negative-test evidence and closure reviewer. Until named owners/contact/escalation channels are supplied, escalation is blocked at owner assignment; no contact or approval is invented.

See `MI10-RECOVERY-DRILLS.txt` for executed disposable-fixture evidence and the still-open independent backup/restore and real Worker rollback drills. Changing grants, publisher allowlists, retention policy, bindings, production versions, feature gates or pilot audience requires the appropriate owner and explicit authorization.

## Readiness continuation — 2026-10-29

Generic dispatch reservations now apply to direct manual/batch advances as well as queue admission. A paused ticket is not permission to bypass the reservation through another route. Trusted owner context is process-local; neither a dispatch ID nor browser options establish ownership. Downstream writes recheck the signed reservation.

Explicit reconciliation uses a proved historical batch receipt or an actor-bound manual running receipt plus a suffix-only path. It may settle an already accepted checkpoint without invoking processing. Queue completion is distinct from the target's completed/paused/blocked state and from human outcome verification. Unsupported/ambiguous work remains unresolved; a reviewer cannot force a fresh run through suffix-only recovery.

Connected refresh checks the current graph hash and originating graph job during invalidation and publication, including zero-case and prepared-recovery paths. Changed current dependencies fail closed. A historical status receipt alone is not an independent live source-freshness report.

The expanded integrated restore test copies a fictional source/graph/assessment/rights/case dataset into independent local stores, checks the signing key separately from the backup, denies a wrong key and confirms revocation is still enforced. The actual R2 approved-dispatch drill separately tests storage semantics. Protected production backup custody, signing-key rotation, real Worker rollback and owner-operated disaster recovery still require approval and execution.

LYNX no longer installs the unnecessary shadcn CLI dependency chain. Its exact stylesheet is retained under `src/styles/vendor` with the MIT license; generated components and theme behavior are preserved. Both lockfiles audit clean and the declared pnpm 12.3.4 frozen install/build passes. Do not reintroduce the CLI automatically as an application dependency when editing components.
