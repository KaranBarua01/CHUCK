# MI-07 manual shared evidence library — local source only

24 October 2026, Asia/Calcutta. Implemented on `codex/mi-07-shared-evidence-20261023`; NOT DEPLOYED. No production operations or flag/config changes were performed.

The existing Data Engine owns strict manual source publication and the existing R2 archive. No fetcher, AI call, D1 runtime or new resource is introduced. `externalEvidence.js` validates actual `CHUCK_EXTERNAL_SOURCE/v1` records and wraps them in immutable source/manifest/excerpt envelopes. Heads publish with conditional creates/ETag CAS; signed actor-scoped receipts recover exact retries after partial failures. Unpublished preparations never become approved evidence.

Submit creates a pending source revision. A different authorized person must approve it. Reviews, source edits, temporary inaccessibility and rights cutoff produce new immutable revisions. All observations stay unverified. Unknown rights permit metadata-only retention; restricted/prohibited records cannot be approved. Raw URL reachability proves no reuse permission. Exact approved HTTPS publisher hosts must be configured server-side; the application never retrieves their URLs.

Validated scopes are company_internal and client_private:bremer. Every operation needs the exact capability in that scope. A company case depending on Bremer evidence requires BOTH current read grants. Cases reuse `workspaceCases.js`, its MI-06 event/review contracts and its CAS/idempotency store. Legacy Bremer exports stay scoped and cannot read company cases. Source head snapshots are rechecked before derived response/publication; revocation suppresses case/detail/history/directory content.

New exact backend routes under `/v1/lynx/shared/`: sources, source, source-history, source-submit, source-review, cases, case, case-events, case-create, event-record, review-record, workspace-search. All use POST JSON with bounded streamed input. The verified LYNX gateway alone constructs actor subject/grants/policy headers. Read/write tokens remain distinct. New flags `CHUCK_SHARED_READ_ENABLED` and `CHUCK_SHARED_WRITE_ENABLED` default OFF and were not added to production configuration.

R2 source partition: `workspace/mi07/company_internal/sources/` or `workspace/mi07/client_private/bremer/sources/`; case partition: `workspace/v1/company_internal/` or existing `workspace/v1/bremer/`. URLs/questions/raw actor emails never form keys. The source manifest extends v1 with origin grouping, event time, retention/availability, reviewer identity and immutable history. Source content hashes pin canonical manually captured content; revision hashes bind the complete envelope. Syndicated records share a normalized original URL origin group; human review owns the attribution assertion.

Limits: 50 sources/scope; ordinary revision limit49, terminal rights cutoff50; ordinary preparations5,050, total5,100 with one emergency slot/source. A pending terminal reservation preserves its exact key and blocks new ordinary commands. No automatic cleanup/deletion is added. Lost terminal keys/orphans require separately authorized reconciliation. A request wrapper permits at most400 actual R2 operations and memoizes only immutable revision/event bytes for that request. Mutable heads and permissions are revalidated. Large requests fail closed/capped; use smaller bounded pages.

Receipts/history use the existing server write credential for HMAC verification. Before any future credential rotation, owners must define a retained verification-key or deliberate migration procedure; replacing that secret alone would prevent verification of historical records. This change does not rotate it.

Index approval is pending: workspace-search returns `INDEX_UNAVAILABLE`, coverage `bounded_r2`. No table or SQL migration was created. The migration decision/runbook is in MI07-INDEX-MIGRATION-ROLLBACK.md. Actual Workers CPU and account-wide billing were not measured; a $5 bill cannot be guaranteed by record caps.

Local verification includes negative authorization, immutable/tamper/history, CAS races, bounded preparations, terminal emergency exhaustion, revoked mixed dependencies, actual local workerd/R2, two real Worker handlers, existing regressions and synthetic browsers. Full evidence/changed-file manifest is in the delivery's STEP7_REPORT.md.

Release gates: approved publishers/reuse retention; named analyst/independent reviewer/revoker; reviewed Access application and explicit scope policy; signing-key rotation/recovery policy; source/live parity and budget review; explicit deployment and later flag activation; private business acceptance. No such approval is inferred from this local implementation.

Rollback design: disable only new shared write flags, retain rights controls and permitted history. Leave legacy MI reads alone. Use an explicitly approved prior Worker version if needed; do not delete sources, drop tables or rewrite case history. No rollback/deployment was performed here.
