# SAGI-01 — Bremer read-only API pilot

## Purpose

Connect one existing SAGI workspace to the documented call-list endpoint without
changing production Workers, LYNX dashboards, or D1. This is a **temporary SAGI
integration**; do not introduce a new database or a new production Worker.

## Implementation

- Client: `chuck-data-engine/src/features/sagi/callsClient.js`.
- Diagnostic: `chuck-data-engine/scripts/sagi-bremer-probe.mjs`.
- Tests: `chuck-data-engine/tests/sagi-bremer-probe.test.mjs`.
- Optional CI probe: `.github/workflows/sagi-bremer-api-probe.yml`.

The connector requests `GET https://sales.superagi.com/api/external/calls/list?page=1&page_size=2`
with `X-API-KEY`, refusing redirects and limiting response bytes. It keeps only
call ID, workspace ID, user ID/name, call date/time, direction, status,
disposition, and duration. Calls with blank dispositions map to `Unmarked`.

It rejects pages containing multiple workspace IDs. Workspace-label association
is **not yet established** from the provider's numeric workspace ID. Source
timezone has **not yet been verified**; never assume a timezone to derive UTC
without evidence.

## Run local tests

```sh
node --test chuck-data-engine/tests/sagi-bremer-probe.test.mjs
```

## Run live Bremer test (first two calls; no call records printed)

1. In the `KaranBarua01/CHUCK` repository, go to **Settings → Secrets and
   variables → Actions → New repository secret**.
2. Set secret name to `SAGI_BREMER_API_KEY`; value is the API key from the
   `SAGI_Bremer` entry in the existing `SAGI_Bridge_WF_Groups (2).xlsx`
   workbook. Do **not** commit the workbook or print the key.
3. Open GitHub Actions workflow **SAGI-01 Bremer API probe (no ingestion)**;
   select **Run workflow** on the branch containing this code.
4. Inspect the **bremer-live-read** step. It reports only total/number
   of calls on page, dispositions marked/unmarked count, and workspace-ID count.

If the secret is unset, the live job reports **SKIPPED** despite the workflow
being green. A green workflow without the safe result output is not proof
that SAGI credentials work.

## Verified / pending

- Offline contract: 8 tests passing on the feature branch.
- Live endpoint/authentication: pending configured secret and successful HTTP 200.
- Paginated full-history retrieval: not built. The provider's
  `last_call_id_fetched` must not be treated as a cursor until documented.
- Timezone and numeric workspace ID → Bremer mapping: not verified.
- D1 ingestion: **not built or executed**.
- LYNX real-data endpoint: **not built**.
- Scheduled synchronization: **not built**.

## Next phases

After one successful Bremer read, implement bounded page reconciliation and
idempotent upserts into the already-created `injcoedb.sagi_call_logs`.
Preserve exactly one primary call-log table; do not add new tables. Then
publish bounded outbound-only aggregates through a CHUCK-owned read API to
the existing password-free LYNX SAGI page. Neither browser nor GitHub source
should contain workbook API keys.
