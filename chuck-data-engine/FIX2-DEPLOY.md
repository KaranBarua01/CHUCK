# Chuck 3.9.99.5 FIX2 — Queue Cleaner + COE Auth Policy

## Changes

### Cleaner CPU split

The heavy Cleaner transformation no longer runs inside `chuck-automation`'s Slack/request-pipeline invocation.

New flow:

1. `chuck-automation` receives RAW + Mapping + settings.
2. It calls `DATA_ENGINE /v1/cleaner/queue-transform`.
3. `chuck-data-engine` puts `CLEANER_TRANSFORM` onto the existing `chuck-cleaner-d1-pipeline`.
4. The queue consumer downloads the Slack files, performs SheetJS cleaning, QBO + Unusable_Contacts filtering, generates XLSX/CSV and uploads the generated files to Slack.
5. `chuck-data-engine` posts a lightweight result message to the existing `chuck-request-pipeline`.
6. `chuck-automation` restores the Cleaner owner-review state and buttons.

No third Worker and no new Queue are required.

### COE data authorization policy

No password:

- `DB_Upsert`
- `COE_Reuse -> Upsert to Bridge`
- `COE_Reuse -> Reuse Data`
- `Bridge_To_COE_Master`

These still show a preview and require an explicit **Apply** click.

Password remains required:

- `Outreach_Update -> Email Outreach`
- `Outreach_Update -> Call Outreach`

Outreach continues to use the existing `CHUCK_ADMIN_PASSWORD` Cloudflare secret.

Mapping Admin / other existing admin-password features are unchanged.

## Deployment order

1. Deploy `chuck-data-engine` FIX2 first.
2. Deploy `chuck-automation` FIX2 second.
3. Do not delete either Queue.
4. Confirm `chuck-cleaner-d1-pipeline` consumer remains `chuck-data-engine`.
5. Test Cleaner.
6. Test `COE_Reuse` and confirm the preview button says `Apply` rather than `Authenticate & Apply`.
7. Test Outreach and confirm it still opens the password modal.

## Bindings

`chuck-data-engine` now produces to both:

- `COE_CLEANER_PIPELINE -> chuck-cleaner-d1-pipeline`
- `CHUCK_REQUEST_PIPELINE -> chuck-request-pipeline`

It remains the sole consumer of `chuck-cleaner-d1-pipeline`.

`chuck-automation` remains the consumer of `chuck-request-pipeline`.
