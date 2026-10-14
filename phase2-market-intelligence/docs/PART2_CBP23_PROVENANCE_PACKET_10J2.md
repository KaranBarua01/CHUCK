# BUILD_10J.2 — Census CBP Source Provenance Packet (OFFLINE)

**Date:** 2026-10-14  
**Implementation:** Source-only; no network or cloud access.  
**Scope:** `phase2/market-intelligence-collection` only.

## Objective

Keep three distinct evidence classes separate: (1) official Census publication metadata corroborated during BUILD_10J.1, (2) the previously accepted BUILD_10I operator-local ZIP integrity and 348,204-row format proof, and (3) any *manually claimed* official government checksum or signature. **None of these inputs alone authenticates the operator's government release bytes.**

## Code added

- `shared/cbp23SourceProvenance.js`: pure review validator, fail-closed packet builder and Markdown renderer; zero filesystem or HTTP operations.
- `scripts/review-cbp23-provenance.mjs`: no-network, local-only command; zero ZIP access.
- `tests/cbp23-provenance-offline.test.mjs`: source-gate, false-approval, unsafe URL, claimed SHA equality, CLI and symlink tests.
- New `research:cbp-provenance` package command and CI syntax checks.

Seven checkpoints record publisher release, archive listing, NAICS/layout, revision/errata status, citation/reuse, automation conditions and independently published checksum. Each begins `not_checked`. A human can enter **operator_reported** plus a recent public Census HTTPS URL and bounded explanation; no approval state is accepted. An optional field for an operator-*claimed* published SHA-256 requires an associated human-reported citation. Even an exact match of the string to the local 10I hash is flagged `UNVERIFIED_MANUAL_STRING_MATCH`, never government authentication.

All generated packets retain `archiveBytesAuthenticated=false`, `releaseVersionAuthenticated=false`, `trustedSourceApproval=false`, `sourceCollectionEnabled=false` and `productionReady=false`; publisher requests, production D1 writes and model calls remain zero. Source ZIP never leaves the operator PC, is not read by the command, and never enters the Git repository.

## Usage (optional; no PowerShell required for CI acceptance)

Default preview from the project root, read-only:

    npm run research:cbp-provenance

Create local ignored review/packet samples only on explicit request:

    node scripts/review-cbp23-provenance.mjs --save-draft-file sample.cbp-provenance-review.json --save-packet-file sample.cbp-provenance-packet.json

After manually checking official pages, update only a local draft and optionally view its still-blocked report:

    node scripts/review-cbp23-provenance.mjs --review-file sample.cbp-provenance-review.json

File names are constrained to safe basenames, review inputs are limited to 16 KiB and may not be symlinks, and all outputs use no-clobber writes and are Git-ignored.

GitHub Actions executes the new tests as part of the normal no-deployment source checks. **Do not ask the operator to re-run accepted BUILD_10I tests.**

## Open source-authentication and release blockers

The official checksum or signed manifest for this exact 2023 state ZIP was **not found in the materials reviewed** in BUILD_10J.1. That does not establish that no publisher digest exists elsewhere. The exact current official bytes and complete release-specific errata are not authenticated. Automated access rights, robots, changes in definitions, and historical NAICS crosswalk remain unapproved. No evidence from 2023 state establishments alone establishes 2026/2027 demand or CapEx.

**Next safe task — BUILD_10J.3:** assess and document an independent, consent-compliant means of verifying the published archive version or official digest, plus release revisions and reuse/access limitations. Do NOT automatically fetch the ZIP or enable any collector, Worker, D1 production write or paid API/LLM.

Progress estimate unchanged: Part 2 65%, Phase 2 overall ~55%, Part 3 0%. The new 10J.2 engineering code can be accepted on passing CI **without** authenticating source bytes or finishing the larger BUILD_10J milestone.

## Source-only CI acceptance — 2026-10-14

- Feature SHA: `2cadfbd15b55ac0c89a0f0827cd5f1569b825306`.
- CI: [GitHub Actions run 38574457296](https://github.com/KaranBarua01/CHUCK/actions/runs/38574457296) **SUCCESS**.
- The new focused zero-network provenance tests ran within the existing full source suite. Isolated local D1 and all three Worker dry-run steps also passed.
- No operator PowerShell tests, ZIP rereads, government dataset requests, paid calls or production changes occurred.
- **BUILD_10J.2 SOURCE-ONLY IMPLEMENTATION ACCEPTED.** The larger BUILD_10J publisher byte-authentication and rights questions remain OPEN, and no new source is trusted or enabled.
