# Stage 3 final verification — 2026-11-20

## Evidence quality and cutover

Live D1 verification found employee and client ACTIVE/identity parity mismatches = **0** and operational QBO count = canonical daily QBO count = **2063** (at audit). Those facts are NOT equivalent to full ownership, authorization or historic QBO evidence parity. Historical QBO evidence still included 361 records without canonical client_id; protected QFR and QBO remain authoritative as previously configured.

## 39 pending exceptions, four evidence classes

- **14** original nonidentity sentinels: 11 APM `0` and 3 COE `#N/A`. These are not user IDs, therefore canonical ownership slots stay unassigned. The original evidence is retained.
- **16** APM references use the same legacy Slack-looking ID not present in `user_registry`. Slack's live user-profile lookup reported `user_not_found`. No replacement identity is verified. **Human owner decision is still required**; do not guess from names or transfer accounts automatically.
- **8** rows (four ATL self references reported under two exception categories) are legacy ATL compatibility projections, not real SDR→ATL reporting lines. Confirmed against existing `org_people.role='ATL'` and source = ATL member ID. Keep them out of authoritative reporting relations.
- **1** row uses a non-SDR operating role in legacy SDR compatibility data. Do not treat it as an actual SDR user or grant SDR scope; source role stays unchanged.

`shared/data-access/stage3ExceptionEvidence.mjs` is evidence-only. The read-only summary in `getCanonicalStage3ExceptionEvidence` does not approve, modify or close any exception; user IDs are not returned in the summary. No protected table or permission is changed. Separating **evidence disposition** from **human review status** avoids falsely reducing the 39 pending review records.

## Data Engine safe read cutover

A shared `organizationReadSource` contract now permits canonical **employee display** reads when its existing flag is enabled, but forces employee authorization, client ownership and SDR compatibility to remain grounded in their operational sources. Data Engine's production flag stays **false**. The original Cleaner/QBO workflow behavior and table authority are unchanged. The shared contract guards against inadvertently interpreting canonical observations as grants.

## Historical backup restoration

52 rows of the unmodified `account_team_mapping_atl_backup_20261111` table were snapshotted to a private, versioned SQL export in this repository. SHA-256 over deterministic ordered JSON rows: `2a7621d2191671402da8f7ada3fd2f27390595c76ddc71a00c1e1b6496a1f06e`. A Node in-memory SQLite restore regression test checks all 52 rows match this source digest. **This does not authorize deletion**: Stage 4 still requires external-consumer confirmation and retention approval.

## Stage 3 closure conditions

1. All four production Workers continue to pass protected Cleaner/QBO/ATL/PM/SAGI tests.
2. No managed Worker references a retired candidate admin table (previously verified across 27 Workers); SQL views, foreign keys, triggers and third-party clients must be checked before Stage 4.
3. 16 unresolved APM owner references need a real verified identity or explicit owner-unassigned/retirement decision. Do not silently mark the 39 issues resolved; none of the source `review_status` values are changed here.
4. Stage 4 remains the only stage allowed to physically delete application tables. The original 14 and the immutable `mapping_audit_log` remain protected.

**Accurate status:** Stage 3 administrative-code migration deployed; additional read-only reporting contract and evidence/backup verification implemented. Full *canonical authoritative ownership cutover* is **not certified** without authorized resolution of the 16 repeated APM references. Do not conflate historical QBO client evidence with a mandatory conversion of protected QBO records.
