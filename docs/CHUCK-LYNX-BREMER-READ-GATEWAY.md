# LYNX_MI_01: Bremer Circleback Intelligence private read-only bridge

CHUCK source-only integration. Does NOT enable ingestion, deploy Workers,
provision storage, process new meetings or invoke AI.

## Private service-binding contract
Authenticated POST endpoints (body JSON, no client selector):
- /v1/lynx/bremer/meetings: {"offset":0}, up to 25 archived meetings
- /v1/lynx/bremer/meeting: {"meetingId":"cb_<40hex>","page":0}.
  Pages of 10 Circleback Slack note messages, each capped at 16000 chars,
  plus already-processed deterministic observations, cases, actions, entity
  names and exact short source-evidence excerpts.
- /v1/lynx/bremer/connected: {}, current graph metadata and coverage
- /v1/lynx/bremer/assessments: {}, current strategic assessment list
- /v1/lynx/bremer/assessment: {"assessmentId":"asm_<40hex>"},
  detailed human-review-only assessment, blockers, priority and evidence.

If Layer 2 output does not exist, status not_processed is reported; no
automatic extraction occurs. Strategy views require the SI-503 pilot enabled
in Data Engine, otherwise status pilot_disabled is returned. No fabricated
meeting transcript, AI reasoning or saved recommendations.

Data Engine wrangler adds CHUCK_LYNX_READ_ENABLED=false by default.
Identical CHUCK_LYNX_READ_TOKEN (32-256 characters) must be configured
as a private Worker secret in both the LYNX and Data Engine deployments.
This is a READ-ONLY capability and must NOT reuse Automation's powerful
CHUCK_INTEL_BRIDGE_TOKEN or CHUCK_INTEL_ADMIN_TOKEN. The token is sent in
the X-Chuck-Lynx-Read-Token service-binding header. Never put it in frontend
JavaScript, URL parameters, R2, GitHub or screenshots.

Existing archived original evidence is authoritative: each meeting detail
checks current Bremer-only D1 rows, archived R2 message content hashes,
thread fingerprint, approved channel and Bremer-first-slot eligibility.
Detailed extraction is contract-validated against current source hash and
revision. Connected/strategy results use the existing private authorized
CI-403/SI-503 readers. No new D1 tables, R2 buckets or live Slack fetch.

## Mandatory LYNX security before production activation
1. Add CHUCK_DATA_ENGINE private service binding to existing LYNX Worker.
2. Add a same-origin read-only gateway with real Cloudflare Access JWT
   signature/audience/time verification AND individual actor allowlist.
3. Require a Cloudflare Access application policy limited to approved Bremer
   analysts. The visual SIR/SDR workspace switcher is NOT authentication.
4. Gate the feature independently OFF until Access, secrets, bindings and
   permissions are confirmed. Never make a public unauthenticated proxy.
5. Deploy CHUCK Data Engine before activating the LYNX reader; manual pilot
   against an approved Bremer meeting is required to confirm real data.
6. Keep all automatic source ingestion and AI reasoning disabled.

Smoke: cd chuck-data-engine && npm run check:two-worker.
GitHub PR CI verification precedes merge. Production deployment is a
separate authorized operation and is not performed by source commits.
