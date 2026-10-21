# CHUCK Step 1 — Universal Intelligence Contract v1

**Status:** Implemented and tested as an isolated, importable contract. This module
**does not collect data, infer intelligence, read/write R2 or D1, call AI, expose
an HTTP endpoint, or change any live Cloudflare Worker.** It is the foundation
for Steps 2 (deterministic extraction) and 3 (storage integration).

## What was completed (CI-101 to CI-106)

| Task | Implementation |
|---|---|
| CI-101 | Published JSON Schema Draft 2020-12 + zero-dependency, Worker-compatible schema and semantic validator. |
| CI-102 | Provider-neutral `source` units, source hashes/revisions, client scope, and flexible `context` (meetings and other content). |
| CI-103 | Typed, open-ended entity types, predicates, vocabularies and attribute keys; new technical properties require no new tables. |
| CI-104 | Individually evidenced observations, typed subject/relationship refs, multiple business cases, explicit technical fit bases, actions and signals. |
| CI-105 | Qualifiers, modality, polarity, attribution type, review status, changes, derived calculations and traceable source-line ledger. |
| CI-106 | Four synthetic, sanitized scenario fixtures and automated acceptance, rejection and referential-integrity tests. |

## Files

```text
shared/intelligence-contract/
  README.md
  package.json
  v1/
    intelligence.schema.json   JSON Schema v2020-12, extensible types
    validator.mjs              Same schema keywords + cross-reference/coverage checks
    index.mjs                  Public import surface
    examples/
      bremer-dynamis.json       Scheduled intro versus actual no-show
      bremer-fives.json         Unmet grinding needs and negative casting fit
      acro-specto.json          Two separate products, potential and negative fit
      corey-avna.json           Cable requirements and hypothetical calculated quantity
    tests/contract.test.mjs    Node 22 built-in test runner
```

The examples are **synthetic, paraphrased contract fixtures**, built from the
requirements discussed in the CHUCK project. They are **not source exports,
verified commercial facts or production client intelligence**, and contain no
original Circleback message bodies. Non-Bremer examples do not authorize the
processing of non-Bremer meetings in production.

## Contract example / API

```js
import {validateIntelligence, assertIntelligence} from './v1/index.mjs';

const result=validateIntelligence(parsedOutput);
if (!result.ok) {
  // Handle errors in a restricted log; do not log meeting content.
  throw new Error(`Intelligence invalid: ${result.errors.length} violations`);
}
const trustedShape=assertIntelligence(parsedOutput);
```

The schema allows new provider types and contexts (e.g. `industry_report`) using
`source.system`, `source.locator`, `context.kind`, and versioned `source.units`.
Slack maps `source.units[].unit_id` to its timestamp; other sources use their
own stable identifiers. The root Slack timestamp is stored in `source.locator`.

An intelligence record is **single-scope**. `client_private` requires an
explicit client ID and represented-client entity. The validator prevents
accidental use of a client-specific object as `public` knowledge. In Step 3,
**Data Engine must still authenticate and authorize all source reads and
writes.** JSON Schema validation alone does not implement an access-control
policy. R2 object prefixes do not grant tenant isolation.

### Source fidelity

- `source.source_hash` is the canonical source fingerprint (v2 for Circleback),
  NOT a hash of a processed intelligence JSON file.
- `source.units[]` identifies selected original message/document revisions,
  hashes, line counts and text lengths (JavaScript UTF-16 offsets).
- `segments[]` is an explicit ledger of **every source line**, including
  structural and blank lines; each line must occur once.
- `evidence[]` points at a selected source unit, version, line and nonempty
  character span. It does not copy private message text.
- `observations[]` may express multiple separate claims about one source line.
  Distinct parts/products are separate `business_cases[]` with independently
  supported fit assessments.
- `unclassified[]` holds a reference to every source line not interpreted by
  the current rules. `coverage` counts are recomputed and checked, not trusted.
- `assertion_kind` explicitly separates `source_reported` claims,
  `calculation` (with a required formula and input IDs), and `interpretation`.
  `verification`, `review_status`, `modality` and `lifecycle` are separate.
- `source_reported` means **reported by the source**, not independently verified.
- `processing.status='validated'` means **contract validity only**, not semantic
  correctness or buyer/supplier verification.
- The original source stays in the existing private R2 archive; this JSON is
  derivative and can be regenerated when rules or the source change.

### Scope of schema extensibility

Extend attribute names, registered entity kinds, predicates, relationship
kinds, context types and source systems without altering the base schema.
Schema-breaking changes require a new versioned directory (v2), migration
adapter and compatibility tests. Never edit v1 to silently reinterpret old
records. Avoid automatic inference about unknown companies and obligations.

## Local test command

From the repository root:

```sh
node --test shared/intelligence-contract/v1/tests/contract.test.mjs
```

Or within `shared/intelligence-contract`, run `npm test`. Tests have **no npm
dependencies**, external accounts or network requirements. CHUCK CI runs the
contract tests independently of both existing Worker build jobs.

## Future steps (not implemented in this PR)

**Step 2:** Adapt the contract to the source-managed `chuck-client-intelligence`
Worker once its actual deployed source and binding configuration are verified;
implement deterministic parsing, extraction rules and human review.

**Step 3:** Use the existing `chuck-data-engine` private R2 binding to load
approved archived conversations, call the Intelligence Worker over a private
binding, and save validated derivative JSON under
`intelligence/v1/<clientId>/<meetingId>/`. No new R2 bucket or D1 table is
necessary for the initial Bremer implementation.

Current production ingestion flags remain unchanged and disabled. No deployment
is needed to validate or merge this contract-only Step 1 change.
