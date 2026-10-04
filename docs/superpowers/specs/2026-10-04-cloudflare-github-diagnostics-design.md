# Chuck Cloudflare-GitHub Diagnostics Bridge Design

Date: 2026-10-04

## Purpose

Create a permanent diagnostics path that lets Chuck's Cloudflare runtime health be inspected through GitHub without requiring manual screenshots, copied Wrangler output, or pasted Worker logs during normal debugging.

The bridge is diagnostics-only. It must not be able to modify D1 data, deploy Workers, change Worker configuration, or mutate Cloudflare resources.

## Success Criteria

The bridge is successful when:

- Recent Chuck Worker logs and errors can be retrieved from Cloudflare through GitHub Actions.
- D1 usage and query-health information can be retrieved without D1 write permission.
- Diagnostics can be requested on demand through a controlled GitHub workflow or issue-command path.
- Results are readable through GitHub so ChatGPT can inspect them using the existing GitHub connection.
- Cloudflare credentials remain stored only in GitHub Actions secrets.
- Diagnostics cannot deploy Workers or write to D1.
- Normal Chuck debugging no longer requires the user to manually paste Cloudflare logs, except when data was not retained or the issue exists only on the user's local machine/browser.
- The design remains usable after Chuck returns to Cloudflare Free-tier operation.

## Security Boundary

The diagnostics workflow uses:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_DIAGNOSTICS_TOKEN`

The diagnostics token is separate from the existing deployment token.

Required diagnostic permissions:

- D1: Read
- Account Analytics: Read
- Workers Tail: Read
- Workers Observability: Edit, only because Cloudflare's stored telemetry query endpoint currently requires that permission

Explicitly excluded permissions:

- D1: Edit/Write
- Workers Scripts: Edit/Write
- Worker deployment permissions
- Account administration permissions

The workflow must never expose secret values in logs.

## Repository Privacy Requirement

The diagnostics bridge must only be enabled after the `KaranBarua01/CHUCK` repository is private, or in a separate private diagnostics repository.

Reason: Worker logs and D1 diagnostics may contain email addresses, Slack identifiers, database IDs, SQL text, error payloads, and other operational data.

No Cloudflare diagnostic output should be written to a public repository's workflow logs or artifacts.

## Architecture

```
ChatGPT
   |
   v
GitHub
   |
   +--> Manual workflow dispatch
   |      or trusted issue command
   |
   v
GitHub Actions
   |
   +--> Cloudflare Workers Observability API
   +--> Cloudflare Worker Tail / telemetry APIs
   +--> Cloudflare D1 metadata / analytics APIs
   |
   v
Sanitized diagnostic report
   |
   +--> GitHub Actions job log
   +--> short-lived private artifact when needed
   |
   v
ChatGPT reads the GitHub run and analyzes the issue
```

## Components

### 1. GitHub Diagnostics Workflow

Add a dedicated workflow under:

`.github/workflows/chuck-cloudflare-diagnostics.yml`

The workflow is separate from `deploy-chuck.yml`.

It must use only `CLOUDFLARE_DIAGNOSTICS_TOKEN` and must not reference `CLOUDFLARE_API_TOKEN`.

Supported initial diagnostic scopes:

- `health`
- `workers`
- `d1`
- `bridge`
- `all`

The workflow should support `workflow_dispatch` first because it is simple, auditable, and controlled.

Issue-comment commands may be added after the base workflow is proven.

### 2. Diagnostics Script

Add a focused script, for example:

`scripts/cloudflare-diagnostics.mjs`

Responsibilities:

- call the approved Cloudflare APIs
- collect Worker observability data
- collect D1 usage/query metrics
- normalize Cloudflare responses
- redact sensitive values where practical
- emit compact machine-readable and human-readable results
- fail clearly when a permission or API endpoint is unavailable

The script must not perform any mutation request against D1 or Worker deployment/configuration APIs.

### 3. Worker Diagnostics

Initial Worker scope:

- `chuck-data-engine`
- `chuck-automation`

Collect, where available:

- recent errors
- recent exceptions
- CPU time
- wall time
- invocation status
- queue failures/retries
- recent structured Chuck phase logs
- Bridge PREPARE / MASTER / DIRECTORY / FINALIZE timings

The workflow should prefer stored observability data for historical inspection.

Live tailing is optional and should not be required for normal debugging.

### 4. D1 Diagnostics

Initial D1 scope:

- `injcoedb`
- `coecleanerdb`

Collect, where available:

- rows read
- rows written
- query count
- query latency
- database size
- expensive query patterns
- failed query signals
- read/write trends relevant to the Free-tier budget

Diagnostics must remain read-only.

### 5. Report Format

The default report should stay compact:

```
CHUCK CLOUDFLARE HEALTH

