# Chuck 3.9.99.8 — Bridge to COE Master Daily Sync

Base: 3.9.99.7 automation / 3.9.99.5 data-engine data path.

## Bridge → COE_MASTER changes

- Enforces a shared maximum of 10,000 Bridge source rows per UTC daily job window.
- Keeps Bridge rows intact after synchronization; Bridge remains the reusable research store.
- Uses a lightweight cursor table instead of writing a sync flag to every Bridge row.
- Processes source rows in batches of at most 1,000.
- Consolidates duplicate normalized `email_id` values inside each batch before Master writes.
- Uses the existing normalized COE_MASTER email index for candidate-only matching.
- Loads COE_MASTER schema once per batch instead of once per new contact.
- Loads Email_NA_DB and Contact_NA_DB in batch lookups instead of per-contact queries.
- Existing Master records only receive approved merge fields (tags/appearances and newer NA outreach evidence).
- New Master records receive only columns actually present in the live COE_MASTER schema.
- Bridge does not blank Master-only `email_delivery` or `call_outcome`.
- Workbook-scoped Bridge_To_COE_Master runs are disabled to prevent cursor gaps.
- Prevents overlapping Bridge_To_COE_Master jobs.
- Adds self-bootstrapping `coe_bridge_master_sync_state` plus an explicit migration.

## Cost controls

- No D1 staging table.
- No 10,000-row Bridge sync-marker update.
- No Bridge-row delete after transfer.
- No full COE_MASTER scan per 1,000-row batch.
- Existing normalized email indexes remain the lookup path.

## Compatibility

- Existing Cleaner, DB_Upsert, COE_Reuse, Outreach_Update, QBO, Slack routing, and two-worker boundaries remain unchanged.
