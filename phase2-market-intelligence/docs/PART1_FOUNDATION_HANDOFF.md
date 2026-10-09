# Chuck Phase 2 — Part 1 Foundation Handoff (scoped freeze)

**Prepared:** 2026-10-09.
**Branch:** `phase2/market-intelligence` in `KaranBarua01/CHUCK`.
**Accepted status:** **FROZEN — the single-operator, non-executing Part 1
foundation acceptance scope is complete (100% of this explicitly bounded
scope).** This does **not** sign off production multiuser use or live
Market Intelligence collection. Original wider Part 1 requirements
are deferred, not silently passed.

## What is working

| Component | Evidence | Status |
| --- | --- | --- |
| Isolated API Worker | `chph2-mi-api` v0.1.7 deployed | Live, with research creation disabled |
| Dedicated D1 | `chph2-mi-db`, `MI_DB` UUID `0dd4c6e7-98e7-4427-96b4-6e50ccc66618` | 8/8 expected tables verified |
| Authentication | Rotated `MI_API_TOKEN` on private operator endpoints | Authenticated tests passed |
| Research plans | One exact synthetic job allowed only under a guarded seven-minute window | Create/read/replay/409/429/cancel tests passed |
| Audit | D1 `chmi_audit` | Exactly one planning and one cancellation event |
| Rollback | Guarded GitHub Actions run `37919353760` | Success, disabled configuration restored |
| Private shutdown check | User-run `GET /v1/system/acceptance-status` | `active=false`, `expiresAt=null` |
| Manual D1 inspection | User-supplied screenshot of one SELECT | Passed; one cancelled job, zero evidence/docs/observations |
| CI | Run `37942797247` | 65/65 tests; three Worker dry-runs passed; no deployment |
| Source governance | Registry drafts, policy/review requirements, taxonomy, nonexecutable search plans, provenance validators | Source-only; no approved live source |
| Collector & analyst | `chph2-mi-collector`, `chph2-mi-analyst` | Inert; no scheduled crawling or AI |

## Verified live D1 record

Reference synthetic job: `job_95c654b2-9729-4c6a-b042-af0adc27bfef`.

| Check | Observed |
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

Source: operator-provided D1 Console screenshot of the checked-in query
`db/queries/0001_live_acceptance_readonly.sql`. The screenshot is not
stored in this repository. It shows the database snapshot at the time
of inspection, not a tamper-evident history or full table-constraint proof.

## Deployment boundary and expected idle state

- Only `chph2-mi-api` was deployed for the guarded tests. Its final
  disabled configuration was restored as Cloudflare version
  `a06ca485-8d6b-4625-ac58-33038b6db2a3`.
- `PHASE2_INTEL_ENABLED=false`, `PHASE2_ACCEPTANCE_MODE=false`,
  acceptance start/end epochs `0` in the restored config.
- `chph2-mi-collector` and `chph2-mi-analyst` are inactive.
  No Queue consumer, Cron, source scraping, paid model call, or
  automated conclusion publication is authorized.
- Phase 1 `chuck-automation`, `chuck-data-engine`, their resources,
  workflows, and `main` branch remain outside the Part 1 release scope.
- Aiming at a $5 Cloudflare plan/cost envelope is a **budget target,
  not a verified hard Cloudflare billing cap**.

## Open gates — do not silently treat as completed

1. Real signed LYNX requester identity, production per-user roles and
   independent reviewer issuance do not exist; the deployed API relies on
   one trusted operator principal.
2. The D1 manual check proves the observed records, not the full
   schema/foreign-key constraint matrix, concurrency correctness, or
   tamper-evident audit retention.
3. Approved publisher-specific terms, robots, copyright review metadata,
   license/rights persistence, source-by-source daily caps and a trusted
   collector D1 adapter are not production ready.
4. No approved network fetch adapters; redirect/DNS/SSRF enforcement
   and actual robots/crawl policy checks still require implementation
   and adversarial tests before Part 2 collection may start.
5. Part 3 analysis requires grounded source citations, contradictory
   evidence and human-review gates plus measured Workers AI usage,
   input/output limits and cost-stop controls.
6. The automated Wrangler `--remote` D1 audit attempt failed due to an
   unreported command error (run `37922700436`). The independent manual
   Cloudflare D1 Console screenshot passed the SELECT, but the GitHub
   remote-tooling failure remains unresolved.

## Final handoff decision

The operator approved completing the remaining Part 1 foundation
verification. CI passed 65/65 tests; local database edge-case,
ownership, quota, activation and workflow retirement checks passed.
**The single-operator Part 1 foundation is now frozen as the
non-executing research-planning baseline** at source commit
`a600b4139addc4733130c6d3dac5f6349973944b`.
This is a *scope-limited technical acceptance*, not a certification of
the unavailable original 873-line Part 1 specification.
Do not enable research creation, crawling, Queues, Cron, Workers AI, or
a public LYNX user workflow without dedicated new acceptance.

Next work should begin with a **source approval storage and collection
architecture specification** under the isolated Phase 2 branch; no
deployment and no paid models until the source rights, security and cost
gates are reviewed.

## Evidence links

- [v0.1.7 supervised live-job workflow](https://github.com/KaranBarua01/CHUCK/actions/runs/37919353760)
- [v0.1.7 live-job acceptance record](RELEASE-0.1.7-LIVE-JOB-ACCEPTANCE.md)
- [Manual D1 inspection and historic remote-tooling issue](D1_READONLY_INSPECTION.md)
- [65/65 source tests and three dry-runs](https://github.com/KaranBarua01/CHUCK/actions/runs/37942797247)
- [Final verification and deferred gates](PART1_FINAL_VERIFICATION.md)
- [Machine-readable scoped freeze manifest](../config/part1-foundation-freeze.v1.json)
- [Part 1 acceptance gates](PART1_ACCEPTANCE_GATES.md)

**Scoped foundation freeze recorded 2026-10-09; follow-on
Part 2 design still requires separate permission for each external
data source and any new Cloudflare deployment.**

**Source/deployed distinction:** the improved `shared/budget.js`
operation-name check was added *after* the final disabled Cloudflare
API v0.1.7 deployment. It is source-only and must be promoted
through a new guarded release if later needed; current production
research creation remains disabled.
