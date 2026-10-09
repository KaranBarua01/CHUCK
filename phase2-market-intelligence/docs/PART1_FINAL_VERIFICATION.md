# Chuck Phase 2 Part 1 — Final Foundation Verification (candidate)

**State:** PENDING SOURCE-ONLY CI AND FREEZE CONFIRMATION. No deployment is
authorized by this verification. Nothing here starts crawling, AI or research.

## Acceptance matrix

| Gate | Type | Expected result |
| --- | --- | --- |
| Migration FK/check/uniqueness and evidence-link integrity | In-memory SQLite | Invalid writes rejected |
| Duplicate cancellation concurrent calls | Simulated concurrent HTTP calls on serialized SQLite model | Exactly one cancellation audit |
| Same idempotency key concurrent calls | Simulated concurrent HTTP calls | At most one created job, one planning audit, one quota |
| Wrong owner, forged role, malformed/oversized request | In-memory API integration | No unauthorized job read, audit or quota |
| Daily quota, expiry and shutdown | Unit/integration | Invalid limits fail closed; no writes after expiry |
| Phase 1 isolation | Repo tree SHA + source config review | No Phase 1 source/workflow/main changes |
| Zero-activity future Workers | Config and local handlers | Collector & Analyst remain 404, no queued jobs |
| Activation safety | Phase2-only GitHub workflow | Historical acceptance and failed D1 audit workflows retired |
| Operator live test | User PowerShell + GitHub guarded release | Already passed; 1 job cancelled |
| D1 read-only accounting | Operator Cloudflare D1 Console screenshot | Already passed; 1 job, 2 audits, zero evidence/docs/observations |
| API post-rollback | User read-only GET | Already passed: active=false, expiresAt=null |
| Cloudflare plan cost target | Explicit stop rules | No price guarantee; no paid calls enabled |
| Release handoff | GitHub | Explicitly separate accepted foundation from future production gates |

## Technical limits of this test

* SQLite tests use Node's in-memory SQLite API. Simultaneous API calls
  against a serialized adapter do **not** establish correctness under
  independent concurrent Cloudflare D1 requests; this remains future
  operational testing before unrestricted job creation.
* The manual D1 Console result is a live snapshot, not a full
  foreign-key proof or tamper-evident ledger.
* Daily planning quotas cap *requests*, not dollars. $5 remains a budget
  target, not a Cloudflare billing lock.
* The single bearer-token operator is not a replacement for signed
  multiuser LYNX identity and reviewer delegation.
* A failed GitHub Wrangler remote D1 read has a manual D1 Console fallback
  and is recorded as unresolved tooling; not silently reclassified success.

## Freeze sequence

1. Add source-only tests and archive/retire the one-shot activation workflows.
2. Verify changes affect only the isolated Phase 2 directory and the two
   Phase-2-only GitHub Actions workflow files.
3. Pass tests and all three Worker Wrangler dry-runs in GitHub without
   deploying anything.
4. Record the CI results, evidence links, known deferrals and security
   boundaries in the freeze manifest/handoff. Only then change the
   **scoped single-operator foundation** state to frozen and signed off.
5. Do not merge to main or enable Phase 2 collection/AI. Part 2 source
   architecture work may begin on a separate Phase 2 branch after freeze.

**This is a freeze candidate; 94% remains an estimate until these gates pass.**
