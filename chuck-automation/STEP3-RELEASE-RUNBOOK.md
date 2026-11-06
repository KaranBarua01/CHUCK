# CHUCK Steps 1–3 — release and operations runbook

Release PR: https://github.com/KaranBarua01/CHUCK/pull/64
Worker: `chuck-automation` (not `chuck-data-engine`).

## What the release contains
- Step 1: deterministic Central Time meeting lookups from a completed QFR-to-D1 snapshot.
- Step 2: requester-authorized Slack meeting cards, buttons, choices and a bounded, opt-in semantic fallback.
- Step 3: 28 daily UTC Cron slots representing 3:00 PM–4:30 AM IST, a shared manual/scheduled D1 lease, the existing 40-row QFR UPSERT batching, QFR health and error alerts, audited Workers AI entrypoints, and `ai usage` reports.

## Readiness gates — do NOT deploy before these pass
1. The exact integration commit passes all four `Chuck CI` jobs, including `node scripts/check-ai-audit.mjs` and Step 1–3 tests.
2. **Dependency security:** the latest `npm ci` job reports four high-severity advisories. Run `npm audit`, identify affected production versus development packages, and either remediate or record a reviewed risk exception before deployment. A green functional CI result does not resolve this warning.
3. In a staging Worker with an **independent staging D1 database** and test Slack bot, verify the same complete workbook with a realistic number of records. The existing 40-row QFR batch process is retained with no new total-record cap. A failed later batch can leave partial writes, so the Meeting Finder must reject incomplete refreshes. An unexpected source decrease below 60% of the last successful count is still blocked.
4. Verify that a manual `qfr refresh` publishes one successful D1 run, and `qfr status` shows a current last-success timestamp. Check that an interrupted refresh is marked Failed, does not become the published run, and makes the finder fail closed if the previous published membership was partially overwritten.
5. Check `Focal Point Kelvin`, a one-match card, multiple-match choice, Call Summary, Full Card and Recording in a permitted personal Slack DM. Verify unauthorized user clicks and failures return no business details.
6. Make a D1 recovery point/backup and record the active Cloudflare version ID before production deployment.
7. Review permissions and security posture of the new `chuck_ai_usage_events` table (metadata only; no prompts or model answers).

## Deploy safely
- The repository includes `.github/workflows/deploy-chuck-production.yml`; it has **only** `workflow_dispatch`, not a push or PR deploy trigger.
- After review, merge PR #64 to `main`, verify the main commit SHA and configure repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
- Configure a protected GitHub Actions `production` environment with required reviewers.
- Manually dispatch **CHUCK manual production deploy** from `main` with `confirm=DEPLOY_CHUCK_PRODUCTION` and the exact verified 40-character `expected_sha`.
- The workflow repeats tests and Wrangler dry-run before deploying only `chuck-automation`. Existing Cloudflare secrets and bindings are preserved through `keep_vars`.
- Do not enable automated refresh immediately: `CHUCK_QFR_SCHEDULED_REFRESH_ENABLED=false` is the committed default. Activate only after manual QFR sync, D1 health and live DM checks pass.

## Runtime settings
- `CHUCK_QFR_SCHEDULED_REFRESH_ENABLED`: false by default; true after acceptance.
- `CHUCK_QFR_MIN_RETAINED_RATIO`: default 0.60; large source drops are rejected for review.
- `CHUCK_QFR_ALERT_CHANNEL_ID`: configure an approved operator channel for refresh failure messages; otherwise failures remain visible in D1 and Worker logs.
- `CHUCK_AI_USAGE_PERSIST_ENABLED`: true by default. First AI call creates a non-destructive `chuck_ai_usage_events` D1 table.
- `CHUCK_AI_INPUT_USD_PER_MILLION` and `CHUCK_AI_OUTPUT_USD_PER_MILLION`: optional **verified** model-specific rates. Do not set guessed rates; cost is displayed as incomplete until both prices and token data are available.
- `CHUCK_DEFAULT_TIMEZONE`: America/Chicago; meeting date is Actual Date, not Booked Date.

## Monitoring and recovery
- `qfr status`: QFR reader counts, last completed D1 run, last failed run, active run, and freshness.
- `qfr refresh`: controlled manual recovery using the same global D1 lease.
- `ai usage`, `ai usage 7d`, `ai cost 30d`: invocation counts and usage by feature category.
- Worker structured logs: `chuck_qfr_refresh`, `chuck_qfr_reconciliation`, `chuck_qfr_refresh_lease`, `chuck_ai_invocation`, `chuck_ai_ledger_write_failed`.
- Transient SharePoint failures do not change the last committed records. The next scheduled 30-minute slot has a distinct run ID and can retry after the previous lease expires.
- If new code fails in production, disable the scheduler flag immediately and roll back to the recorded previous Cloudflare Worker version. A Worker rollback does not roll back D1 data.
- The QFR sync retains historical `qbo_records` rows; the meeting finder only returns records stamped with the latest verified successful run. This internal run marker already existed before the release; users locate records by Response ID. Global historical analytics has a separate retention/data-membership policy and is **not** rewritten by this release.

## Explicit limits
- Focused integration testing of the existing scheduled QFR synchronization and real Slack buttons is required. GitHub CI alone does not prove production latency, secrets, permissions, SharePoint connectivity or Slack API delivery.
- This repository workflow cannot deploy until a user-controlled Cloudflare credential and protected GitHub production environment are available. No API tokens or passwords should be shared in ChatGPT.
