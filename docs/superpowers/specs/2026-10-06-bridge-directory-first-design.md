# Bridge Directory-First Routing Design

Date: 2026-10-06

## Goal
Use email_directory_grid as the primary router for Bridge-to-COE_MASTER so Bridge stops scanning COE_MASTER, Email_NA_DB, Contact_NA_DB, and QBO_NA_DB by email for every batch.

## Target flow
1. Normalize and dedupe Bridge emails.
2. Hash emails locally with the existing SHA-256 scheme.
3. Read the required email_directory_grid pages.
4. Route by directory location:
   - CM -> read only the referenced COE_MASTER IDs.
   - END -> read only the referenced Email_NA_DB IDs.
   - CND -> read only the referenced Contact_NA_DB IDs.
   - QND -> read only the referenced QBO_NA_DB IDs.
   - no directory entry -> treat as a new Master candidate after directory integrity is verified.
5. Merge Bridge plus routed NA/QBO state into one Master row.
6. Promote the directory location to CM.
7. Reconcile old NA locations.
8. Finalize the processed Bridge source rows.

## Safety
- Keep one normalized email = one Master row.
- Keep existing appearance/status/QBO behavior.
- Keep stale-directory checks fail-closed.
- Do not fall back to full-table email scans when a directory reference is stale.
- Preserve retry/idempotency across PREPARE, MASTER, DIRECTORY, and FINALIZE.
- Verify directory integrity before production cutover.

## Existing code to reuse
The engine already has loadMasterFromDirectory() and loadNaMapFromDirectory(). PREPARE should use these instead of the routine loadMasterByEmails() and loadNaMapByEmails() path.

## Scope
This change does not remove COE_MASTER indexes. Index cleanup is a separate later optimization.

## Verification
Tests must cover CM, END, CND, QND, combined NA locations, no directory entry, unchanged existing Master, changed existing Master, stale directory references, retries, and directory promotion ordering.

Rollout is controlled: tests first, directory integrity check, small batch, then a 10k benchmark against the current read/write/runtime baseline.
