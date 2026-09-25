# GitHub -> Cloudflare deployment setup

Chuck uses two Cloudflare Workers:

1. `chuck-data-engine`
2. `chuck-automation`

Production deployment must happen in that order.

## Repository workflows

### Chuck CI

`.github/workflows/ci.yml`

Runs on pull requests to `main` and on pushes to `main`.

For each Worker it:

- installs dependencies with `npm ci`
- runs `npm run check:two-worker`
- runs `npm run dry-run`

It does not deploy production.

### Deploy Chuck

`.github/workflows/deploy-chuck.yml`

This workflow is manual only. In GitHub open:

`Actions -> Deploy Chuck -> Run workflow`

Use the `main` branch and enter:

`DEPLOY`

The workflow:

1. verifies the deployment is running from `main`
2. installs dependencies for both Workers
3. runs the two-worker checks
4. runs Wrangler dry-runs
5. verifies Cloudflare credentials exist
6. deploys `chuck-data-engine`
7. deploys `chuck-automation`

If the Data Engine deployment fails, Automation is not deployed.

## Required GitHub Actions secrets

In GitHub open:

`CHUCK -> Settings -> Secrets and variables -> Actions`

Create these repository secrets:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`

Do not place their values in source files, workflow YAML, issues, pull requests, chat messages, or logs.

## Cloudflare API token

Create the token in Cloudflare using the **Edit Cloudflare Workers** template and restrict it to the account that owns Chuck.

Both Chuck Workers already exist, so the deployment token only needs enough access to update those Workers and the resources required by their existing bindings.

## Development workflow

Use this flow for future Chuck changes:

1. Start from `main`.
2. Create a focused branch.
3. Make only the required code changes.
4. Run tests/checks.
5. Open a pull request.
6. Merge after review.
7. Run the manual **Deploy Chuck** workflow.
8. Test Chuck live in Slack.
9. If live acceptance fails, fix forward on a new branch or revert the bad commit before redeploying.

## Important

The GitHub workflows do not contain Cloudflare secret values. Cloudflare secrets already stored on the Workers remain managed in Cloudflare; this repository should never contain those secret values.
