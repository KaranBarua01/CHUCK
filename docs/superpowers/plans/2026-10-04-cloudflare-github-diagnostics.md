# Chuck Cloudflare-GitHub Diagnostics Bridge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a private, diagnostics-only GitHub Actions bridge that can retrieve Chuck Worker observability and D1 usage/query diagnostics from Cloudflare without manual log sharing.

**Architecture:** A Node 22 script calls Cloudflare's Workers Observability REST API and D1 analytics/insights interfaces, normalizes and redacts the results, and writes compact reports. A GitHub Actions workflow exposes controlled `workflow_dispatch` and trusted issue-comment commands while using only `CLOUDFLARE_DIAGNOSTICS_TOKEN`; it never deploys Workers or writes to D1.

**Tech Stack:** GitHub Actions, Node.js 22 built-in `fetch` and `node:test`, Cloudflare Workers Observability REST API, Cloudflare GraphQL Analytics API, Wrangler 4.129.0 `d1 insights`.

**Spec:** `docs/superpowers/specs/2026-10-04-cloudflare-github-diagnostics-design.md`

## Global Constraints

- Diagnostics must be read-only with respect to D1 data and Worker code/configuration.
- Use only `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_DIAGNOSTICS_TOKEN`.
- Never reference `CLOUDFLARE_API_TOKEN` from diagnostics code or workflow.
- The diagnostics workflow must refuse to run while `KaranBarua01/CHUCK` is public.
- Supported Workers: `chuck-data-engine`, `chuck-automation`.
- Supported D1 databases: `injcoedb`, `coecleanerdb`.
- Initial scopes: `health`, `workers`, `d1`, `bridge`, `all`.
- Prefer Cloudflare telemetry/analytics APIs so diagnostics itself does not add meaningful D1 row reads/writes.
- Do not commit diagnostic output into Git history.
- Detailed artifacts, when produced, retain for at most 1 day.
- Worker stored telemetry is queried through `POST /accounts/{account_id}/workers/observability/telemetry/query`.
- D1 usage metrics come from Cloudflare GraphQL analytics; expensive-query details use `wrangler d1 insights`.
- Pin Wrangler diagnostics usage to `4.129.0` during this build month.

## Review Focus

- Repository is accidentally public: workflow must stop before loading or using Cloudflare diagnostics secrets.
- Cloudflare returns a permission/authentication error: report the endpoint and permission class without printing token/header values.
- Telemetry payload contains email addresses, Slack IDs, authorization headers, or bearer-like strings: redact them before console output or artifact creation.
- Cloudflare returns no data or changes a response shape: return a clear `no_data`/schema error instead of crashing or silently reporting zero.
- An unauthorized GitHub commenter posts `/cf all`: workflow must not call Cloudflare.

---

### Task 1: Diagnostics core and redaction

**Files:**
- Create: `scripts/cloudflare-diagnostics.mjs`
- Create: `scripts/cloudflare-diagnostics.test.mjs`

**Interfaces:**
- Produces: `redact(value) -> value`
- Produces: `parseCliArgs(argv) -> { scope, windowMinutes, outputPath }`
- Produces: `cloudflareRequest({ accountId, token, path, method, body }) -> Promise<object>`
- Produces: `queryWorkerTelemetry({ accountId, token, workerName, fromMs, toMs, limit }) -> Promise<object>`
- Produces: `queryD1Analytics({ accountId, token, databaseId, startDate, endDate }) -> Promise<object>`
- Produces: `formatReport(result) -> string`
- Produces CLI entrypoint supporting `health|workers|d1|bridge|all`.

- [ ] **Step 1: Write failing unit tests for argument validation and redaction**

Use `node:test` to assert:
- invalid scope throws a clear validation error
- window defaults to 60 minutes and is bounded to 5-1440 minutes
- strings matching email addresses are replaced with `[REDACTED_EMAIL]`
- bearer tokens / authorization values become `[REDACTED_SECRET]`
- Slack-like IDs may remain as operational IDs only in the raw private artifact; the human-readable report replaces them with `[REDACTED_ID]`

- [ ] **Step 2: Run the tests and verify failure**

Run:

```bash
node --test scripts/cloudflare-diagnostics.test.mjs
```

Expected: FAIL because `scripts/cloudflare-diagnostics.mjs` does not exist.

- [ ] **Step 3: Implement CLI parsing, safe request wrapper, and recursive redaction**

`cloudflareRequest` must:
- send `Authorization: Bearer <token>`
- set `Content-Type: application/json`
- throw typed errors for 401/403, 429, 5xx, and malformed JSON
- never include the token or request headers in the thrown message

- [ ] **Step 4: Add Worker telemetry retrieval**

Use:
`POST https://api.cloudflare.com/client/v4/accounts/{accountId}/workers/observability/telemetry/query`

