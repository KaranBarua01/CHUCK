# Read-only remote D1 audit — Phase 2 synthetic job

**Database:** `chph2-mi-db` / `MI_DB` (UUID
`0dd4c6e7-98e7-4427-96b4-6e50ccc66618`). No Phase 1 D1 database is
touched. The query is a single bounded **SELECT**, and its reference job is:

`job_95c654b2-9729-4c6a-b042-af0adc27bfef`.

## What it checks

- Exactly one synthetic research job; that job is `cancelled`,
  `cancel_requested=1`, and belongs to `phase2-operator`.
- Exactly one `job_planned` audit and one `job_cancel_requested` audit.
- Zero documents, evidence, and observations in the Phase 2 database.
- No enabled, approved collection sources.
- Exactly one daily job allowance accepted for `2026-10-09`.

The query can detect unexpected rows **now**, but cannot prove causation
from the synthetic job without a pre-run table-count snapshot. The
comprehensive schema constraint and multiuser authorization gates remain
separate.

## Execution design

A one-off guarded GitHub Actions workflow
`.github/workflows/phase2-d1-readonly-audit.yml` runs the tests and then
uses Cloudflare Wrangler D1 `--remote --file` with `--json`. It sends one
SELECT to the **explicit named Phase 2 D1**, only after verifying the
database UUID, binding and disabled flags in the repo config. The
Cloudflare API token stays in GitHub Actions secrets; no new Worker
deployment or variable changes occur. Only numeric counts and state are
printed in GitHub logs, not document contents or credentials.

If the account's existing deployment token lacks D1 read permissions,
this workflow may fail without altering resources. The same SELECT file
can be run manually in Cloudflare D1 Studio for the dedicated database
without granting new API privileges. Do not re-enable the research
creation window.

## Independent GitHub check attempt — no conclusion on D1 data

The guarded read-only GitHub Actions run
https://github.com/KaranBarua01/CHUCK/actions/runs/37922700436
finished **failure** on the remote `wrangler d1 execute --remote --json`
step. The SQL safety guard and all 51 unit/integration tests passed; remote
D1 did not return a machine-verified row, and the downstream result checker
was skipped. The runner captured command output in a temporary file, so
GitHub logs only show exit code 1, not a definitive cause. **Do not claim
the live database audit passed.**

The separate no-deployment source validation at
https://github.com/KaranBarua01/CHUCK/actions/runs/37922700307
passed. There were no Phase 1 or Cloudflare Worker changes.

## Manual read-only verification — use the existing Cloudflare dashboard

1. Open Cloudflare Dashboard -> **Storage & Databases** -> **D1**.
2. Select exactly `chph2-mi-db` (not any Phase 1 database).
3. Open **Console**, then open `db/queries/0001_live_acceptance_readonly.sql`
   in this GitHub branch and copy its one complete `SELECT`.
4. Execute it in the D1 SQL console. Do **not** run migrations, scripts,
   `INSERT`, `UPDATE`, `DELETE`, or schema changes.
5. The query returns one row if the synthetic job exists. Verify:
   `state=cancelled`, `cancel_requested=1`, `audit_events=2`,
   `planning_audits=1`, `cancellation_audits=1`, `job_evidence=0`,
   `job_observations=0`, `approved_sources=0`.
   Database-wide documents, evidence and observations are expected to be
   zero. `synthetic_jobs=1`, `daily_jobs_allowed=1`. The total `all_jobs`
   can be reported separately rather than inferred from the synthetic ID.

Only share the returned row fields or a screenshot without credentials.
No operator bearer token is required in the dashboard. Do not expand the
GitHub Actions deployment token's permissions merely to finish this check.

## 2026-10-09 manual Cloudflare D1 Console inspection — PASSED

The operator ran the source-controlled read-only
`db/queries/0001_live_acceptance_readonly.sql` query in Cloudflare D1
Console and supplied a screenshot of its one-row result. The result showed
the exact synthetic job, the expected cancellation and audit counts, and
no evidence, observations, documents or enabled approved sources.

| Field | Observed |
| --- | --- |
| `job_id` | `job_95c654b2-9729-4c6a-b042-af0adc27bfef` |
| `requester_id` | `phase2-operator` |
| `state` | `cancelled` |
| `cancel_requested` | `1` |
| `synthetic_jobs` | `1` |
| `all_jobs` | `1` |
| `audit_events` | `2` |
| `planning_audits` | `1` |
| `cancellation_audits` | `1` |
| `job_evidence` | `0` |
| `job_observations` | `0` |
| `all_documents` | `0` |
| `all_evidence` | `0` |
| `all_observations` | `0` |
| `approved_sources` | `0` |
| `daily_jobs_allowed` | `1` |

**Acceptance determination:** **PASS — user-supplied Cloudflare D1 Console
screenshot**. This is a manual database read, independent of the earlier
PowerShell endpoint assertions, but is not a successful GitHub-run remote
Wrangler audit. The earlier failed GitHub action remains accurately recorded
as a separate tooling check.

This screenshot demonstrates the database's **observed state at inspection**.
It does not prove unchanged counts relative to a recorded pre-test baseline,
the correctness of every schema constraint, audit tamper resistance,
multi-user role issuance, or ongoing cost compliance. No SQL write, migration,
Cloudflare deploy, crawler, inference, or Phase 1 change was required.
