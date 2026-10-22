# CHUCK / LYNX MI-01 — Real-data Baseline Runbook

**Status:** Source implementation for review; **live pilot not yet executed**.
**Date:** 2026-10-22.
**Branch:** mi-01-bremer-live-pilot-20261022

## Objective

Validate existing Bremer evidence archive → deterministic intelligence processing → connected graph → strategic assessment. Do not enable general ingestion, broad backfill, Slack writeback, AI, new Workers, D1 tables, or R2 buckets.

## Verified repository state

- Checked source HEAD: e86680d3941e13cac2ef3f7cb9c9c3cc16aaf2bf.
- Successful GitHub CI: https://github.com/KaranBarua01/CHUCK/actions/runs/39772426214
- Successful deployment: https://github.com/KaranBarua01/CHUCK/actions/runs/39783787882
- Already-archived approved Bremer pilot: Bremer <> Dynamis Power Solutions - Introduction.
- Slack root: 1792512642.852499
- Meeting ID: cb_8b47e6bba281ff37dccca19ae20db199e9500d5b
- Expected source hash from previous handoff: 39d9e1952083d69b094b3531b3844051bb99226ce3c059fa58b4c3765a57a888.
- Existing source-index evidence: one meeting, two messages, 20 indexed lines.
- Original source bytes belong in private R2. No private message body belongs in a PR or CI fixture.

## Review expectations — do not mistake expected results for observed output

**Dynamis (initial approved pilot):**
- Introduction did not occur; the prospective contact did not join.
- No confirmed purchase order, RFQ or manufacturing requirement from Dynamis.
- Follow-up: attempt to reschedule.
- Separate team remarks: four booked prospects and no first PO from InsideJob for Bremer. Do not misattribute those as Dynamis demand.

**Fives (follow-up benchmark ONLY if separately authorized and archived):**
- Little aluminum casting demand, primarily cast iron buyer.
- Needs precision cylindrical grinding (ID/OD), low-volume repeated orders, often five or fewer pieces.
- Bremer machines its own aluminum sand castings, not general contract machining.
- Capability lists and NDA precede drawings/quotations. Supplier referrals are not proof of direct Bremer fit.

**Stereo Taxis (follow-up benchmark ONLY if separately authorized and archived):**
- New contact lacks confirmed casting requirements.
- No immediate qualified demand; supplier certification and future requirements remain unknown.
- Unknown is not a negative fit.

## Secure setup and required approvals

1. Owner authorizes use of the chosen archived Bremer meeting and writes of derived intelligence.
2. Keep CHUCK_INTEL_ENABLED=false, CHUCK_CB_EVIDENCE_ENABLED=false, CHUCK_INTEL_PROCESS_ENABLED=false in production.
3. CHUCK_INTEL_ADMIN_TOKEN is entered only into the local operator environment. Do not paste the secret into chat, GitHub, Slack, URLs, screenshots, or CLI arguments.
4. Existing bridge, R2 archive, D1 indexes, private Client Intelligence binding, and Slack bot access must work.
5. For the strategic phase ONLY, explicitly enable CHUCK_STRATEGY_PILOT_ENABLED=true on Automation and Data Engine after owner review; turn it off again after the approved pilot.
6. No deployment, new storage or broad collection is part of this operator procedure.

## Commands — one at a time, inspect each output

From a trusted local checkout of the reviewed pilot runner, in chuck-automation:

Read-only preflight:
node scripts/mi-01-bremer-pilot.mjs --mode preflight --root-ts 1792512642.852499

Explicit processing of an ALREADY archived source (creates derived R2 records, does not rewrite raw source):
node scripts/mi-01-bremer-pilot.mjs --mode process --root-ts 1792512642.852499

Strategic assessment using existing published graph and temporary strategy gate:
node scripts/mi-01-bremer-pilot.mjs --mode strategy

All commands require CHUCK_INTEL_ADMIN_TOKEN as an environment variable. The runner obtains a fresh preview hash for each process invocation, pins meeting identity and source hash for the connected job, and checks results. It prints status, identifiers, digests and coverage only.

## Acceptance criteria

- Preflight returns eligible Bremer source, fresh source hash, and flags-off readiness.
- Processing returns source version/hash, current intelligence and complete segment accounting, without a buyer requirement invented for Dynamis.
- Connected graph publishes and its current read matches its hash and selected sources.
- Strategic assessment publishes and its read matches the connected graph; human review is still pending unless actually performed.
- Verified source quotes/spans support every claimed requirement and action. Unclassified information remains preserved.
- Repeating an identical approved process does not create duplicate source records or a new substantive conclusion.
- Check actual Cloudflare usage before increasing processing volume; approximately USD 5 is not a verified guarantee.

## Failure and safety rules

- If any gate, secret, bound service, hash, authorization or source completeness check fails, stop.
- Never run broad backfill to make a pilot work.
- If a source is not archived, get separate approval for one-thread archival collection rather than silently saving it.
- If a job partially writes, inspect its existing manifest/checkpoints before retrying.
- Do not share private transcript bodies in PRs, CI artifacts or user-visible logs.
- Do not claim Step 1 is complete from source CI alone.

## Operator handoff

Owner action: approve the named Bremer meeting for the bounded live derived-data pilot and nominate one commercial accuracy reviewer. After the runner passes GitHub CI and review, run preflight and share its sanitized result. Live pilot remains pending until protected Cloudflare calls and evidence comparison succeed.
