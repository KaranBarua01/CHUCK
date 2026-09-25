# Chuck 3.9.99.5 — Two-Worker Migration

## Final architecture

```text
Slack
  -> chuck-automation
       - Slack ingress/interactions
       - conversation + QFR/QBO + meetings + reporting
       - Cleaner file transformation/review
       - auth and orchestration
       - DATA_ENGINE service binding
            -> chuck-data-engine
                 - Cleaner removal database lookups
                 - DB_Upsert previews/commit dispatch
                 - Outreach previews/batches
                 - Bridge -> COE_MASTER
                 - COE_Reuse database stage
                 - COE cleaner D1 append/dedupe
                 - COE_CLEANER_PIPELINE consumer
                 - COE_CLEANER_DB + CHUCK_DATA_DB
```

## Deployment order

1. In Slack, pause Cleaner before deployment: `pause the cleaning`.
2. Make sure no Cleaner/COE database job is actively processing.
3. On **chuck-data-engine**, add/copy the secret `SLACK_BOT_TOKEN` from chuck-automation. Do not remove it from chuck-automation.
4. Deploy **Chuck-Data-Engine-3.9.99.5-TWO-WORKER.zip** first.
5. Deploy **Chuck-Automation-3.9.99.5-TWO-WORKER.zip** second.
6. Confirm the existing Service Binding is `DATA_ENGINE -> chuck-data-engine` (the automation ZIP also declares it in `wrangler.jsonc`).
7. Delete the old/moved Dashboard variables listed below from **chuck-automation**.
8. Resume Cleaner: `Resume Cleaning`.

The downstream Worker is intentionally configured with `workers_dev: false`; it is designed to be reached internally through the Service Binding rather than as a public API.

## What the automation ZIP removes

From `chuck-automation` configuration:

- D1 binding `COE_CLEANER_DB`
- Queue producer/consumer binding `COE_CLEANER_PIPELINE`
- Six legacy Bridge.xlsx text variables:
  - `BRIDGE_ENABLED`
  - `BRIDGE_SITE_ID`
  - `BRIDGE_FILE_PATH`
  - `BRIDGE_CONTACT_TABLE`
  - `BRIDGE_WORKBOOK_INFO_TABLE`
  - `BRIDGE_BATCH_SIZE`

The automation package now has 35 explicit text variables in `wrangler.jsonc`, down from 41 in the 3.9.99.5 source package. It keeps `CHUCK_DATA_DB` because QFR/QBO/mapping/organization logic still uses it.

## Dashboard-only variables to delete from chuck-automation

These CAR variables are not referenced anywhere in the current 3.9.99.5 source and can be deleted from `chuck-automation`:

- `CAR_BATCH_SIZE`
- `CAR_DESTINATION_TABLE`
- `CAR_ENABLED`
- `CAR_FILE_PATH`
- `CAR_REQUESTER_MAPPING_TABLE`
- `CAR_RETRY_TTL_SECONDS`
- `CAR_SITE_ID`
- `CAR_TEST_ENABLED`
- `CAR_TEST_TABLE`
- `CAR_WORKBOOK_LINKS_TABLE`
- `MS_CAR_DELEGATED_SCOPES`

These COE/Cleaner tuning variables are no longer needed on `chuck-automation`. The data engine has the same defaults in code, so delete them from automation if present:

- `COE_DATA_WRITE_WARNING` (default 40000)
- `COE_DATA_WRITE_HARD_LIMIT` (default 50000)
- `COE_DATA_MAX_ROWS` (default 10000)
- `COE_DATA_BATCH_SIZE` (default 1000)
- `COE_DATA_LOOKUP_CHUNK` (default 80)
- `COE_DATA_READ_WARNING` (default 3000000)
- `COE_DATA_READ_HIGH_WARNING` (default 3500000)
- `COE_DATA_READ_CEILING` (default 4000000)

If any of these optional overrides currently have a custom value, copy the value to `chuck-data-engine` first and then delete it from `chuck-automation`:

- `COE_DATA_AUDIT_USER_ID`
- `COE_UNUSABLE_CALL_OUTCOMES`
- `CLEANER_D1_APPEND_BATCH_SIZE`
- `CLEANER_D1_DEDUPE_BATCH_SIZE`
- `CLEANER_D1_MESSAGE_RETRY_LIMIT`

## Keep on chuck-automation

Do not delete:

- `SLACK_BOT_TOKEN`
- `SLACK_SIGNING_SECRET`
- Microsoft/QFR credentials and QFR variables
- Google credentials/Drive variables
- `CHUCK_DATA_DB`
- `CHUCK_CACHE`
- `CONVERSATION_STATE`
- Workers AI binding `AI`
- `CHUCK_REQUEST_PIPELINE`
- Cleaner timezone variables and `CLEANER_NEW_SHEET_CHANNEL_ID`
- `CHUCK_ADMIN_PASSWORD`

## chuck-data-engine requirements

Already declared in the engine ZIP:

- `COE_CLEANER_DB -> coecleanerdb`
- `CHUCK_DATA_DB -> injcoedb`
- `COE_CLEANER_PIPELINE -> chuck-cleaner-d1-pipeline` producer + consumer

Must be present as a secret on the engine:

- `SLACK_BOT_TOKEN`

No Microsoft, Google, AI, KV, Durable Object, Slack signing secret, or request-pipeline binding is required by the data engine.

## Rollback

If the split deployment fails, redeploy the original `Chuck-3.9.99.5-CURRENT-CLEAN.zip`. Its original Wrangler configuration restores the single-Worker D1/queue architecture. The old CAR variables are not required by the current 3.9.99.5 source.