For each Worker, query the requested time window and filter on the verified Worker service/script key (prefer `$metadata.service`; fall back to discovered Worker key only if the API indicates the key differs). Collect recent events/invocations needed for:
- outcome/error
- CPU or execution timing when present
- message
- structured Bridge phase events
- timestamp

Bound results to a small diagnostic limit (default 200 events per Worker).

- [ ] **Step 5: Add D1 analytics retrieval**

Call `https://api.cloudflare.com/client/v4/graphql` with `d1AnalyticsAdaptiveGroups` for each known database ID, requesting:
- `rowsRead`
- `rowsWritten`
- `readQueries`
- `writeQueries`
- `queryBatchTimeMs`
- `databaseSizeBytes` where exposed by the selected dataset

Use the existing IDs from Wrangler config:
- `injcoedb`: `c1de84d1-1068-44e5-a59a-39a22cba4a84`
- `coecleanerdb`: `69a21184-01c2-4ede-9d7c-be1ea7bdd56e`

Do not execute SQL against D1 for these metrics.

- [ ] **Step 6: Add report formatting tests**

Assert the compact report includes:
- both Worker names
- both D1 database names
- rows read/written when available
- Worker error count
- PREPARE/MASTER/DIRECTORY/FINALIZE lines when Bridge events exist
- explicit `No retained data in selected window` when appropriate

- [ ] **Step 7: Run tests**

Run:

```bash
node --test scripts/cloudflare-diagnostics.test.mjs
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add scripts/cloudflare-diagnostics.mjs scripts/cloudflare-diagnostics.test.mjs
git commit -m "feat: add Cloudflare diagnostics client"
```

### Task 2: D1 expensive-query insights

**Files:**
- Modify: `scripts/cloudflare-diagnostics.mjs`
- Modify: `scripts/cloudflare-diagnostics.test.mjs`

**Interfaces:**
- Consumes: Task 1 CLI/report model.
- Produces: `runD1Insights({ databaseName, token, accountId, timePeriod, sortBy, limit }) -> Promise<Array<object>>`.

- [ ] **Step 1: Write failing tests for Wrangler insight normalization**

Use fixture-like inline input matching Wrangler JSON fields:
`query`, `avgRowsRead`, `totalRowsRead`, `avgRowsWritten`, `totalRowsWritten`, `avgDurationMs`, `totalDurationMs`, `numberOfTimesRun`, `queryEfficiency`.

Assert:
- top entries are normalized
- SQL literals/parameters are not invented
- query strings are truncated to a bounded length in the human-readable report
- raw normalized JSON remains private-only

- [ ] **Step 2: Run tests and verify failure**

Run:

```bash
node --test scripts/cloudflare-diagnostics.test.mjs
```

Expected: FAIL for missing insight helper.

- [ ] **Step 3: Implement `runD1Insights`**

Spawn:

```bash
npx --yes wrangler@4.129.0 d1 insights <database> --time-period=<period> --sort-type=sum --sort-by=<reads|writes|time|count> --sort-direction=DESC --limit=5 --json
```