Worker: chuck-data-engine
Errors: ...
CPU exceeded: ...
Recent Bridge:
  PREPARE ...
  MASTER ...
  DIRECTORY ...
  FINALIZE ...

Worker: chuck-automation
Errors: ...

D1: injcoedb
Rows read: ...
Rows written: ...
Expensive queries: ...

D1: coecleanerdb
Rows read: ...
Rows written: ...
```

For deeper debugging, the workflow may attach a short-lived artifact containing the raw normalized JSON returned by the diagnostics script.

Secrets must never be included in the artifact.

## Trigger Model

Phase 1 uses manual GitHub Actions dispatch.

Example scopes:

- `health`
- `workers`
- `d1`
- `bridge`
- `all`

Phase 2 may add trusted issue-comment commands:

- `/cf health`
- `/cf workers`
- `/cf d1`
- `/cf bridge`
- `/cf all`

Issue-comment triggering must validate that the commenter is an authorized repository user before running diagnostics.

## Data Retention

Keep retention minimal.

- Use GitHub Action logs for concise reports.
- Use artifacts only when detailed JSON is necessary.
- Set artifact retention to a short period, such as 1-3 days.
- Do not commit diagnostic output into Git history.

## Error Handling

The workflow should distinguish:

- Cloudflare authentication failure
- missing permission
- unavailable observability endpoint
- no data in the selected time window
- API rate/temporary failure
- malformed Cloudflare response
- script/runtime failure

A diagnostic failure must never affect Chuck production Workers or D1 databases.

## Testing

Before relying on the bridge:

1. Verify the diagnostics token cannot write to D1.
2. Verify the diagnostics token cannot deploy or edit Worker scripts.
3. Run `health` and confirm both Workers are visible.
4. Run `d1` and confirm both D1 databases are visible.
5. Trigger a known harmless Worker log and confirm it appears.
6. Confirm no GitHub Action log exposes secret values.
7. Confirm raw artifacts contain no credentials.
8. Confirm a failed diagnostic run has no effect on Chuck.
9. Confirm the workflow can be read through the existing GitHub connector.

## Free-Tier Design Constraint

The diagnostics bridge itself should not add meaningful D1 row reads/writes.

Where possible, it should query Cloudflare telemetry/analytics APIs rather than executing SQL against production D1.

If any D1 SQL inspection is later added, it must be:

- read-only
- narrowly indexed
- explicitly bounded
- counted against the Free-tier daily read budget

## Rollout

1. Make `KaranBarua01/CHUCK` private, or move diagnostics to a private repository.
2. Confirm the two diagnostics secrets exist.
3. Add the diagnostics script.
4. Add the manual GitHub Actions workflow.
5. Validate permissions and redaction.
6. Test Worker observability retrieval.
7. Test D1 analytics retrieval.
8. Confirm ChatGPT can inspect the resulting GitHub Actions run.
9. Only after the base flow is stable, add trusted issue-comment commands.

## Non-Goals

This bridge will not:

- deploy Chuck
- run D1 migrations
- modify D1 rows
- change Worker configuration
- restart Workers
- expose secrets
- replace local-machine diagnostics for problems that exist only in PowerShell, VS Code, the browser, or local files
