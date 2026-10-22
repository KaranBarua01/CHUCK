# CHUCK x LYNX MI-02: Universal Workspace Contract (v1)

Status: **pure shared contract and validators; not a deployed API or approved business conclusion**.
Owner: CHUCK (shared/workspace-contract/v1); consumer: future LYNX server gateway, case store and UI.
Scope: First internal live scope Bremer; external market cases **do not require a client**.

## Why this exists

The five LYNX Market Intelligence areas will use one connected record vocabulary rather than different unlinked dashboards. The current CHUCK CI-401/402/403 extraction and graph, and SI-501/502/503 strategic contracts remain **unchanged**. MI-02 adds new envelopes and a narrow immutable source-locator adapter; it does not relabel existing IDs, authorize web crawling or retrofit existing R2 objects.

Only authorized private server services may resolve an original source, persist a case, apply permission checks, or decide if an event is accepted. **Passing JSON validation is not proof of factual accuracy, source rights, business outcome or authorization.**

## The six versioned envelopes

| Schema file | Envelope marker | Contract purpose |
| --- | --- | --- |
| `case.schema.json` | `CHUCK_INTELLIGENCE_CASE/v1` | Question, hypothesis, contextual roles, evidence/observation refs, demand/fit/accessibility, blockers, review history |
| `event.schema.json` | `CHUCK_CASE_EVENT/v1` | One explicit **decision**, **action** or **outcome** with actor, timestamps, idempotency and verified-state separation |
| `source.schema.json` | `CHUCK_EXTERNAL_SOURCE/v1` | External publisher/URL/lineage/rights/scope, pinned content and source-backed standalone observations |
| `capability.schema.json` | `CHUCK_CAPABILITY_PROFILE/v1` | Scope-specific process/material/application/limit evidence, including literal `unknown` capability |
| `assessment.schema.json` | `CHUCK_CASE_ASSESSMENT/v1` | Case and source versions, rulebook, evidence for/against, separate demand/fit/accessibility, human-review proposal |
| `policy.schema.json` | `CHUCK_WORKSPACE_POLICY/v1` | Explicit grant matrix, deny-by-default roles and scope grants; **not** an authentication mechanism |

All six use JSON Schema 2020-12 shape declarations and reject unknown top-level or nested fields. `index.mjs` exports:

```js
validateCase(value)
validateEvent(value)
validateExternalSource(value)
validateCapability(value)
validateAssessment(value)
validatePolicy(value)
adaptConnectedEvidence(connectedClaim.support)
authorizeWorkspaceRead(policy, serverVerifiedActor, {recordScope,dependencyScopes})
```

The six `validate*` functions return `{ok:boolean, errors:string[]}` with no persistence or network side effects. `WORKSPACE_SCHEMAS` and `WORKSPACE_CONTRACT_VERSION` identify the six schemas and this protocol version. The adapter returns typed immutable evidence span references; it throws on invalid original support. No new package is required.

## Pinned record, scope and source evidence

This example is entirely fictional; it does not disclose an archived meeting identifier. A `RecordRef` is always:

