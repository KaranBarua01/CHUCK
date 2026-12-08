# Manual branch cleanup — older than 30 days

Repository: KaranBarua01/CHUCK | Snapshot: 2026-12-08 | Conservative cutoff: strictly before 2026-11-08 00:00 UTC.

**Read-only checklist; no deletion has been performed. Do not delete by age alone.** Keep `main` and `archive/history-2026-12-08-do-not-merge` permanently. The archive contains verified Git ancestry for these candidates, not merely a SHA list. It is not a deployable branch. No PR should be opened from it.

## First batch: 51 candidate branches

Every listed branch had its original archived head SHA rechecked, is not protected, has no open head/base PR and is not in the known workflow-reference hold list. Age evidence is a merged PR timestamp strictly before the cutoff (conservative proof that the exact head existed then) or a verified commit date for a branch already contained in main. These checks do not prove that an old branch is unused by every external system.

**Before each deletion:** verify branch name and current SHA, no running/queued Actions job uses that branch, no release/preview/deployment or external workflow requires it, and the archive remains intact. Current GitHub Actions status-filter responses reported nonzero active counts but returned empty run arrays; the most recent 100 unfiltered runs showed no active jobs. The connector did not expose the GitHub deployments collection. Core Cloudflare Workers Builds were previously verified to use main and version uploads; historical previews and manual dependencies must still be confirmed. Therefore these are conditional candidates, not blanket authorization or an unconditional safety certificate.

