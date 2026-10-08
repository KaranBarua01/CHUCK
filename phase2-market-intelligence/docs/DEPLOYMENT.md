# Phase 2 deployment and rollback (NOT YET DEPLOYED)

## Isolation and prerequisites

* Work only on `phase2/market-intelligence`, under `phase2-market-intelligence/`.
* Do not edit or deploy `chuck-automation` or `chuck-data-engine`.
* Cloudflare Workers already exist as `chph2-mi-api`, `chph2-mi-collector`, `chph2-mi-analyst`.
* Dedicated D1 **chph2-mi-db** UUID `0dd4c6e7-98e7-4427-96b4-6e50ccc66618`; binding name **MI_DB**.
* Do not use a Phase 1 database UUID in any new configuration.
* Do not deploy automatically. Check actual Workers paid plan, AI usage and D1 usage in dashboard before activating paid features.

## Local checks

From `phase2-market-intelligence/`, run `npm test` and `npm run check` (Node >=22).
Review the migration file before applying it. Verify D1 database name and UUID carefully.

## Future database migration — MANUAL APPROVAL REQUIRED

Dashboard-only setup: see `docs/DB_SETUP_DASHBOARD.md`.

From `phase2-market-intelligence/`, after review, run:

`npx wrangler d1 execute chph2-mi-db --remote --file=./db/migrations/0001_phase2_foundation.sql`

The migration is additive and repeatable, but it changes the dedicated production Phase 2 D1.
Apply it only when we have expressly approved that step; never apply it to Phase 1.

## Secret — MANUAL CONFIGURATION REQUIRED

Add `MI_API_TOKEN` as an API Worker **secret**, a random value of at least 24 characters.
Never place it in Git, logs, LYNX frontend JavaScript, or ordinary Wrangler vars.
Until the secret exists, non-health API routes deliberately return HTTP 503.
There are no public CORS grants. Use an authenticated server-side LYNX gateway later.

## Three worker deployments (future step)

Each Worker is independently packaged using Wrangler from its own directory.
No Queues or Cron Triggers are configured in Part 1. No automatic ingestion and no model calls exist.
Do not use `wrangler deploy` until migration, permissions, and billing have been reviewed.

## Rollback

Set `PHASE2_INTEL_ENABLED=false`, `PHASE2_CRAWLER_ENABLED=false` and
`PHASE2_AI_ENABLED=false` (already the defaults); redeploy the affected Phase 2 Worker.
If necessary, remove its route or disable the Worker through Cloudflare.
Do not touch either frozen Phase 1 Worker. Keep D1 for audit retention; never drop it as an emergency rollback.
