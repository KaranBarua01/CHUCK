# Part 2 Build 06B.3E-A — Bounded Offline RSS Integration

**Status: SOURCE-ONLY ACCEPTED.** [GitHub Actions run 38249858473](https://github.com/KaranBarua01/CHUCK/actions/runs/38249858473): 213/213 tests
passed, zero failed/skipped; local D1 migration test and local Worker
D1 quota proof passed; all three Worker dry-runs succeeded.
Validated commit: c67db347a9330973e6a662770fe16d5c50da398e.
No remote Cloudflare actions.

## Why this matters

The earlier builds created separate components for bounded response
reading, RSS parsing and D1 document ingestion. This step integrates
all three and adds a conservative XML structural check before anything
can become a stored document.

## How it should work eventually

Independently approved publisher and robots policy → fixed-host secure
HTTP → bounded streaming bytes → reviewed production XML parser →
source-attributed metadata in D1 → independent human review → evidence
and analysis under separate controls.

That full production workflow DOES NOT exist today.

## What was built now

- An OFFLINE parser preflight checks well-formed tags, one RSS root and
  channel, at most 20 items, direct nonduplicated item title/link/date
  elements, bounded XML depth/attribute count, limited entities and
  strict UTF-8, and rejects doctypes and XML instructions.
- A response-to-document planner combines the existing strict
  response gate, structural check, RSS metadata extraction and
  parameterized D1 insert planning.
- This workflow only accepts DISABLED fictional source_test_* records
  hosted under example.org. The Federal Reserve source is rejected
  before its supplied stream is even opened.
- The planner itself executes NO SQL and makes NO network request.
  In tests, a separate isolated SQLite database stores two fictional
  documents and verifies duplicate-free replay.
- Nothing creates evidence, observations, AI analysis, article
  bodies, or publication.

## Limits and open blockers

This XML structural check is intentionally a LIMITED subset and is
NOT a complete XML 1.0 or production-grade RSS parser. It may reject
some otherwise valid feeds. A production release needs a maintained
standards-compliant parser, security review and authentic permitted
publisher XML validation.

Build 06B.3D remote D1 concurrency proof is STILL NOT RUN due to
unavailable authenticated Cloudflare action. Actual publisher
robots policy and automated-use rights are unverified. There is
no safe approved live network transport and no enforced Cloudflare
$5 billing cap.

The real Collector remains disabled and returns 404. Frozen Part 1,
Phase 1, and the production D1 binding are unchanged.

## Acceptance

All acceptance checks passed: **213/213 source tests**, local D1
migrations, local Worker D1 quota proof and three Worker dry-runs.
No deployment or remote SQL occurred.

**Progress holds: Part 2 62%; overall Phase 2 ~54%.**

## Accepted offline example

The fictional sample feed had 4 items: 2 records staged, 1 duplicate skipped and 1 off-source URL rejected. An isolated SQLite transaction inserted 2 metadata-only records; replay inserted 0. The synthetic test produced 0 evidence and 0 observations. The new limited XML structure guard refused unsafe nested fields and doctype/entity payloads.
