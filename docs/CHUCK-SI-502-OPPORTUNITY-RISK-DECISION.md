# CHUCK SI-502 — Opportunity, Risk and Decision Engine

Status: **source-only, CI-testable**. Step 5 of the six-step no-AI
Connected + Strategic Intelligence expansion. This is NOT an automatic
market-research crawler or the older CHMI-P3 Workers AI blueprint.

## Architecture and interfaces

SI-502 is **inside the existing chuck-client-intelligence Worker source**.
It does not add a new Worker, R2 bucket, D1 table, queue, public route,
AI binding, LLM, or production strategy-publishing workflow.

Public module API, called only by trusted internal integration code:

    import {buildStrategicAssessments} from './src/strategy/index.mjs';
    const report = await buildStrategicAssessments(authorizedConnectedGraph);

The input must be a VALIDATED current CHUCK_CONNECTED_GRAPH/v1 for private
client scope "bremer". Production callers will authenticate and verify R2/D1
source authorization BEFORE invoking this pure processor. The module does not
authenticate requests or retrieve original R2 objects itself.

No arbitrary operator, Slack message or website-supplied rulebook is accepted
for production. A rulebook override exists ONLY for trusted code-controlled
extensions/tests; never bind it to a caller's JSON body.

## Versioned contracts

* shared/strategy-contract/v1/assessment.schema.json
* shared/strategy-contract/v1/assessment-validator.mjs
* CHUCK_STRATEGIC_ASSESSMENTS/v1

Each report pins:
* graph hash, identity snapshot hash, underlying D1 source IDs/hashes/revisions
* SI-501 evaluation hash and engine version
* reviewed SI-502 rulebook version and SHA-256
* immutable source meeting-unit hashes, source reference IDs, line numbers,
  and start/end offsets via graph evidence locators
* template/priority algorithm versions
* all pending identity and evidence-conflict review IDs

Output is a **human-review queue**, not a confirmed purchase order, verified
risk estimate, supplier selection, commercial forecast or recommendation
automatically executed on a client.

## Source-controlled rulebook v1.1.0

SI-501 default v1.0.0 is preserved untouched. SI-502 creates a new reviewed,
immutable code-controlled v1.1.0 with these seven rules:

1. supplier_capability_screen — qualification requiring reported buyer need,
   reported supplier capability for one explicitly connected product case;
   reported limitations are blockers, missing blockers remain UNKNOWN.
2. buyer_quality_issue_signal — reported buyer quality risk.
3. reported_buyer_demand — UNQUALIFIED buyer demand lead, no supplier-fit claim.
4. reported_manufacturing_constraint — source-reported supplier limitation.
5. reported_commercial_constraint — pricing/commercial-fit risk to verify.
6. reported_order_size_constraint — storage/inventory/order-lot constraint.
7. nda_before_drawings_dependency — document prerequisite under review, not
   an assertion that any NDA has been signed.

The only legal source for commercial-condition semantics is the trusted
versioned rulebook combined with qualifying source observations.

## Deterministic assessment workflow

1. Strictly validate the private connected graph and trusted rulebook.
2. Re-run SI-501 tri-valued evaluation; never accept a forged caller-provided
   evaluation snapshot.
3. Suppress not-triggered rules. Risk, dependency and opportunity records
   require TRUE triggers; unresolved qualification may remain an
   "insufficient_evidence" review entry.
4. Omit any case/rule assessment lacking at least one evidence locator
   from that *specific source case*, including when other linked cases
   have evidence. Unknown does not silently become proof.
5. Construct product-specific case identity keys. NEVER auto-merge
   provisional, ambiguous or similar-looking buyer/supplier identities.
6. If buyer, supplier AND product have reviewed canonical identities AND
   case labels match exactly after normalization, consolidate repeated
   records into one **topic group** with separate case-level results and
   evidence from every source. A topic group is not a verified single deal.
   In particular, different product requirements never combine.
7. Carry graph conflict reviews into the assessment when affected buyer/
   supplier/product/case matches, even if the triggering rule only asks
   about existence of demand. Keep the contradictory original evidence.
8. Derive declared questions, hard blockers and human-review dependencies.
   UNKNOWN blockers are NEVER treated as cleared; TRUE blockers stop a
   supplier-qualification outcome.
9. Build a deterministic triage priority, not a probability:
      risk         baseline 60
      dependency   baseline 50
      opportunity  baseline 45
      qualification baseline 35
   Outcome adjustments: blocked +15, candidate +10, pending blocker +5,
   mixed -5, insufficient evidence -20.
   Warnings: unreviewed identity -15, pending source review -10,
   cross-meeting conflict -10, incomplete extraction -5,
   unconfirmed topic group -5, mixed source outcomes -5.
   Final score is clamped 0..100 and maps to
   >=70 "review_first", >=40 "review", otherwise "low_information".
   This is a *workflow sorting heuristic*, NOT conversion likelihood or
   statistical confidence. Meeting repetition or annual quantity does not
   automatically inflate priority.
10. Emit controlled text from source-reviewed templates. Titles, summary
    and next-action instructions are NOT model-generated and never include
    unsanitized source-text interpolation. Every next action is proposed
    for human approval; nothing is automatically sent to Slack or acted on.

Status rules:
* not_triggered — suppressed
* insufficient_evidence — only a qualification-review item if case-specific
  evidence is present
* blocked — hard blocker explicitly reported; do not advance supply-fit
* awaiting_blocker_clearance — qualification condition supported but at
  least one necessary blocker state is still UNKNOWN
* candidate_for_review — direct source-backed signal with all applicable
  blockers explicitly cleared (most default rules have no blockers)
* mixed_evidence_review — repeated case-topic members disagree; each
  original screening and its meeting remains individually visible

Pending manual identity/review flags always remain explicit.

## Files

* src/strategy/decision-rules.mjs — new reviewed SI-502 rulebook version
* src/strategy/opportunities.mjs — conservative case/topic association
* src/strategy/risks.mjs — conflict reviews + outcome aggregation
* src/strategy/dependencies.mjs — declared blockers and missing questions
* src/strategy/priorities.mjs — versioned priority routing formula
* src/strategy/templates.mjs — controlled evidence-safe titles/actions
* src/strategy/evidence.mjs — immutable source locator binding
* src/strategy/assessments.mjs — orchestrator and output contract validation
* tests/strategic-assessments.test.mjs — negative/positive/quality gates

## Test and deployment boundary

    cd chuck-client-intelligence && npm run check

GitHub CI validates the current Client Intelligence, Automation, Data Engine
and shared contracts. SI-502 remains a code library, not a live automation
or production deployment. Existing Worker separation and flags remain intact:

    CHUCK_INTEL_ENABLED=false
    CHUCK_CB_EVIDENCE_ENABLED=false
    CHUCK_INTEL_PROCESS_ENABLED=false

A real Bremer pilot requires the completed source archive, its D1 indexes
and authorized graph persistence to be deployed and independently verified.
No new live data was processed by merely merging this code.

NEXT SI-503 (Step 6): private Data Engine strategy processing, durable
R2 strategy history and reconciliation, approval/feedback records, protected
read APIs, checked resumable jobs, live pilot, and carefully gated deployment.
