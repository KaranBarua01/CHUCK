# Build 06B.3A — Publisher Evidence and Local Wrangler D1 Verification

**Version:** 0.2.0-dev.10
**Status:** SOURCE-ONLY CANDIDATE. CI pending. Zero deployments.
**Live Build 06B.3 remains incomplete.**

## What should happen

Chuck needs independently verified publisher access rules, a safe outbound
connection and database quotas tested without risking production.

## How it works now

On 2026-10-10 a public-reference review confirmed:
- Official Federal Reserve RSS directory lists the Board's RSS feeds
  and describes the use of feed readers.
- General Board disclaimer says most Board-produced content is public
  domain with attribution, but third-party content can have restrictions.
- Website policy warns about security restrictions and third-party rights.
- The actual robots file could NOT be retrieved in the public lookup.
- We did NOT inspect real RSS XML bytes through the Chuck system.

These findings do not constitute a publisher access approval. The
source remains PENDING and DISABLED, without a human reviewer.

## Source evidence dossier

File: config/federal-reserve-review-dossier.v1.json

| Evidence | URL | Finding |
| --- | --- | --- |
| Official feed index | https://www.federalreserve.gov/feeds/feeds.htm | Listed |
| Reuse disclaimer | https://www.federalreserve.gov/disclaimer.htm | General reuse, with exceptions |
| Website policy | https://www.federalreserve.gov/website-linking-policies.htm | Security and third-party rights |
| Actual robots | https://www.federalreserve.gov/robots.txt | NOT VERIFIED |
| RSS response | https://www.federalreserve.gov/feeds/press_all.xml | NOT VALIDATED |

Do not substitute third-party mirrors or synthetic robots fixtures.

## New code

Pure module: shared/pilotReadinessEvidence.js

- Rejects wrong publisher, changed URLs, stale research, missing sources,
  fake positive robots verdicts and invented human approvals.
- Reports eight still-open live-pilot conditions. Its output is always
  blocked; no user-supplied evidence can switch production on.
- Produces a NON-EXECUTABLE single-request design with exact fixed
  endpoint, GET, no client tokens/cookies, no redirects/retries,
  a maximum response of 64 KiB and a 4-second prospective deadline.
- The blueprint is NOT a real network transport or complete HTTP
  security review and does not use fetch, DNS or D1.

## Wrangler local D1 verification

New file: tests/fixtures/wrangler.pilot-local.jsonc

The GitHub CI workflow:
1. Ensures the fixture is disabled and uses a synthetic UUID and
   a database name different from the live Phase 2 database.
2. Runs three proposed schema migrations with Wrangler d1 execute
   using ONLY the --local mode and this separate test config.
3. Verifies the four quota schema tables in the local database.
4. Removes temporary test storage.

No --remote database CLI command, live D1 migration or Worker
deployment is included. Wrangler local D1 is not a real remote D1
race/concurrency test; those production risks remain unresolved.

## Why actual collection is still blocked

1. A human reviewer has not verified actual publisher robots,
   licensing scope or permission for the proposed machine access.
2. Real feed XML bytes and linked hostnames are unvalidated.
3. Cloudflare Workers egress needs a reviewed fixed-origin SSRF
   design. Cloudflare resolveOverride is NOT general-purpose
   external-host IP pinning.
4. An independently created and authorized NONPRODUCTION remote D1
   instance still needs actual transactional/concurrency testing.
5. The $5/month target is not a billing cap; usage monitoring,
   a stop switch and a rollback plan are still required.
6. Real fetching, migrations, activation and deployment require
   separate explicit operator approval.

## Public references

- https://www.federalreserve.gov/feeds/feeds.htm
- https://www.federalreserve.gov/disclaimer.htm
- https://www.federalreserve.gov/website-linking-policies.htm
- https://developers.cloudflare.com/workers/runtime-apis/request/
- https://developers.cloudflare.com/d1/best-practices/local-development/
- https://developers.cloudflare.com/d1/wrangler-commands/

## Completion

Part 2 started at ~55%. This source-only sub-build may justify ~57%
after a green CI run. Full Build 06B.3 and any live pilot remain
incomplete. The Collector, AI and remote D1 stay untouched.