[Open branches](https://github.com/KaranBarua01/CHUCK/branches) · [Actions](https://github.com/KaranBarua01/CHUCK/actions) · [Open PRs](https://github.com/KaranBarua01/CHUCK/pulls)

| Done | Exact branch name | Head SHA | Age evidence (UTC) | Proof |
|---|---|---|---|---|
| ☐ | `setup/github-actions-cloudflare` | `c46629fbf48a44186f899b43f6e5c3bca9989ead` | 2026-09-25 | [PR #1](https://github.com/KaranBarua01/CHUCK/pull/1) merged |
| ☐ | `fix/phase1-final-latency-identity` | `69c45c60232f96903bfe3709fbe3ee6031c4c486` | 2026-09-25 | [PR #2](https://github.com/KaranBarua01/CHUCK/pull/2) merged |
| ☐ | `fix/phase1-latency-collapse` | `8cbaf2c51ac274fad6764c68fbb2021fb0bdfc3a` | 2026-09-26 | [PR #3](https://github.com/KaranBarua01/CHUCK/pull/3) merged |
| ☐ | `email-directory-grid-v1` | `c20aad281d83828558d81c11e3d848e2bbae3a36` | 2026-09-28 | Verified ancestor commit date |
| ☐ | `build/3.9.99.8-bridge-master-daily-sync` | `e0b2e2ce7d5eded0f1a07affd22a484b4c6315ae` | 2026-09-28 | [PR #4](https://github.com/KaranBarua01/CHUCK/pull/4) merged |
| ☐ | `feature/cloudflare-diagnostics` | `736d35ce122babfc79390482b63e5d5902cfb1fb` | 2026-10-04 | [PR #6](https://github.com/KaranBarua01/CHUCK/pull/6) merged |
| ☐ | `fix/cloudflare-d1-health-query` | `70759292e00e2b8db15c66e7f714974abdec8aca` | 2026-10-04 | [PR #7](https://github.com/KaranBarua01/CHUCK/pull/7) merged |
| ☐ | `fix/cloudflare-bridge-log-window` | `c568d6ef90af8769196efa7af30531bb09d9dda7` | 2026-10-04 | [PR #8](https://github.com/KaranBarua01/CHUCK/pull/8) merged |
| ☐ | `fix/cleaner-qfr-cpu` | `9d06610f6e56275fa1f1df186f4bf9899a231a87` | 2026-10-07 | [PR #17](https://github.com/KaranBarua01/CHUCK/pull/17) merged |
| ☐ | `fix/selective-worker-deploy` | `28bfc549f53b07876dc310834f053c7775dca6ea` | 2026-10-07 | [PR #19](https://github.com/KaranBarua01/CHUCK/pull/19) merged |
| ☐ | `fix/data-engine-removal-grid` | `2242c7952a664b69b3b618464601ac8b27b30d8b` | 2026-10-07 | [PR #18](https://github.com/KaranBarua01/CHUCK/pull/18) merged |
| ☐ | `fix/outreach-removal-grid` | `acd49808ccd932271215887b304bdaaf1e502e15` | 2026-10-07 | [PR #20](https://github.com/KaranBarua01/CHUCK/pull/20) merged |
| ☐ | `fix/two-worker-boundary-freeze` | `ec86e48814658f553528c70bf43afdea963e01b6` | 2026-10-07 | [PR #21](https://github.com/KaranBarua01/CHUCK/pull/21) merged |
| ☐ | `fix/active-workflow-cancel-routing` | `956a0a181f2bb92794fb245eef2ef0d4638ce36f` | 2026-10-07 | Verified ancestor commit date |
| ☐ | `fix/slack-dedup-retry-lifecycle` | `e4dddb751d92abdd223ec8365face662ca3a14a4` | 2026-10-07 | [PR #22](https://github.com/KaranBarua01/CHUCK/pull/22) merged |
| ☐ | `fix/active-workflow-cancel-routing-v2` | `167a21437372cb5a8d162dd43cb3836e41e4a15b` | 2026-10-07 | [PR #23](https://github.com/KaranBarua01/CHUCK/pull/23) merged |
| ☐ | `hotfix/account-owner-zero-sentinel` | `4702445978660f19e8373aa165ea75bc0ce04683` | 2026-10-07 | [PR #24](https://github.com/KaranBarua01/CHUCK/pull/24) merged |
| ☐ | `feat/inj-int-001-circleback-ingestion` | `d4ea40157a0fce66f886d26fb6f13c2c34e45a1f` | 2026-10-20 | [PR #29](https://github.com/KaranBarua01/CHUCK/pull/29) merged |
| ☐ | `chore/inj-int-001-d1-binding` | `17213ac395165471f9af6c212cc8e9307dca0566` | 2026-10-20 | [PR #31](https://github.com/KaranBarua01/CHUCK/pull/31) merged |
| ☐ | `fix/inj-int-001-isolate-domain-engine-db` | `c5379c9a015bccb09c31896fdbe1a8155221be57` | 2026-10-20 | [PR #32](https://github.com/KaranBarua01/CHUCK/pull/32) merged |
| ☐ | `feat/inj-int-001-shared-d1-isolation` | `85b44a6ede5337f21672d9edc925d20cddf11ac8` | 2026-10-20 | [PR #33](https://github.com/KaranBarua01/CHUCK/pull/33) merged |
| ☐ | `feat/inj-int-001-slack-access-diagnostic` | `f08f4493fea044dd340e8ceb5665804ed97e9c42` | 2026-10-20 | [PR #34](https://github.com/KaranBarua01/CHUCK/pull/34) merged |
| ☐ | `feat/inj-int-001-readonly-bridge-preflight` | `6a504aaeb3e97e09a751bc51687543c6a2188549` | 2026-10-20 | [PR #35](https://github.com/KaranBarua01/CHUCK/pull/35) merged |
| ☐ | `fix/inj-int-001-circleback-reliability` | `94a3195879f47b292bee94df7d523b393c5d9266` | 2026-10-20 | [PR #36](https://github.com/KaranBarua01/CHUCK/pull/36) merged |
| ☐ | `fix/inj-int-001-source-reclassification` | `98e138c4827520d112cc9fcc208c4b62730a9aa7` | 2026-10-20 | [PR #37](https://github.com/KaranBarua01/CHUCK/pull/37) merged |
| ☐ | `feat/inj-int-001-client-confirmations` | `f462cdb478e60adddc823714b8a395ece54099f3` | 2026-10-20 | [PR #38](https://github.com/KaranBarua01/CHUCK/pull/38) merged |
| ☐ | `feature/data-collection-cb-bremer-archive` | `84bf216ebbdc0c6249b375497997ef3c67f36183` | 2026-10-21 | [PR #39](https://github.com/KaranBarua01/CHUCK/pull/39) merged |
| ☐ | `feature/data-collection-cb-single-thread-pilot` | `01934f9d05b770afc1fd47503d293460d1cb02ba` | 2026-10-21 | [PR #40](https://github.com/KaranBarua01/CHUCK/pull/40) merged |
| ☐ | `fix/cb-pilot-source-fingerprint-diagnostics` | `ceec6d115f0396b4a524e78397392b7f4183db2a` | 2026-10-21 | [PR #41](https://github.com/KaranBarua01/CHUCK/pull/41) merged |
| ☐ | `fix/cb-pilot-stable-source-fingerprint` | `fc84ba3c42d444fa5abae357e1fe155542e59306` | 2026-10-21 | [PR #42](https://github.com/KaranBarua01/CHUCK/pull/42) merged |
| ☐ | `feature/ci-101-106-universal-intelligence-contract` | `ba2767e76134821ccc06226ac544547314373131` | 2026-10-21 | [PR #43](https://github.com/KaranBarua01/CHUCK/pull/43) merged |
| ☐ | `feature/ci-201-207-no-ai-extractor` | `65bd19e6541cb10ced00b7cfa21549d97f037e15` | 2026-10-21 | [PR #44](https://github.com/KaranBarua01/CHUCK/pull/44) merged |
| ☐ | `feature/ci-301-306-r2-intelligence-integration` | `fef330f0de05ac8b7c3a3d8d1ed6793c4e18fa3b` | 2026-10-21 | [PR #45](https://github.com/KaranBarua01/CHUCK/pull/45) merged |
| ☐ | `feature/github-deploy-client-intelligence` | `fee4dbce87c1c02f26659e03604cac6a972a2f94` | 2026-10-21 | [PR #46](https://github.com/KaranBarua01/CHUCK/pull/46) merged |
| ☐ | `feature/ci-401-connected-identity` | `53e69b191556540e2440ef8665e9c8e0963ae27f` | 2026-10-21 | [PR #47](https://github.com/KaranBarua01/CHUCK/pull/47) merged |
| ☐ | `feature/ci-402-connected-graph` | `83921484f908037bab29d80feff9aff4a390837d` | 2026-10-21 | [PR #48](https://github.com/KaranBarua01/CHUCK/pull/48) merged |
| ☐ | `feature/ci-403-connected-r2-persistence` | `e66d97c6c4596ca01c4e043e9e2dce28cc26b456` | 2026-10-22 | [PR #49](https://github.com/KaranBarua01/CHUCK/pull/49) merged |
| ☐ | `feature/si-501-strategic-rulebook` | `613d941ed540af37334eb1605646dfdb48f2d7cd` | 2026-10-22 | [PR #50](https://github.com/KaranBarua01/CHUCK/pull/50) merged |
| ☐ | `feature/si-502-opportunity-risk-decision` | `3e5044807775206bd364cec516d2e38da7a85f49` | 2026-10-22 | [PR #51](https://github.com/KaranBarua01/CHUCK/pull/51) merged |
| ☐ | `feature/si-503-strategic-memory` | `cb5d94cca0f9fa7b293946a053268aa08cc72350` | 2026-10-22 | [PR #52](https://github.com/KaranBarua01/CHUCK/pull/52) merged |
| ☐ | `feature/lynx-bremer-private-read` | `83c89fbed6a73c4a879097607d3e8123b611aba0` | 2026-10-22 | [PR #53](https://github.com/KaranBarua01/CHUCK/pull/53) merged |
| ☐ | `mi-01-bremer-live-pilot-20261022` | `eacd6021c06a5279ec9109497c0cd318fe7427b2` | 2026-10-22 | [PR #54](https://github.com/KaranBarua01/CHUCK/pull/54) merged |
| ☐ | `mi-01-github-actions-live-pilot-20261022` | `b8d5fedfd31f3d742540d6c0cadc998120a02a61` | 2026-10-22 | [PR #55](https://github.com/KaranBarua01/CHUCK/pull/55) merged |
| ☐ | `mi-01-fives-owner-control-command-20261022` | `efa7ca3b9ca24cf203798e02552c04e56324a7c9` | 2026-10-22 | [PR #56](https://github.com/KaranBarua01/CHUCK/pull/56) merged |
| ☐ | `mi-02-workspace-contract-v1-20261022` | `ebef70336f0954dccb6bb61efdc5e92a94a709b8` | 2026-10-22 | [PR #57](https://github.com/KaranBarua01/CHUCK/pull/57) merged |
| ☐ | `mi-03-published-strategy-read-20261022` | `b75e20061a112334aedb7a81eeb70b8b078722eb` | 2026-10-22 | [PR #58](https://github.com/KaranBarua01/CHUCK/pull/58) merged |
| ☐ | `mi-05-paginated-evidence-explorer-20261023` | `3a7d354a7228f3e29e97dd27d3fdf6cf8233d589` | 2026-10-23 | [PR #59](https://github.com/KaranBarua01/CHUCK/pull/59) merged |
| ☐ | `feature/chuck-steps123-release-20261107` | `b7d9c701e83f3f643263616ccca237373fc5fdb0` | 2026-11-06 | [PR #64](https://github.com/KaranBarua01/CHUCK/pull/64) merged |
| ☐ | `fix/meeting-finder-identity-selection-20261107` | `d4bdb69cc5d65d6232a8b98d95fc7eafa85416e3` | 2026-11-06 | [PR #65](https://github.com/KaranBarua01/CHUCK/pull/65) merged |
| ☐ | `fix/meeting-finder-detail-dropdown-20261107` | `89ff9a099af5fbaba96382cbd3791dd950ea4aa1` | 2026-11-06 | [PR #66](https://github.com/KaranBarua01/CHUCK/pull/66) merged |
| ☐ | `fix/meeting-finder-directional-pairs-20261107` | `70350a25f47a594bd5bba626a0eedf4bc317cf87` | 2026-11-06 | [PR #67](https://github.com/KaranBarua01/CHUCK/pull/67) merged |

## Keep / hold: 57 original branches + archive

Do not delete these, irrespective of age. Some contain substantial unmerged work or explicit workflow references. Any new branch absent from this snapshot must be investigated separately.

| Branch | Reason | Open PRs |
|---|---|---|
| `archive/history-2026-12-08-do-not-merge` | Permanent recovery anchor | — |
| `architecture/stage1-deep-audit-20261119` | KEEP_UNRECONCILED | — |
| `audit/qbo-active-atl-tl-roster-20261112` | KEEP_UNRECONCILED | — |
| `audit/sagi-account-mapping-20261112` | KEEP_UNRECONCILED | — |
| `codex/mi06-09-gap-completion-20261029` | KEEP_UNRECONCILED | — |
| `cqi/linkup-s2-response-guard-source-only` | KEEP_OPEN_PR | #28, #27 |
| `cqi/m10-atl-confirmed-binding-gate-source-only` | KEEP_OPEN_PR | #28 |
| `cqi/slack-two-stage-review` | KEEP_OPEN_PR | #27, #25 |
| `data/circleback-first-100-20261023` | KEEP_UNRECONCILED | — |
| `experiment/bridge-four-phase-cpu` | KEEP_UNRECONCILED | — |
| `experiment/bridge-indexed-staging` | KEEP_OPEN_PR | #15, #13 |
| `feat/championship-step07-performance-sagi-20261118` | KEEP_UNRECONCILED | — |
| `feat/inj-int-002-client-thread-confirmations` | KEEP_UNRECONCILED | — |
| `feat/lynx-superadmin-mapping-adapter-20261114` | HOLD_WORKFLOW_REFERENCE | — |
| `feat/qbo-admin-override-archive-guard-20261113` | HOLD_WORKFLOW_REFERENCE | — |
| `feat/qbo-company-wide-command-access-20261113` | KEEP_UNRECONCILED | — |
| `feat/qbo-insights-freshness-readiness-20261111` | KEEP_OPEN_PR | #76 |
| `feat/sagi-01-bremer-api-probe-20261112` | HOLD_WORKFLOW_REFERENCE | — |
| `feat/sagi-33-hourly-ist-20261113` | HOLD_WORKFLOW_REFERENCE | — |
| `feat/sagi-33-workspaces-20261112` | HOLD_WORKFLOW_REFERENCE | — |
| `feat/sagi-bremer-d1-ingestion-20261113` | HOLD_WORKFLOW_REFERENCE | — |
| `feat/sagi-desc-30-page-backfill-20261113` | HOLD_WORKFLOW_REFERENCE | — |
| `feat/sagi-live-api-gateway-20261112` | HOLD_WORKFLOW_REFERENCE | — |
| `feature/autopilot-5-step` | KEEP_OPEN_PR | #16 |
| `feature/bridge-directory-first` | KEEP_OPEN_PR | #15, #14 |
| `feature/canonical-client-id-safe-adoption-20261201` | KEEP_OPEN_PR | #308 |
| `feature/chuck-meeting-finder-step1-20261106` | KEEP_OPEN_PR | #61 |
| `feature/chuck-meeting-finder-step2-20261107` | KEEP_OPEN_PR | #63 |
| `feature/chuck-qfr-scheduler-step3-20261107` | KEEP_OPEN_PR | #62 |
| `feature/email-directory-routing` | KEEP_UNRECONCILED | — |
| `feature/meeting-lookup-low-ai-v1-20261111` | KEEP_OPEN_PR | #72 |
| `fix/appearance-json-v2` | KEEP_UNRECONCILED | — |
| `fix/appearance-semicolon-v2` | KEEP_UNRECONCILED | — |
| `fix/circleback-evidence-receipt-approved-client-20261104` | KEEP_OPEN_PR | #60 |
| `fix/master-appearances-invariant` | KEEP_UNRECONCILED | — |
| `fix/qbo-canonical-audit-local-binding-20261113` | KEEP_UNRECONCILED | — |
| `fix/qfr-outcome-ops-channel-20261120` | KEEP_UNRECONCILED | — |
| `fix/remove-unusable-contacts` | KEEP_OPEN_PR | #13 |
| `fix/sagi-33-individual-cloudflare-secrets-20261112` | HOLD_WORKFLOW_REFERENCE | — |
| `main` | KEEP_MAIN | #308, #300, #76, #72, #63, #62, #61, #60, #25, #16, #14 |
| `mi-05-complete-evidence-20261023` | KEEP_UNRECONCILED | — |
| `mi-06-cases-feedback-source-20261023` | KEEP_UNRECONCILED | — |
| `ops/lynx-otp-d1-readiness-20261113` | KEEP_UNRECONCILED | — |
| `ops/lynx-qbo-readgrant-20261113` | KEEP_UNRECONCILED | — |
| `ops/sagi-bremer-first-page-d1-20261113` | KEEP_UNRECONCILED | — |
| `ops/sagi-bremer-one-shot-cron-20261113` | HOLD_WORKFLOW_REFERENCE | — |
| `ops/sagi-immediate-accelerated-backfill-20261113` | HOLD_WORKFLOW_REFERENCE | — |
| `ops/sagi-secret-postdeploy-audit-20261112` | KEEP_UNRECONCILED | — |
| `ops-ownership-snapshot-20261127` | KEEP_OPEN_PR | #300 |
| `phase2/market-intelligence` | KEEP_UNRECONCILED | — |
| `phase2/market-intelligence-collection` | KEEP_UNRECONCILED | — |
| `probe/sagi-desc-999-live-20261113` | KEEP_UNRECONCILED | — |
| `probe/sagi-fast-d1-live-counts-20261113` | KEEP_UNRECONCILED | — |
| `probe/sagi-first-page-verify-20261113` | KEEP_UNRECONCILED | — |
| `probe/sagi-lynx-live-diagnostics-20261113` | KEEP_UNRECONCILED | — |
| `probe/sagi-sort-lynx-http-20261113` | KEEP_UNRECONCILED | — |
| `test/cloudflare-builds-preview-config-v2-20261116` | KEEP_UNRECONCILED | — |
| `test/cloudflare-builds-smoke-20261116` | KEEP_UNRECONCILED | — |

## Other 258 archived cleanup candidates

Not in this first batch: merge date is newer than cutoff, or age is not proven by the conservative filter. Leave them for a later cleanup. The authoritative full recovery ledger is [branch-manifest.json](branch-manifest.json). See [pull-request-ledger.json](pull-request-ledger.json) for PR history.

- `architecture/stage2-unified-data-20261120`
- `architecture/stage3-code-migration-20261120`
- `architecture/stage3-finalization-20261120`
- `architecture/stage4-close-with-history-retained-20261120`
- `architecture/stage4-empty-table-retirement-20261120`
- `atl-qbo-recording-slack-correction`
- `chore/qbo-r2-bucket-binding-20261112`
- `chore/remove-one-shot-pm-registration-20261113`
- `chore/stage4-safety-gates-20261120`
- `chuck/mis-additive-meeting-intelligence-schema`
- `chuck/mis-discrepancy-and-canonical-20261203`
- `chuck/mis-report-evidence-20261203`
- `chuck/mis-viktor-receiver-20261203`
- `chuck/ops-eod-pm-5pm-ct`
- `ci/cloudflare-builds-parity-and-actions-reduction-20261116`
- `cleanup/qbo-final-source-sql-boundary-20261123`
- `cleanup/qbo-meeting-catalog-canonical-only-20261123`
- `cleanup/qbo-ops-audit-compat-isolation-20261123`
- `cleanup/qbo-remove-data-engine-legacy-sql-20261123`
- `cleanup/qbo-reschedule-compat-isolation-20261123`
- `cleanup/qbo-sdr-reminders-compat-isolation-20261123`
- `cleanup/qbo-season-legacy-stage-only-20261123`
- `cleanup/qbo-store-approval-test-isolation-20261123`
- `cleanup/remove-temporary-sharepoint-upload-probe`
- `cleanup/sagi-bremer-temporary-cron-20261113`
- `diagnostics/qbo-active-reviewers-roster-20261112`
- `docs/championship-step01-contract-20261117`
- `feat/activate-qbo-canonical-meeting-operations-20261113`
- `feat/admin-control-mappings-20261111`
- `feat/canonical-final-cutover-20261119`
- `feat/canonical-operational-read-cutover-20261119`
- `feat/canonical-ops-cutover-stage1-20261119`
- `feat/canonical-ops-cutover-stage2-20261119`
- `feat/canonical-stage3-evidence-and-cutover-20261119`
- `feat/canonical-writes-verified-20261119`
- `feat/championship-step02-identity-20261117`
- `feat/championship-step03-ledger-20261117`
- `feat/championship-step04-races-20261117`
- `feat/championship-step05-targets-20261117`
- `feat/championship-step06-dashboard-20261117`
- `feat/championship-step08-client360-20261118`
- `feat/championship-step09-ops-control-20261118`
- `feat/championship-step10-race-control-20261118`
- `feat/chuck-lynx-otp-dm-20261113`
- `feat/chuck-numeric-registries-20261119`
- `feat/chuck-owner-superadmin-overlay-20261114`
- `feat/coe-client-verification-storage-20261117`
- `feat/company-wide-qfr-reschedule-20261126`
- `feat/data-engine-canonical-intake-read-20261123`
- `feat/dual-role-superadmin-only-write-20261116`
- `feat/enable-private-qbo-insights-20261112`
- `feat/general-insights-leaderboards-20261117`
- `feat/lynx-insights-identity-access`
- `feat/lynx-pm-original-workflow-bridge-20261126`
- `feat/management-qbo-live-readiness-20261112`
- `feat/meeting-cancellation-20261204`
- `feat/meeting-ops-staging-20261119`
- `feat/meeting-outcome-ledger-20261118`
- `feat/numeric-identity-stage1-readonly-20261119`
- `feat/numeric-identity-stage2-20261119`
- `feat/numeric-identity-stage3-20261119`
- `feat/ops-followups-slack-pilot-20261119`
- `feat/ops-meeting-update-pilot-20261113`
- `feat/ops-nda-rfq-cards`
- `feat/public-qbo-leaderboard-20261112`
- `feat/qbo-a-series-rid-live-r2-20261112`
- `feat/qbo-activate-official-d1-pilot-20261113`
- `feat/qbo-activity-journal-v1-20261123`
- `feat/qbo-activity-pm-callback-sdr-reminders-20261123`
- `feat/qbo-atl-followup-schedule-20261123`
- `feat/qbo-bridge-outbound-routing-20261123`
- `feat/qbo-canonical-meeting-updates-20261113`
- `feat/qbo-client-invited-pm-confirmation-20261113`
- `feat/qbo-company-live-access-v2-20261113`
- `feat/qbo-direct-two-table-runtime-20261123`
- `feat/qbo-insights-private-read`
- `feat/qbo-production-d1-bridge-20261113`
- `feat/qbo-r2-archive-approval-ops-only-20261112`
- `feat/qbo-step1-canonical-championship-sources-20261123`
- `feat/qbo-strict-retirement-prep-20261123`
- `feat/qbo-time-and-reschedule-20261113`
- `feat/qbo-two-table-cutover-stage1-20261123`
- `feat/qbo-two-table-reschedule-identity-20261123`
- `feat/reschedule-live-client-date-picker-20261113`
- `feat/sagi-call-logs-d1-20261112`
- `feat/sdr-callback-quick-reschedule-20261123`
- `feat/sdr-enrollment-confirmation`
- `feat/sdr-login-repair`
- `feat/sdrtl-joining-dates-sdr-onboarding-20261120`
- `feat/sdrtl-management-schema-20261120`
- `feat/sdrtl-scoped-organization-adapter-20261120`
- `feat/sdrtl-v2-inline-schema-20261120`
- `feat/viktor-daily-rsvp-20261207`
- `feature/atl-delegated-followup-20261203`
- `feature/atl-shared-meetings-20261203`
- `feature/cleaner-ops-physical-consolidation-20261201`
- `feature/cleaner-selected-client-id-20261201`
- `feature/coe-dashboard-account-attribution-20261130`
- `feature/coe-dashboard-analytics-20261130`
- `feature/coe-executive-intelligence-20261130`
- `feature/coe-insights-views-20261130`
- `feature/coe-intelligence-admin-access-20261130`
- `feature/coe-intelligence-team-access-20261130`
- `feature/enable-qfr-scheduled-refresh-4x-daily-20261111`
- `feature/find-meeting-today-date-switch-20261111`
- `feature/integer-response-id-preflight-20261201`
- `feature/management-eod-operator-preview-20261125`
- `feature/management-eod-v2-20261125`
- `feature/pm-meeting-assignment-20261127`
- `feature/qbo-canonical-client-linkage-20261201`
- `feature/qbo-conditional-two-step-intake-v2`
- `feature/qbo-intake-modal-phase1`
- `feature/qbo-meeting-approval-routing-v1`
- `feature/qbo-tracker-test-d1`
- `feature/qbo-unified-meeting-catalog-20261113`
- `feature/qfr-retirement-d1-primary-20261201`
- `feature/sdr-meeting-confirmation-sop`
- `feature/story-followup-journey-20261202`
- `feature/story-sdr-reschedule-20261202`
- `feature/workbook-canonical-numeric-id-20261201`
- `feature/workbook-integer-primary-key-20261201`
- `fix/canonical-atomic-sqlite-test-20261119`
- `fix/championship-source-test-compat-isolation-20261123`
- `fix/chuck-superadmin-owner-only-20261119`
- `fix/coe-atl-retain-accounts-20261120`
- `fix/coe-bridge-master-no-daily-cap`
- `fix/coe-bridge-pending-only`
- `fix/confirmed-followup-stops-planning-20261126`
- `fix/ct-booked-vs-aligned-reports-20261119`
- `fix/developer-messaging-slack-diagnostics`
- `fix/distinct-meeting-dispositions-20261204`
- `fix/employee-login-repair-20261202`
- `fix/find-meeting-channel-members-read-20261113`
- `fix/insights-integer-response-id-contract-20261202`
- `fix/insights-sdr-cluster-access`
- `fix/karan-pm-stale-self-sdr-20261114`
- `fix/karan-pm-transfer-validation-20261114`
- `fix/lynx-sdr-login-provisioning`
- `fix/management-eod-all-qbo-ct-20261119`
- `fix/management-eod-company-channel-20261125`
- `fix/meeting-finder-return-origin-channel-20261111`
- `fix/pm-assignment-sql-authorized-actors-20261201`
- `fix/pm-initial-role-reassign-leads-20261201`
- `fix/pm-role-runner-unauthorized-test-20261113`
- `fix/qbo-achievement-and-booked-date-20261130`
- `fix/qbo-activity-meetings-only-20261123`
- `fix/qbo-admin-d1-safe-source-guard-20261120`
- `fix/qbo-all-atl-approval-recording-name`
- `fix/qbo-archive-id-reservation-20261125`
- `fix/qbo-auto-sdr-followup-on-approval-20261123`
- `fix/qbo-canonical-audit-local-binding-resume-20261113`
- `fix/qbo-canonical-audit-query-diagnostics-20261113`
- `fix/qbo-canonical-audit-sql-parens-20261113`
- `fix/qbo-canonical-plan-fixtures-activity-backed-20261123`
- `fix/qbo-delivery-claim-multitrigger-20261123`
- `fix/qbo-deploy-approval-and-reschedule-test-fixtures-20261123`
- `fix/qbo-deploy-canonical-stage2-approval-regression-20261123`
- `fix/qbo-future-meetings-yymmdd-serial-20261120`
- `fix/qbo-nda-delivery-diagnostics`
- `fix/qbo-ops-handoff-no-approval-record-link-20261112`
- `fix/qbo-ops-pm-thread-with-recording-20261113`
- `fix/qbo-ops-stage-shadow-synchronization-20261123`
- `fix/qbo-prod-bridge-nonapproved-retention-regression-20261123`
- `fix/qbo-prod-live-schema-diagnostics-20261113`
- `fix/qbo-prod-nullable-stage-flags-20261113`
- `fix/qbo-prod-validate-live-table-contract-20261113`
- `fix/qbo-recording-reference`
- `fix/qbo-recordings-thread-only`
- `fix/qbo-replay-failed-nda-on-schedule`
- `fix/qbo-reschedule-clients-with-meetings-by-date-20261113`
- `fix/qbo-reschedule-slack-command-pilot-20261113`
- `fix/qbo-retirement-fk-drop-order-20261123`
- `fix/qbo-rid-migration-d1-statement-batch-20261112`
- `fix/qbo-sdr-mentions-private-channels-20261112`
- `fix/qbo-sdr-name-fallback-20261113`
- `fix/qbo-sdr-rating-after-upload`
- `fix/qbo-single-slack-recording-100mb`
- `fix/qbo-slack-file-input-object-ref`
- `fix/qbo-smoke-precise-d1-error`
- `fix/qbo-smoke-trigger-prepared-statements`
- `fix/qbo-strict-catalog-no-legacy-join-20261123`
- `fix/qbo-strict-postapproval-and-d1-invariants-20261123`
- `fix/qbo-strict-preflight-existing-meeting-20261123`
- `fix/qbo-tracker-dev-runtime-date`
- `fix/qbo-tracker-exact-schema-indexes`
- `fix/qbo-tracker-inspect-after-partial-migration`
- `fix/qbo-tracker-localhost-dev-binding`
- `fix/qbo-tracker-temporary-dev-diagnostics`
- `fix/qbo-unified-dated-ids-standalone-ops-20261125`
- `fix/qfr-cron-assertion-20261119`
- `fix/qfr-meeting-approval-sync-20261201`
- `fix/qfr-pm-outcome-shadow-trigger-success-20261123`
- `fix/reconcile-production-qfr-hotfix-20261201`
- `fix/restore-ops-confirmations-20261123`
- `fix/sagi-500x15-backfill-20261113`
- `fix/sagi-cloudflare-manual-redirect-20261112`
- `fix/sdr-callback-modal-dispatch-20261123`
- `fix/sdr-callback-submit-two-step-20261123`
- `fix/sdr-confirmation-final-reminder-state`
- `fix/sdr-member-id-verification`
- `fix/sharepoint-probe-use-configured-site-id`
- `fix/strict-qbo-trigger-counts-20261123`
- `fix/viktor-identity-validation-20261204`
- `karan/client-team-wide-five-history-20261207`
- `karan/sdrtl-account-atl-parser-20261207`
- `migration/admin-security-schema-20261119`
- `mis/compact-eod-format-20261204`
- `mis/enable-viktor-evidence-production-20261203`
- `mis/eod-progress-and-inline-viktor-routing-20261204`
- `mis/final-viktor-live-calendar-contract-20261203`
- `mis/viktor-compact-footer-receiver-20261203`
- `ops/compact-journey-reports`
- `ops/daily-meeting-threads-phase1`
- `ops/karan-coe-to-pm-transfer-20261114`
- `ops/karan-role-readonly-dependency-details-20261114`
- `ops/qbo-canonical-readonly-audit-20261113`
- `ops/qbo-pilot-sdr-compatible-mapping`
- `ops/qbo-self-coe-atl-candidates`
- `ops/qbo-self-mapping-inspect`
- `ops/register-pedro-baruch-sergio-as-pm-20261113`
- `ops/verify-pm-audit-entries-20261113`
- `pilot/qbo-modal-test-channel-only`
- `pilot/qbo-self-role-nondisruptive-override`
- `policy/admin-business-edit-20261119`
- `probe/sagi-sorted-worker-read-20261113`
- `qbo-durable-delivery-reconciliation`
- `qbo-indexed-event-delivery`
- `release/championship-identity-readonly-20261118`
- `release/chuck-parallel-report-pilot-20261119`
- `release/data-engine-canonical-only-20261123`
- `release/enable-lynx-otp-dispatch-20261113`
- `release/lynx-owner-preview-bridge-20261120`
- `release/owner-only-admin-apply-20261120`
- `release/qbo-canonical-master-trigger-20261123`
- `release/qbo-canonical-minify-20261123`
- `release/qbo-canonical-view-cutover-20261123`
- `release/qbo-frozen-identity-evidence-20261123`
- `release/qbo-identity-canonical-cutover-20261123`
- `release/qbo-prune-dead-legacy-bundle-20261123`
- `release/qbo-retire-data-engine-legacy-20261123`
- `release/qbo-retire-forward-sync-triggers-20261123`
- `release/qbo-retire-legacy-identity-links-20261123`
- `release/qbo-retire-legacy-shadows-20261123`
- `release/qbo-strict-two-tables-20261123`
- `release/qbo-tracker-test-canonical-view-20261123`
- `release/sagi-30x999-backfill-20261113`
- `release/sagi-33-activate-20261113`
- `retire/qbo-final-physical-tables-20261123`
- `retire/qbo-freeze-all-legacy-evidence-20261123`
- `retire/qbo-readonly-legacy-views-20261123`
- `revert/ops-followup-slack-ui-188`
- `rfq-dev-scoped-chuck-messaging`
- `security/lynx-humayun-superadmin-20261204`
- `test/qbo-championship-strict-only-20261123`
- `test/qbo-intake-links-smoke`
- `test/qbo-ops-confirmation-bridge-20261123`
- `test/qbo-strict-release-guard-20261123`
- `test/sharepoint-call-recordings-write-probe-20261110`

## Recovery

Use the exact branch head in the manifest: fetch the archive branch, then create a branch at the original SHA. Do not merge the archive into main. Do not delete the archive. If any head SHA has changed, do not delete that branch until re-audited and newly anchored.
