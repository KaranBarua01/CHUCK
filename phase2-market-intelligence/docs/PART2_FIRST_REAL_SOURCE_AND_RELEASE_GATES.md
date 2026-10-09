# Chuck Market Intelligence — Build 06A: First Real Source and Quota Gates

**Code version:** v0.2.0-dev.7 on phase2/market-intelligence-collection.
**Status: SOURCE-ONLY ACCEPTED.** [GitHub Actions run 37973068647](https://github.com/KaranBarua01/CHUCK/actions/runs/37973068647):
**142/142 tests passed**, 0 failed/skipped, plus all three Worker
Wrangler dry-runs. Tested source commit
`fdbdf720b15928484e19bacf760c3458f139d7f5`.
No live collection, source approval, Worker deploy or remote D1
migration occurred.
**Original Build 06 full live pilot:** NOT complete.

## Simple explanation

The previous builds taught Chuck to read fictional RSS information, validate
metadata and prepare document storage. Build 06 starts replacing fiction
with a **real publisher** while keeping all live services switched off.

### Our first candidate: Federal Reserve Board press releases

- Publisher: Board of Governors of the Federal Reserve System.
- Exact proposed RSS feed: https://www.federalreserve.gov/feeds/press_all.xml
- Verified official RSS directory:
  https://www.federalreserve.gov/feeds/feeds.htm
- General reuse/copyright policy:
  https://www.federalreserve.gov/disclaimer.htm
- General website policy:
  https://www.federalreserve.gov/website-linking-policies.htm
- Robots file needing independent verification:
  https://www.federalreserve.gov/robots.txt

The official directory links to the exact feed and describes RSS as
a normal way for subscribers to follow Board announcements. The general
Board copyright disclaimer says its Board-produced material is normally
public domain, with attribution, except separately identified rights and
third-party materials.

**This does not automatically authorize our crawler or the reuse of every
linked article.** Board site security policies also prohibit attempts
to circumvent protection. The available public source-retrieval tool
could not retrieve robots.txt and rejected rendering the RSS XML media
type. We have NOT inspected or parsed real RSS bytes in this build.
No robots allowance, feed compatibility or origin response behavior
has been positively confirmed.

The candidate is therefore recorded ONLY as **pending and disabled**
in config/first-real-source-candidate.v1.json. It is NOT seeded into
a database, NOT approved and NOT an active collection source.

## The other problem: two simultaneous requests

**How it should work:** Chuck must reserve a request slot before touching
the network. Only if there is quota left, the source's manual approval
is valid, and enough time has passed can the request be considered.

**How it worked previously:** Build 04 checked a fake caller-supplied
usage ledger. Two different requests could both see the same remaining
quota, and resetting counters at midnight could violate minimum spacing.

**Build 06A code:** A proposed additive migration
db/migrations/0003_phase2_pilot_quota.sql, plus a *pure*
shared/offlinePilotQuota.js function that prepares six parameterized
SQL statements. Only a local SQLite test harness executes them.

Proposed limits are purposely conservative:

| Control | Build 06A pilot plan |
| --- | --- |
| Total requests across all sources | Max 3 per UTC day |
| Requests for any one source | Max 2 per UTC day |
| Minimum gap for a source | 3600 seconds, including across UTC midnight |
| RSS response size | 64 KiB |
| HTTP redirects | 0 |
| Automatic retries | 0 |
| Collection schedule | None; manual only |
| Workers AI processing | 0 |
| Production network requests | 0 |
| Actual Cloudflare quota/migration writes | 0 |

Four new **proposed** Phase 2-only tables support that reservation design:
global daily usage, source daily usage, source last-request clock, and
a unique reservation history. A duplicate reservation ID fails. Each
conditional usage update has a SQL CHECK guard using SQLite's changes()
count; failed approvals or exhausted quota make the whole local
transaction roll back. The cross-day source clock protects the waiting
period when the UTC date changes.

D1's documented batch() API executes statements sequentially as a
transaction and rolls back a failed batch. However, **we have only tested
the design in local SQLite**, not real multi-invocation Cloudflare D1.
A future rollout must test the actual D1 binding, retries and failures.
Do not claim those tests are already complete.

## Production obstacles that are still open

- Robots.txt and feed accessibility must be verified by a human source
  reviewer. Confirm any applicable automated-access restrictions.
- A real publisher feed may use RDF, Atom, unusual XML, cross-domain links,
  additional markup or response sizes our fixture-only reader rejects.
  Replace the fixture parser with reviewed, robust XML handling.
- Real outbound requests must use an approved exact URL. Cloudflare Workers
  requests should set redirect: manual and never forward authentication
  headers to unknown hosts. **DNS/IP rebinding safety is not implemented.**
  Do not attach fetch() to the offline policy preview.
- An authenticated internal operator and independently checked source
  rights are mandatory before any source becomes enabled.
- Real quota reservations need an operator-controlled, transactionally
  tested D1 path and a separate full rollback plan.
- D1 quotas are not an account-wide Cloudflare cost cap. Monitor Workers,
  D1, storage and subrequest costs. The $5/month target is not a
  platform billing lock.
- No live D1 migration was applied and no Cloudflare Worker was deployed.

## Required release steps before a single real collection

1. Independently verify RSS link, current robots rules, and publisher terms
   allowing the intended automated use; record reviewer, time and expiry.
2. Confirm actual feed XML, response type, and linked hostnames without
   bypassing CAPTCHAs or bot restrictions.
3. Complete a Cloudflare-compatible outbound-network/SSRF design and
   review it. Explicitly reject redirects and unknown hosts.
4. Put a reviewed XML parser behind strict decompressed body-size and
   total request-time limits.
5. Validate the new quota migration against a separate D1 test database
   before applying it to the dedicated chph2-mi-db; test real races.
6. Measure and constrain usage, with a separately reviewed manual stop.
7. Obtain explicit permission for a short single-endpoint activation,
   then deploy and watch one bounded request, retaining audit and rollback.

**No step can be inferred complete from a green local test.**

The Build 06A local atomic-quota tests also covered cross-midnight
spacing, repeated request IDs, two-source global usage, concurrent
attempts, expiry, source revocation and schema-level access rules.
Those results must not be interpreted as measured D1 production behavior.

## Technical source references

- Federal Reserve RSS listing: https://www.federalreserve.gov/feeds/feeds.htm
- Federal Reserve copyright/disclaimer: https://www.federalreserve.gov/disclaimer.htm
- Federal Reserve site rules: https://www.federalreserve.gov/website-linking-policies.htm
- D1 batch transaction behavior:
  https://developers.cloudflare.com/d1/worker-api/d1-database/
- Worker redirect security guidance:
  https://developers.cloudflare.com/workers/runtime-apis/request/
- D1 variable usage/billing:
  https://developers.cloudflare.com/d1/platform/pricing/

## Completion estimate

Build 06A is a preparatory stage **inside Build 06**, not the full live
pilot. Part 2 entered at **46%**. After successful source-only CI, the conservative
revised engineering estimate is **~50% (+4 percentage points)**.
The overall three-part Phase 2 estimate becomes approximately **~49%**.
Those figures indicate source-only engineering progress, not production
availability.

**Next after this checkpoint:** live-source permission decision and
egress design, then a separately authorized safe network pilot.
