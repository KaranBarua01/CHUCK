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
