# CHUCK QBO D1 Audit and SDR Insights Data Boundary

## Verified ownership

The Cloudflare D1 database **injcoedb** is bound to CHUCK's existing Workers as \`CHUCK_DATA_DB\`. \`chuck-data-engine\` already contains a canonical D1 reader at \`src/data/db/qbo/operationalReader.js\`, joining \`qbo_records\`, \`qfr_refresh_runs\`, \`sdr_reporting_mapping\` and \`account_team_mapping\`.

The LYNX Worker is a presentation/client layer. It must **not** query D1 directly, receive the D1 read API token, cache bulk employee data publicly, or create another database.

## New CHUCK-owned audit capability (not yet deployed)

Private service-binding endpoint:
- Path: \`POST /v1/private/qbo/audit\` on \`chuck-data-engine\`
- Header: \`x-chuck-qbo-audit-token\` (unique secret, 32–256 characters)
- Body: \`{}\` only; arbitrary SQL and filters are never accepted
- Flags: \`CHUCK_QBO_AUDIT_ENABLED\` defaults to \`false\` and must be explicitly enabled to use the endpoint. Secret \`CHUCK_QBO_AUDIT_TOKEN\` must be provisioned only in Cloudflare Worker secrets.
- No public route is added: \`chuck-data-engine\` retains \`workers_dev: false\`.
- Only fixed SELECT statements are executed via \`CHUCK_DATA_DB.prepare().bind().all()\`.
- Returns: known-table column **names/types**, anonymous QBO/Meeting/NDA/RFQ counts, missing-ownership metrics, month aggregate totals, QFR last-success and latest-attempt **status/timestamps**, last-success publication row count and aggregate directory/mapping sizes.
- Explicitly omits Response IDs, employee names and emails, client account names, prospect names and contact details, call summaries, recordings, raw error messages and refresh run IDs.
- Disabled, missing token and mismatched token requests all return 404 before any database query. Unknown fields return 400; non-POST returns 405; runtime D1 errors return sanitized 503.

## Deployment restrictions

This is a draft feature branch. DO NOT merge or deploy automatically:
1. Pass CHUCK CI, including \`node --test chuck-data-engine/tests/qbo-insights-private-read.test.mjs\` and full two-worker release checks.
2. Review query semantics, audit schema against production D1 migrations, and agree on who may invoke the private audit.
3. Provision unique 32+ character \`CHUCK_QBO_AUDIT_TOKEN\` in Cloudflare **chuck-data-engine** secrets, not in GitHub, Slack, LYNX or browser code.
4. With authorized review, change the CHUCK Worker flag \`CHUCK_QBO_AUDIT_ENABLED\` to \`true\` and deploy **CHUCK Data Engine** through its existing manual protected release workflow. Production remains unchanged until that explicit deployment.
5. Call via an existing private CHUCK service-binding consumer with the token. Do not expose the token in web responses or publicly reachable HTTP endpoints. Only read aggregate health output first.

## Future SDR/ATL/TL/client insights adapter

The **audit** is NOT a real-data dashboard API. After confirming live schema and freshness, add a distinct, **authenticated + role-scoped CHUCK read API** for:
- Organization/TL/ATL/SDR/client aggregates with parameterized date ranges
- Verified historical ownership (do not recalculate older records solely from current mappings)
- Approved meeting QBO vs total meeting submissions, NDA and RFQ
- Matched prior windows, working-day pace, forecast assumptions and data freshness flags
- Bounded and audited Response-ID drilldowns only when the user has explicit authorization to read employee/client call-summary evidence

LYNX should validate Cloudflare Access identity and applicable management/TL/ATL/SDR roles, then call CHUCK privately through its \`CHUCK_DATA_ENGINE\` service binding. LYNX must not read D1 itself. Public Cloudflare preview must remain synthetic until those controls pass.
