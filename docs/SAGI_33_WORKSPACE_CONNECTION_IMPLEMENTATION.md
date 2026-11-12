# SAGI 33-Workspace Integration — SAGI-01 Readiness

**2026-11-12 — implementation only; not a live ingestion or production deployment.**

## Verified source

- Source workbook: owner-provided `SAGI_Bridge_WF_Groups (2).xlsx`, sheet `AccountsConfig`.
- 33 enabled workspace rows; 33 nonempty unique API keys; no duplicate workspace labels.
- Manifest: `src/features/sagi/workspaces.json`, **labels + workflow groups only**, no keys.
- Actual configured groups in workbook: WF1=10, WF2=11, WF3=12. Do not rely on the older `WorkflowGroups` counts.
- Existing CHUCK D1 `sagi_workspace_mapping` previously confirmed 33 workspace references; 30 linked to client accounts, 3 not yet matched (Pacrim, Tennesse, precisioner). A workspace can be connectivity-tested even if its account mapping is pending.
- API: `GET https://sales.superagi.com/api/external/calls/list?page=1&page_size=2` with private `X-API-KEY` header.
- **No real SAGI API response has been verified from this development environment.**

## Cloudflare credential deployment — 33 individual secrets verified

**Current production configuration (2026-11-12):** The owner uploaded **33 individual** secrets through `Upload-SAGI-Secrets.ps1`, using names like `SAGI_BREMER_API_KEY`, `SAGI_CMDT_API_KEY` and `SAGI_E_M_API_KEY`. The read-only GitHub Actions Cloudflare audit [43271064767](https://github.com/KaranBarua01/CHUCK/actions/runs/43271064767) confirmed **33 of 33 expected names** on `chuck-data-engine`; values were not read.

The CHUCK resolver now accepts the **existing individual Worker bindings** directly; a second upload is not needed. Individual bindings take priority over the optional legacy JSON bundle, and an incomplete set fails instead of silently mixing credential sources. This is secret-name verification only, **not authenticated SAGI call retrieval**.

As an **alternative for future deployments only**, the older `SAGI_WORKSPACE_KEYS_JSON` single secret is still supported. Its value must be a JSON object using the exact labels in `workspaces.json`. The one-secret provisioner below remains documented for this alternative, **but must not be rerun for the already completed 33-secret upload**. Keys never belong in D1, GitHub code, logs, browser assets, or request URLs.

The helper below parses the original workbook and produces the bulk secret **only in subprocess memory**. The raw keys are not committed, echoed or written to disk. Existing other Worker secrets are preserved.

## Instructions (once, from an authorized workstation)

In the CHUCK repository, with Python, Node.js 22, Wrangler and Cloudflare credentials configured:

```powershell
cd chuck-data-engine
npm ci
py -m pip install openpyxl

# Check all 33 matches without network or mutations:
py scripts/sagi/provision_workspace_secrets.py --workbook "C:\path\to\SAGI_Bridge_WF_Groups (2).xlsx"

# Optional: directly probe all 33 SuperAGI accounts using their workbook keys.
# This reads only the first two call objects per account, prints anonymous status,
# and does not modify any database or store any call records:
py scripts/sagi/provision_workspace_secrets.py --workbook "C:\path\to\SAGI_Bridge_WF_Groups (2).xlsx" --probe

# Stage one new Worker-secret version without publishing:
py scripts/sagi/provision_workspace_secrets.py --workbook "C:\path\to\SAGI_Bridge_WF_Groups (2).xlsx" --stage

# Explicitly publish one Cloudflare Worker secret containing all 33 keys:
py scripts/sagi/provision_workspace_secrets.py --workbook "C:\path\to\SAGI_Bridge_WF_Groups (2).xlsx" --activate
```

The bulk-secrets operation immediately deploys a Worker version when `--activate` is used; it is intentionally not executed automatically. Windows support uses Wrangler's `wrangler.cmd`; macOS/Linux uses `wrangler`. If necessary, supply `--wrangler /absolute/path/to/wrangler`.

After activation, the secret is available to CHUCK worker code as `env.SAGI_WORKSPACE_KEYS_JSON`. The `loadSagiWorkspaceKeys` function validates **exactly** the 33 manifest entries, rejects unknown workspace names, incomplete maps, invalid values and duplicated credentials.

## Operator API audit

`scripts/sagi/probe_all_workspaces.mjs` processes all 33 workspaces sequentially in batches of 5, each requesting **page 1 and page_size 2**. The returned diagnostics contain only workspace label, HTTP/status category, anonymous call counts, and timezone uncertainty. Raw records, contact details, call recordings, API keys and caller-controlled URLs are never returned.

If SAGI responds `429`, the test stops before contacting more workspaces. No API live call should be considered successful until an actual test returns HTTP 200 and a valid result for that workspace.

## Deliberate boundaries / next milestone

- **No D1 writes, no scheduled ingestion, no LYNX modifications or dashboard access changes** in this PR. Existing `sagi_call_logs` remains the designated primary call-log table.
- Do **not** infer an IANA timezone from `call_date` / `call_time`. The SuperAGI example has no verified timezone. Determine this before storing derived hourly date/hour fields in D1.
- Pagination semantics, filtering and provider rate limits still need live verification. `last_call_id_fetched` is response metadata, not a proven request cursor.
- The 3 unlinked SAGI workspaces must stay explicitly unmatched rather than inventing client relationships.
- Actual LYNX production calling metrics continue to show fictional preview until an ingest-and-aggregate endpoint is built and approved.
- Completion of **SAGI-01** requires a logged-safe success from all 33 workspaces; code compilation alone is not successful authentication.

## Tests

```bash
node --test tests/sagi-calls-client.test.mjs tests/sagi-workspaces.test.mjs tests/sagi-all-probe.test.mjs
python -m unittest discover -s tests -p 'test_sagi_bulk_provision.py'
```

The test fixtures use fake keys only. GitHub Actions runs both suites without real credentials or production requests.
