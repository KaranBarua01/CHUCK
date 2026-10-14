# Chuck Phase 2 Collection — Repository Agent Instructions

These instructions apply within `phase2-market-intelligence/` on the active
`phase2/market-intelligence-collection` development branch. Treat
`docs/CHUCK_CANONICAL_HANDOFF.md` as the durable handoff CHECKPOINT,
and verify it against latest GitHub HEAD, CI and acceptance evidence.
Older chat transcripts or historical build-log statements may be stale.

## Development safety

- Never modify the frozen Phase 1 `main` branch, the frozen Phase 2
  Part 1 `phase2/market-intelligence` branch, or the existing
  `chuck-automation` and `chuck-data-engine` Workers.
- Keep production D1 `chph2-mi-db` (UUID
  `0dd4c6e7-98e7-4427-96b4-6e50ccc66618`) isolated from test schema.
- No real crawling, publisher endpoint activation, paid model calls,
  production migrations, Worker deployments, or resource creation
  without a separately explicit operator authorization.
- The approximately $5 Cloudflare spend target is a goal, NOT a
  guaranteed billing cap. Do not claim an enforced ceiling.
- Maintain permissions/robots and evidence provenance gates.
- Keep source and documentation in GitHub; never treat a chat
  transcript or local unsaved artifact as the authoritative version.

## Every major build or milestone

1. Verify HEAD, modified code, recent CI, operator-provided results,
   known risks and actual approvals; distinguish simulated tests from
   real Cloudflare or publisher evidence.
2. Record accepted build name, source/CI references, observed results,
   updated percentage estimates (or state unchanged), outstanding
   blockers and the next *safe* action.
3. Update `docs/CHUCK_CANONICAL_HANDOFF.md` before marking the
   milestone complete; update relevant tracker/runbook as needed.
   Commit changes only to the active development branch.
4. Close the build in the chat with what changed, evidence, what
   remains disabled, progress and the next milestone. Do not claim
   tests, uploads, deployments or deletion without evidence.
5. If the conversation is lengthy or the next milestone is
   substantial, offer a NEW CHAT inside the SAME Chuck Project.
   **Wait for user approval.** Never interrupt a running build,
   start a new chat without approval, or claim the assistant can
   create the user's chat directly. On approval, provide the short
   starter prompt in the canonical handoff and have the user open
   New Chat in the Chuck Project. Otherwise continue here.

## Machine-readable handoff protocol (operator-approved chat switches)

When the operator explicitly authorizes switching to another chat inside
this same Chuck Project, refresh the evergreen machine-readable snapshot
`docs/CHUCK_MACHINE_HANDOFF.json` **on this dev branch**. It must include:
accepted code SHA and passing CI; separate docs HEAD; real operator proof
and SHA-256 where known; frozen branches, production D1/Worker boundaries;
all currently disabled permissions; milestone chronology; major known bugs
and fixes; genuine-data provenance confidence; progress estimates; next
**one safe action**; and a machine-bootstrap instruction to read this file.
Keep the authoritative human-readable `docs/CHUCK_CANONICAL_HANDOFF.md`
reconciled with the machine snapshot. Validate JSON syntax, push only the
isolated development branch, check the new doc-only CI, and provide the
operator a short copyable bootstrap pointer to the evergreen file. Do not
paste excessive historical logs if this validated file is accessible.

For the next chat: never presume this JSON or the canonical handoff
remembers itself automatically. The user initiates the new conversation;
new assistant MUST fetch the connected GitHub file, reconcile with live
branch HEAD / source code / CI / current runbooks and request any new
operator approvals explicitly. Handoff documentation is not permission
to fetch real publisher data, spend money, deploy Workers or write D1.

## Starting a fresh conversation

Read `docs/CHUCK_CANONICAL_HANDOFF.md`, then validate latest HEAD/CI,
current tracker, README and specific build runbooks before doing any
work. Reconcile the record if it has aged; do not reset project
progress to an older chat. Ask for missing approvals rather than
assuming them.

This is a workflow agreement, not an automatic timer or guaranteed
cross-chat memory.
