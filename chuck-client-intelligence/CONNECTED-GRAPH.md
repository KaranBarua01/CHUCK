# CI-402 — Connected Knowledge Graph and Relationship Engine

Status: SOURCE-ONLY. No new Worker, AI/LLM, storage binding, public route, D1
tables, deploy or automatic ingestion. Production detailed intelligence remains unchanged.

## Modules
- src/connected/graph.mjs: buildConnectedGraph(documents, options)
- src/connected/linker.mjs: local/canonical mapping, evidence pointers, edge aggregation
- src/connected/relationships.mjs: narrowly scoped source-grounded relationship rules
- src/connected/conflicts.mjs: conservative cross-meeting discrepancy review
- shared/connected-contract/v1/graph.schema.json: CHUCK_CONNECTED_GRAPH/v1
- shared/connected-contract/v1/graph-validator.mjs: shape and provenance validation
- tests/connected-graph.test.mjs: graph, duplicate, conflict, scope, integrity tests

## Inputs
Call await buildConnectedGraph([docA, docB], {registry, clientId:'bremer'})
with up to 50 VALIDATED Layer 2 documents. The function calls the Step 1
reviewed identity resolver. A supplied identities snapshot is recreated
and checked; mismatches are rejected.

The caller must be trusted (Data Engine in CI-403). Client scope, visibility
and policy version must match. Default Bremer-only. No cross-client joining,
public access, or direct Slack/R2/D1 IO.

## Data model
- nodes: meetings, source-scoped business cases, actions, signals, and CI-401
  reviewed/provisional identities.
- claims: typed observations preserving value, attributes, temporal qualifiers,
  lifecycle, verification and source evidence offsets.
- edges: source-backed structural and explicitly reported relationships.
  Duplicate propositions aggregate all supporting meeting references.
- reviews: POSSIBLE conflicts only; pending review, never automatically
  choose the 'correct' source or classify a reported change as a falsehood.
- processing.coverage: unclassified upstream lines and non-evidenced
  observations/relationships omitted from evidence-backed output.

Every provenance pointer includes source record hash/version, originating
observation/relationship/case/action ID, message/unit content hash, source
line and offsets. Original archive remains the source of truth.

## Key protections
- Unreviewed lookalike organization names NEVER automatically merge.
- Buyer demand requires a directly attributed buyer requirement and ONE
  unambiguous product case; it cannot result from mere co-attendance.
- Supplier capability vs limitation remain distinct and product-specific.
- Conditional capability does not become confirmed fitness.
- Material/process edges require the source observation's line-specific entity.
- Quantity comparisons require a reviewed common buyer/supplier/product,
  equal units, direct explicit claims and compatible effective timing.
  They are reported as possible discrepancies, not verified contradictions.
- Unsupported claims with no direct evidence never become graph facts.
- No AI, LLM, network call, persistence or production routes added.

## Verify
Run: cd chuck-client-intelligence && npm run check

## Next: CI-403
Add versioned R2 snapshots, source revision reconciliation, authorized private
retrieval, deletion/revocation handling, idempotent checkpoints, operator
validation and gated production activation. Do not enable ingestion flags yet.
