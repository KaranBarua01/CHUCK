# Chuck Phase 2 — Safe API v0.1.7 Baseline

**Live Worker:** `chph2-mi-api` only.

| Field | Verified value |
| --- | --- |
| Version | `0.1.7` |
| Source release commit | `92c394797a4fe5bf53ed2dcaea988b5c75d5bc7c` |
| Deployment action | https://github.com/KaranBarua01/CHUCK/actions/runs/37832584898 |
| Action status | completed / success |
| Cloudflare version ID | `3ce7e689-b00c-43de-b6e2-4179d60dd174` |
| Unit/security tests | 49 passed / 0 failed |
| API Wrangler dry-run | passed |
| Public `GET /health` | HTTP 200; version 0.1.7 |
| Private acceptance-status without token | HTTP 403 |
| Private research POST without token | HTTP 403 |
| Production research creation | Configured `PHASE2_INTEL_ENABLED=false` |
| Production acceptance mode | Configured `PHASE2_ACCEPTANCE_MODE=false`; zero window timestamps |
| Live synthetic research job | **Not yet created** |

Cloudflare retains the rotated operator secret using a dashboard-held
`MI_API_TOKEN` and `keep_vars=true`. The deployment logs did not expose it.
Authentication smoke tests do not prove the secret's current value.

The new short-window feature is **fail-closed**. It needs an exact synthetic
request, a seven-minute UTC window, a one-job limit and a pre-existing
operator token. The separate scheduled activation workflow has not been
triggered. The Phase 1 Workers, Collector and Analyst remain untouched.

## Operator handoff

The user approved the one-job live acceptance test, but must be present in
PowerShell to supply the secret locally. Arrange a coordinated seven-minute
test window only after they are ready. The GitHub activation workflow
automatically attempts to restore the disabled configuration and the code
enforces expiry independently.

See `docs/LIVE_ACCEPTANCE_WINDOW.md` and
`scripts/run-live-acceptance.ps1`. No one should manually activate a Worker.
