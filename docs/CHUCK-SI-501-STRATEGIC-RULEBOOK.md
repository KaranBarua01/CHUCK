# CHUCK SI-501 — Universal Strategic Rulebook

Status: source-level implementation with deterministic tests.
This is **Step 4 of 6** of the Connected + Strategic Intelligence expansion.
Steps CI-401/402/403 are unchanged. Step SI-502 will convert rule signals
into opportunity/risk/dependency candidate assessments and controlled actions.

## What is implemented

A pure no-AI rule interpreter in the EXISTING client-intelligence Worker source:
- \`src/strategy/rulebook.mjs\` — versioned, code-controlled Bremer defaults
- \`src/strategy/conditions.mjs\` — three-valued, fail-closed conditions
- \`src/strategy/evaluator.mjs\` — case-based evaluation, provenance and version hashes
- \`src/strategy/index.mjs\` — exported module API
- \`shared/strategy-contract/v1/rulebook.schema.json\` — static rulebook contract
- \`shared/strategy-contract/v1/evaluation.schema.json\` — output contract
- \`shared/strategy-contract/v1/*-validator.mjs\` — strict semantic checks
- \`tests/strategic-rulebook.test.mjs\` — tests for missing data, blockers,
  comparisons, multiple rule versions, client isolation and tampering.

No new Cloudflare Worker, D1 table, R2 bucket, AI binding, network request,
public endpoint, or production strategy processing is introduced.

## Inputs and API (in-process only)

\`await evaluateStrategicRulebook(graph)\`

The graph must validate as \`CHUCK_CONNECTED_GRAPH/v1\` with Bremer
\`client_private\` scope, and MUST be retrieved from an authorized and
current Data Engine R2/D1 source (CI-403). The evaluator does NOT itself
read from R2/D1, and does not independently establish source authorization.

The optional \`{rulebook}\` override exists for TRUSTED, version-controlled
integration code and tests only. Never forward arbitrary browser, Slack,
meeting text, or operator-submitted JSON as executable strategic policy.
Rulebook approval is an operator decision, not a claim inferred from the
rulebook's own \`status: reviewed\` field.

## Declarative rule definition

\`\`\`json
{
  "schema": "CHUCK_STRATEGIC_RULEBOOK/v1",
  "version": "1.0.0",
  "client_id": "bremer",
  "status": "reviewed",
  "rules": [{
    "id": "supplier_capability_screen",
    "version": "1.0.0",
    "category": "qualification",
    "scope": "business_case",
    "purpose": "Check exact supported buyer need and relevant capability.",
    "result_code": "supplier_qualification_review",
    "when": {
      "all": [
        {"claim": {"predicate": "buyer_requirement", "subject": "buyer",
          "operator": "exists"}},
        {"claim": {"predicate": "manufacturing_capability",
          "subject": "supplier", "operator": "exists", "polarity": "positive"}}
      ]
    },
    "blockers": [{
      "id": "explicit_manufacturing_limitation",
      "when": {"claim": {"predicate": "manufacturing_limitation",
        "subject": "supplier", "operator": "exists", "polarity": "negative"}}
    }],
    "indicators": [],
    "unresolved": [
      {"code": "capacity", "description": "Verify production capacity"}
    ]
  }]
}
\`\`\`

This is a schema illustration, not permission to override the shipped,
approved rulebook. A complete default rulebook lives in \`rulebook.mjs\`.

Supported safe condition forms:
- \`{"all":[...]}\` / \`{"any":[...]}\` / \`{"not":{...}}\`
- \`{"identity":{"role":"buyer","resolution":"resolved"}}\`
- \`{"edge":{"predicate":"...","from":"case","to":"product"}}\`
- \`{"claim":{"predicate":"...","subject":"buyer","operator":"exists"}}\`
- claim typed comparisons: \`eq\`, \`ne\`, \`gt\`, \`gte\`, \`lt\`, \`lte\`,
  \`in\` and \`between\`. Number comparisons REQUIRE matching exact units.

No arbitrary field paths, JavaScript, eval, dynamic imports, templates,
runtime regular expressions, SQL, functions, or calls from untrusted text.
Condition depths and rulebook sizes are capped. Unknown keys are rejected.

## Three-valued rule semantics

- TRUE: an explicit, current, source-reported supported observation satisfies
  the condition. An exact typed numeric comparison can return TRUE.
- FALSE: explicit counter-evidence disproves an expected polarity, a reviewed
  identity check fails because the identity is provisional, or an explicit
  typed comparison fails. ABSENCE does not mean FALSE.
- UNKNOWN: missing evidence, missing or ambiguous role/product association,
  conditional/hypothetical/approximate claims, disputed/contradictory values,
  mismatched measurement units, or values not supported by recognized types.

AND, OR and NOT apply Kleene-like three-valued logic. NOT UNKNOWN is UNKNOWN.

Rule outcomes, in priority order:
1. Trigger FALSE -> \`not_triggered\`
2. Trigger UNKNOWN -> \`insufficient_evidence\`
3. Trigger TRUE + any hard blocker TRUE -> \`blocked\`
4. Trigger TRUE + any hard blocker UNKNOWN -> \`awaiting_blocker_clearance\`
5. Trigger TRUE + all blockers explicitly FALSE -> \`candidate_for_review\`

Neutral source polarity is NOT a negative assertion. It never becomes
FALSE when a condition expects an explicitly positive polarity.

An absent blocker is UNKNOWN, not "cleared". A soft indicator cannot
override a hard blocker. Every assessment remains a HUMAN REVIEW candidate;
SI-501 never confirms supplier suitability, purchase orders or market trends.

## Evidence binding and provenance

Each result records:
- source graph SHA-256 digest and identity snapshot hash
- all D1-linked source record IDs, 64-character source hashes and revisions
- immutable rulebook SHA-256 plus rulebook/rule versions
- candidate case ID and specific claim/edge/node IDs used by conditions
- pending identity and claim conflict-review IDs
- indicator and blocker state, missing-information questions
- explicit result code and conservative review status

Graph query scope is one business case and its explicit recorded source.
Repeated claims from unrelated cases/products must not become qualifications.
The original R2 graph maintains all supporting message unit/content hashes
and line offsets; SI-501 does not duplicate raw meeting text in its output.

## Testing and rollout gate

\`cd chuck-client-intelligence && npm run check\`

GitHub checks remain required for all Workers. Production deployment is
independently gated, as in prior CHUCK steps. SI-501 adds NO private route,
NO R2 persistence, NO automatic strategy evaluation and NO change to the
existing ingestion flags:

- CHUCK_INTEL_ENABLED=false
- CHUCK_CB_EVIDENCE_ENABLED=false
- CHUCK_INTEL_PROCESS_ENABLED=false

## Next milestones

**SI-502 (Step 5):** opportunity, risk, dependency and priority evaluators,
deduplicate commercial cases, controlled recommendation templates, explicit
human qualification and unresolved blockers.

**SI-503 (Step 6):** strategic history, private Data Engine orchestration,
R2 versioning and invalidation, staged production activation and real
approved Bremer source pilot.

This implementation is NOT a continuously self-training machine learning
model. Rules and their trusted registries may be updated deliberately.
