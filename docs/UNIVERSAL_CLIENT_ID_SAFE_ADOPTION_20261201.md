# Universal Client ID — staged adoption (1 December 2026 IST)

## Production alias repair
Three approved exact aliases inserted with collision/assignment preflight: Astro → 2005, Frey & Wiess → 2001, Frey and Weiss Precision Machining → 2001. Verified 275 November booked-date eligible QBOs unchanged; unresolved COE 10→0, Bivash 76→84, Steve 0→2. No source records or assignments edited. Immutable alias registry, not a destructive data rewrite.

## Independent read migration
COE dashboard groups the existing canonical Client ID evidence, preserving its achievement-date, approval, test exclusions and unique current active Account→COE gate. Live per-row comparison across 956 eligible achievement-date records: zero identity differences; two unresolved across all dates. November 274 dashboard-eligible vs 275 booked-date EOD-eligible; keep the existing different eligibility policies. No new schema dependency. No separate alias fetch; query retains achievement-date index. Row-read cost must be measured before claiming savings.

## Staged future recording
Do not apply the SQL migration automatically. Two nullable system-owned snapshot fields and a new insert-only trigger capture unique active client IDs using the existing registry. No changes to historical rows or source labels, existing views, QFR explicit-column upsert, approvals, permissions, or third QBO table. Shadow view preserves frozen historical evidence and flags source-key drift. Older archives stay unresolved/derived rather than inventing recorded identity; complete new archives preserve the ID. 

## Mandatory release gates
1. Validate and deploy LYNX PR #158 storage compatibility first, while the old schema remains live. Admin preflight rejects unrecognized columns; never apply DDL before this release.
2. Independent COE read change may deploy after full candidate and exact-main Data Engine checks and fresh parity.
3. Before additive DDL: validate schema and recovery bookmark, archive roundtrip, all existing triggers with a representative isolated D1 copy. No production dummy booking. Existing rows must remain identical.
4. Compare genuine new Slack/QFR recorded IDs and shadow/live outputs. Investigate drift, require no unexplained differences. Only then review a separate cutover of canonical views and remaining SDR/ATL/PM consumers. No identity-based authorization expansion.
5. Unresolved historical labels stay in evidence review; no fuzzy merge or invented SDR assignment.

Rollback: previous Worker version for runtime code; separately drop capture trigger and shadow view, retain nullable fields and recorded evidence. Never restore the whole live database over concurrent operations or delete alias approvals.
