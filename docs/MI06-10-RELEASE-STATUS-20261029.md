# CHUCK × LYNX MI06–10 source and deployment status

**2026-10-29: the inactive development code is deployed. Active private rollout remains HOLD.**

This document supersedes earlier statements that no code had been deployed or that read/write secret bindings were missing. It does not enable any feature or authorize another deployment, production configuration change, merge or business pilot.

## Source publication

The user requested publication of the complete current implementation to the existing private repositories:

- [CHUCK development branch](https://github.com/KaranBarua01/CHUCK/tree/codex/mi06-09-gap-completion-20261029)
- [LYNX development branch](https://github.com/khalidhumayun99-droid/lynx/tree/codex/mi06-09-gap-completion-20261029)

The branch is `codex/mi06-09-gap-completion-20261029` in both repositories. Source, contracts, tests, dependency lockfiles, third-party CSS license and engineering documentation are included. Local dependency folders, compiled bundles, raw account metadata, credentials and local verification caches are excluded.

These are development branches. Neither default branch is merged or overwritten by this publication. At publication preparation, CHUCK main was an ancestor of the candidate; LYNX main had 11 commits outside this candidate, including Domain Engine work and retirement of COE OPS. Those changes are preserved on main and require an explicit integration review before a future merge. Publishing this branch does not resolve that divergence or establish that main matches Cloudflare.

No pull request or workflow dispatch is part of this source publication. The inspected workflow definitions do not trigger on this development-branch push. New publication commits include `[skip ci]` as an additional safeguard. A later pull request can trigger checks and requires separate consideration of the user's no-Actions constraint.

## Active Cloudflare code release

| Existing Worker | Active version, 100% traffic | Pre-release rollback reference |
|---|---|---|
| chuck-data-engine | f9934ba0-51b3-4976-a946-080cf35dc8e8 | ee74ffca-1fdf-4b0e-8480-0ff30a5fb77d |
| chuck-automation | 863a702f-71a2-44d9-b760-8b3c315d8c7d | e46852bb-829f-400f-aedd-a78cb489c43a |
| lynx | 34b6489d-0c81-4364-87b3-92afa3cd4712 | c8f7d126-44c0-4eea-a1e7-4f3775d8afdb |

The pre-release LYNX/Data Engine references include the user's secret additions. Older historical pre-secret versions must not be substituted casually. Version rollback does not restore database contents, source objects or independently managed triggers. No rollback was performed or authorized by this document.

Client Intelligence was locally verified and retained at its existing deployed version because its source was unchanged. No unrelated Worker was deployed.

Staged candidate metadata matched the captured live baseline: binding names/types and nested resource identities, plaintext variable hashes, secret binding names/types, runtime compatibility, existing handlers and Durable Object exports. Secret values were never retrieved, logged or rotated. Matching read/write values across Workers are user-confirmed; disabled routes do not provide end-to-end proof of those values.

Traffic was switched using configs containing only Worker name/account. Each deployment explicitly skipped non-versioned settings synchronization. No trigger deployment, queue-consumer mutation, database migration, production data write or new resource creation occurred. Both queue ownership records remained unchanged.

The live LYNX shell returned 200. Seven private MI endpoint families returned disabled 404 responses. Live asset bytes matched the local production build:

- `index-BH-bIq7q.js`: SHA256 `70d4e0f62f618aaa24dccd46576c1fb15e312166074a6b1830a6a56d696a8a4a`
- `index-DWCyX2BQ.css`: SHA256 `cddd64a0baa8b10688ef81d5ec4dd932cb197c8697d4b07fa5a17fbbbb2c28b8`

## Validation

Local verification covers 360 Data Engine tests, 59 Automation tests, 143 Client Intelligence tests and 207 LYNX tests: 769 Node tests, plus the existing worker compatibility checks, TypeScript, Vite build, 12 Chromium suites and four Wrangler dry-runs.

CHUCK development dependency resolutions were updated to Wrangler 4.155.0 after four high-severity advisory entries per CHUCK tooling tree. All changed packages are development dependencies; root dependency declarations and the xlsx runtime package entry are unchanged. Full CHUCK and LYNX npm audits, and the LYNX pnpm 12.3.4 audit, reported zero vulnerabilities after remediation. Local regression/R2 checks and dry-runs were repeated using the patched tooling.

The existing Vite large-chunk warning remains: main JS approximately 1,254 kB, gzip 370 kB. A clean advisory audit does not prove all application code is vulnerability-free. Browser tests use fictional intercepted data; they are not approved-data production pilots.

## Controls and remaining rollout gates

- LYNX private/workspace-write controls remain false. Data Engine private read is false and write remains absent/off.
- Automatic ingestion, connected dispatch admission and MI09 scheduled dispatch remain absent/off. No new MI cron was created.
- Existing unrelated strategy-pilot settings and Automation AI settings were preserved.
- Reuse of securely backend-verified OS sessions/admin privileges is deferred. Existing authorization checks remain in place; no second login system was built.
- Source evidence, immutable case/audit history, actor authorization, idempotency, stale revisions and explicit reviewer checkpoints remain enforced.
- Reported outcomes remain unverified. The Overview explicitly marks independently verified outcomes unavailable; it does not infer sales success from a report.
- Named policy/source-rights/rulebook/capability/retention/incident/budget owners, protected real backup/key custody and recovery procedures, approved-data read/write pilots and business acceptance remain open.
- No new paid API, Worker, database or storage bucket was added. A hard $5 total invoice ceiling is not established by bounded workloads or a zero metered-usage estimate.

**Code publication/deployment and active production acceptance are separate states. Do not enable private workflows merely because this source branch exists.**
