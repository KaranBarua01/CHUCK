# Part 2 Build 06B.3E-A — Bounded Offline RSS Integration

**Status:** Source-only candidate, CI pending. No remote Cloudflare actions.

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

Source tests, local D1 migrations, local Worker D1 quota concurrency
and three Worker dry-runs must pass. No deploy or remote SQL may run.

**Progress holds: Part 2 62%; overall Phase 2 ~54%.**