```json
{
  "domain": "internal",
  "recordId": "cb_1111111111111111111111111111111111111111",
  "revision": 1,
  "contentHash": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

The optional `origin` on an evidence reference preserves CI's existing `ref_kind` and `ref_id`. A source locator also carries `unitId`, `unitVersion`, `evidenceId`, `startOffset`, `endOffset`; offsets use the original source unit and must have `startOffset < endOffset`. The adapter never rewrites the original source ID, hash, message ID/version, offset or CI/SI rule identifier. A future R2-backed handler must independently verify the pinned source exists, is current enough for the requested view and is permitted to the requester.

`Scope` is `{ "visibility": "company_internal" }` or `{ "visibility": "client_private", "clientId": "bremer" }`. A broad label is **not** a security grant. External-only research can be company-internal without being associated with Bremer. Access to a record requires access to all *authoritatively resolved* restricted dependencies as well as the record itself; mixed-scope records must never disclose a private dependency through a less-restricted case.

## Case semantics

A case is **a research question, not a deal**. Its `domain` is `internal`, `external`, or `combined`, and it may have no verified capabilities, no observed opportunity and no client. The `ownerId` is a responsibility label, not proof of authentication. `companyRoles` are stored *on the case*, allowing the same `cid_...` company to be buyer in one case and supplier in another. A single immutable observation reference may be linked to multiple cases without duplicating its evidence or changing its stance globally.

Four lifecycle/review fields are independent:

- `lifecycle`: draft, investigating, contacted, advanced, disqualified, closed (owner-review vocabulary, see below)
- `verificationStatus`: unverified, verified, disputed
- `processingStatus`: incomplete, review_required, validated
- `reviewStatus`: pending, in_review, approved, rejected

Dimension states (`demand`, `fit`, `accessibility`) are `unknown`, `supported`, `contradicted`, or `mixed`. Every non-unknown state requires explicit evidence references. A case dimension can cite only evidence already linked to that case, and its positive/negative/mixed stance must match the actual source-level evidence position. `mixed` requires competing evidence, never silent promotion to positive fit. Missing fields and an absence of a capability claim do **not** mean unsupported or disqualified. The history is source-version-pinned and sequential, and recorded audit timestamps must be real dates.

## Source and capability semantics

An external source keeps an HTTPS canonical URL, publication/collection timestamps, publisher, retrieval method, syndication lineage, reuse rights, source hash/revision, and independent human review. `observations[*].caseRefs` may be `[]`: investigators can classify evidence before opening a case. Observations must link to spans of the **same pinned original source revision and hash**. Source rights marked `unknown`, `restricted`, or `prohibited` are *not* permission to reuse or republish text. An external collector must separately check allowlists, robots/terms, SSRF, attribution, quotas and data minimization in MI-07.

Capability claims separately record `process`, `material`, `application`, `limit` and `unknown`, `supported`, `unsupported`, or `conditional` states. A non-unknown technical claim needs a real evidence span, including **negative** capabilities. An empty or unverified capability list never proves technical fit. Bremer capability facts must be sourced and approved by a human reviewer before reliance.

## Business events are not interchangeable

A `decision` means someone approved a research posture (advance, defer, disqualify, close or reopen). An `action` is an explicitly recorded activity (contacted, research requested, follow-up scheduled, quotation sent). An `outcome` is reported feedback (reply received, no response, requirements confirmed, qualified, order placed or lost). Codes are exclusive by category; the validator rejects `decision: contacted` or `outcome: advance`.

The `actor` field records the **server-verified** subject and identity provider, but the record itself cannot prove who sent a request. MI-03 must verify the JWT and applicable authority before writing MI-06 events. Every event has distinct `occurredAt`, `recordedAt`, `verificationStatus`, and `reviewStatus`, plus `idempotencyKey`. A recorded outcome with `verificationStatus: unverified` is a *reported outcome*, not an independently corroborated sale. `verificationStatus: verified` requires source evidence pinned to an exact `sourceRefs` original record hash and revision; business review and policy still apply.

## Assessment and rule compatibility

Workspace assessment v1 records immutable `assessmentId`, scope, original source refs/versions, optional case refs, optional capability refs, deterministic engine/rulebook versions, evidence for and against, dimension states, blockers/unknowns, and a proposed human-review action. The `requiresHumanReview` field is always `true`. A positive, negative or mixed dimension must cite evidence present in the assessment and pinned to the original source manifest; positive states cannot be justified using only contradictory evidence, and vice versa. The assessment reader must verify its source manifest and hashes before declaring a result current.

**Existing strategic assessments are not migrated or implicitly certified by this new schema.** MI-05/MI-08 will add explicit versioned read adapters and semantic cross-validation. Two Fives assessments were generated by the MI-01 live technical pilot, but 30 of its 56 source lines were unclassified. A qualified business reviewer must still inspect both assessments and those omitted segments before treating them as reliable recommendations.

## Deny-by-default permission model

The policy defines exact operations and roles:

| Role | Proposed v1 operations |
| --- | --- |
| viewer | case.read, evidence.read, assessment.read |
| contributor | viewer operations, case.write, event.record |
| reviewer | viewer operations, review.record |
| operator | viewer operations, pilot.run |

No wildcard and no viewer write. `defaultEffect` must equal `deny`. A named subject only obtains operations for the explicit scope grants associated with the server-verified role; an actor with only company-internal access cannot read a case whose evidence is client-private even when the case label itself says company-internal. The pure `authorizeWorkspaceRead` helper is a **second-layer policy check, not a JWT verifier**; never pass browser-submitted actors, roles or dependency scopes to it. MI-03 must validate Cloudflare Access issuer, audience, signature, token lifetime, subject, server role assignment, scope grants and source revocation, and deny failed checks before calling this helper.

## Versioning and deployment

- Breaking field or business-semantic changes require a `v2` schema and adapter; no in-place redefinition of `v1`.
- CI-402 claim IDs, SI-503 assessment IDs and immutable historical R2 records retain their native identifiers.
- Reuse existing private Workers, `chuck-intel-archive` and `chuck-intel-db`; **no new Cloudflare resources, migrations, external HTTP calls or AI models** are introduced by MI-02.
- A case opening must never trigger collection or processing. MI-02 is contract-only; MI-03 gateway, MI-06 persistence, MI-07 external source pipeline and MI-08 analysis are separate steps.
- Keep private bodies and tokens out of CI logs, repository fixtures and public browser assets.

## Tests and business sign-off

Run from repository root:

```
node --test chuck-client-intelligence/tests/workspace-contract.test.mjs
```

Run the full existing CI engine suite before merging. The tests exercise external-only/internal/combined cases, context-specific roles, shared/standalone observations, explicit unknown and unsupported capabilities, contradictory sources, source hash and offset integrity, disjoint event codes, real dates, revision history, permission denial and dependency restrictions.

**Owner decisions still required:** Approve exact lifecycle meanings of *investigated, contacted, advanced, disqualified, closed* (including what does not count), identify the Bremer capability fact source and accountable business reviewer, and approve the viewer/contributor/reviewer/operator separation before giving people live privileges. Approval does not itself authorize an order, external message, real-world contract or automatic collection.

The planning artifact referenced `docs/superpowers/specs/2026-10-22-chuck-lynx-market-intelligence-spec.md`, but that exact file was not present in CHUCK when MI-02 began. The ten-step implementation plan's MI-02 section and common interface terms therefore form this step's explicit design baseline; any later spec must be reconciled deliberately, not silently.