Environment:
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` set in the child process **from** `CLOUDFLARE_DIAGNOSTICS_TOKEN` only

Never use the repository deployment secret.

For `d1` and `all`, collect at least top queries by reads, writes, and duration for both databases.

- [ ] **Step 4: Add fallback behavior**

If Wrangler's experimental `d1 insights` command changes shape or fails:
- preserve GraphQL usage totals
- mark expensive-query insights as `unavailable`
- do not fail the entire diagnostics run unless all D1 diagnostics fail

- [ ] **Step 5: Run tests**

Run:

```bash
node --test scripts/cloudflare-diagnostics.test.mjs
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add scripts/cloudflare-diagnostics.mjs scripts/cloudflare-diagnostics.test.mjs
git commit -m "feat: add D1 query insights diagnostics"
```

### Task 3: Private GitHub Actions diagnostics workflow

**Files:**
- Create: `.github/workflows/chuck-cloudflare-diagnostics.yml`
- Modify: `scripts/cloudflare-diagnostics.test.mjs` only if workflow-contract tests are added.

**Interfaces:**
- Consumes: `node scripts/cloudflare-diagnostics.mjs --scope <scope> --window <minutes> --output <path>`.
- Produces: GitHub job summary, console-safe report, and one-day private artifact.

- [ ] **Step 1: Add workflow contract tests**

Test or statically assert that the workflow:
- contains `workflow_dispatch`
- accepts scope values `health|workers|d1|bridge|all`
- accepts a bounded time window
- references `CLOUDFLARE_DIAGNOSTICS_TOKEN`
- does **not** reference `CLOUDFLARE_API_TOKEN`
- has no `wrangler deploy`, D1 execute, migration, or mutation step

- [ ] **Step 2: Run tests and verify failure**

Run:

```bash
node --test scripts/cloudflare-diagnostics.test.mjs
```

Expected: FAIL because workflow does not exist.

- [ ] **Step 3: Create the workflow**

Requirements:
- `permissions: contents: read`
- job-level/private guard using repository visibility/private metadata
- Node 22
- verify both required secrets are present
- run the diagnostics script
- append compact report to `$GITHUB_STEP_SUMMARY`
- upload sanitized JSON/report artifact with `retention-days: 1`
- use `if: always()` only for safe report/artifact steps that never expose secrets

The workflow must stop before Cloudflare calls if the repository is public.

- [ ] **Step 4: Run tests**

Run:

```bash
node --test scripts/cloudflare-diagnostics.test.mjs
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/chuck-cloudflare-diagnostics.yml scripts/cloudflare-diagnostics.test.mjs
git commit -m "feat: add private Cloudflare diagnostics workflow"
```

### Task 4: Trusted GitHub issue commands for ChatGPT-triggered diagnostics

**Files:**
- Modify: `.github/workflows/chuck-cloudflare-diagnostics.yml`
- Modify: `scripts/cloudflare-diagnostics.test.mjs`
- External: create one GitHub issue titled `Chuck Cloudflare Control`.

**Interfaces:**
- Consumes trusted issue comments:
  - `/cf health`
  - `/cf workers`
  - `/cf d1`
  - `/cf bridge`
  - `/cf all`
- Produces: same diagnostics job/report path as manual dispatch.

- [ ] **Step 1: Write failing workflow-contract tests for issue commands**

Assert:
- workflow handles `issue_comment.created`
- it runs only on the designated control issue
- commenter must have an authorized association (`OWNER`, `MEMBER`, or `COLLABORATOR`) and command must match the exact allowed syntax
- arbitrary comments do not execute diagnostics
- an unauthorized commenter cannot invoke Cloudflare

- [ ] **Step 2: Run tests and verify failure**

Run:

```bash
node --test scripts/cloudflare-diagnostics.test.mjs
```

Expected: FAIL because trusted issue-command handling is absent.

- [ ] **Step 3: Implement issue-comment trigger and command parser**

Map command to scope exactly:
- `/cf health` -> `health`
- `/cf workers` -> `workers`
- `/cf d1` -> `d1`
- `/cf bridge` -> `bridge`
- `/cf all` -> `all`

Use a 60-minute default window for issue commands.

- [ ] **Step 4: Create the control issue**

Title:
`Chuck Cloudflare Control`

Body should state that only the five exact `/cf` commands are supported and that diagnostics are read-only.

Record the issue number in the workflow so unrelated issues cannot trigger Cloudflare diagnostics.

- [ ] **Step 5: Run tests**

Run:

```bash
node --test scripts/cloudflare-diagnostics.test.mjs
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add .github/workflows/chuck-cloudflare-diagnostics.yml scripts/cloudflare-diagnostics.test.mjs
git commit -m "feat: add trusted Cloudflare diagnostic commands"
```

### Task 5: End-to-end validation and security gate

**Files:**
- Modify only if validation exposes defects in files from Tasks 1-4.

**Interfaces:**
- Consumes: completed diagnostics workflow and control issue.
- Produces: verified path from GitHub command -> Cloudflare diagnostics -> GitHub result readable through the existing GitHub connector.

- [ ] **Step 1: Confirm repository is private**

Do not continue to live diagnostics if the repository is public.

- [ ] **Step 2: Run the local/static test suite**

Run:

```bash
node --test scripts/cloudflare-diagnostics.test.mjs
```

Expected: PASS.

- [ ] **Step 3: Trigger `/cf health`**

Expected:
- workflow starts
- both Workers appear or return a clear retained-data message
- no secret values appear
- no Cloudflare resource changes occur

- [ ] **Step 4: Trigger `/cf d1`**

Expected:
- both databases appear
- usage totals and available query insights appear
- no D1 SQL write is executed
- diagnostic operation itself does not materially increase D1 row reads/writes

- [ ] **Step 5: Trigger `/cf bridge` after a harmless Bridge-related log exists**

Expected:
- recent PREPARE/MASTER/DIRECTORY/FINALIZE events are surfaced when retained
- errors/CPU failures are visible if present

- [ ] **Step 6: Verify GitHub connector readability**

Fetch the workflow run, job, and job logs through the existing GitHub connector and confirm the report can be analyzed without user-provided screenshots/log uploads.

- [ ] **Step 7: Security negative tests**

Verify:
- public-repo guard stops execution
- unauthorized issue commenter cannot trigger diagnostics
- missing token gives a clean secret-missing error
- diagnostics token cannot perform D1 write or Worker deploy operations

- [ ] **Step 8: Run existing Chuck checks**

Run:

```bash
cd chuck-data-engine && npm run check:two-worker
cd ../chuck-automation && npm run check:two-worker
```

Expected: both PASS; diagnostics changes do not affect runtime Workers.

- [ ] **Step 9: Commit any validation fixes**

Commit only if validation required changes.
