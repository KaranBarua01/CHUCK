# BUILD_CLIENT_PILOT_01 — Bremer public-source intelligence demonstration

**Status:** Source-only pilot accepted: code `cfe0838c70f0c3b8eea94d2bf0da275dfca781b5`, [CI 39241888412](https://github.com/KaranBarua01/CHUCK/actions/runs/39241888412) **689/689 tests PASS**. No production release or verified QBO. This is a separate
thin client-application layer and does NOT replace Phase 2 BUILD_12A–12F.
**Snapshot:** 2026-10-19. **No external API, crawler, LLM, Cloudflare Worker,
production D1, paid operation, buyer outreach or real QBO generation.**

## Purpose and boundaries

Demonstrate Jithin's requirements through an initial account-specific analysis
while retaining the original independent U.S. market-intelligence engine:

1. Understand a manufacturer's processes and material capabilities.
2. Collect **manually reviewed, publicly accessible** U.S. publisher announcements.
3. Screen candidate organizations against known material/process limits.
4. Rank **research tasks**, not buyer purchase propensity.
5. Explain why a signal is only a research hypothesis and what is missing.
6. Refuse to guess an existing campaign when authorized campaign metadata is absent.
7. Generate provisional source-linked SDR qualification questions.
8. Keep market analysis, account-fit and commercial execution logically separate.

The sample contains **public information only** from Bremer Manufacturing's site,
GEA, Vermeer and Rehlko. Manufacturer announcements DO NOT establish outside
sourcing requirements, open RFQs, buying intent, or a Qualified Business Opportunity.
The example client does not contain restricted OS fields, historical QBO records,
buyer meeting notes, RFQs, POs, drawings, personal contacts or financial terms.
Do not add these records, even when names are removed, without confirming the
intended analysis and storage permissions. Do not publish internal account profiles.

## Run from phase2-market-intelligence/

Run the existing package tests plus the new offline pilot tests:

    node --test tests/client-intelligence-pilot.test.mjs
    npm run check

Generate a standalone, expandable, entirely local browser page:

    node scripts/build-client-intelligence-pilot.mjs \
      --input examples/bremer-public-pilot.v1.json --format html \
      > bremer-intelligence-local.html

Open the generated HTML locally in a browser. It uses **no JavaScript**, remote
assets, forms, storage, fetches, telemetry or model inference. It has a restrictive
Content Security Policy, HTML-escaped text and public HTTPS publisher links.
The local HTML should not be deployed or treated as an account-authenticated app.

To inspect the data model and potential integration contract:

    node scripts/build-client-intelligence-pilot.mjs \
      --input examples/bremer-public-pilot.v1.json --format json

The input JSON can be replaced with a permitted, explicitly reviewed public-source
snapshot using the same strict schema. The CLI rejects absolute/parent-traversal
paths, symlinks, excessive file size, extra fields, unsafe source URLs, secret-looking
URLs, malformed or future event dates and flagged restricted input.

## Demo facts and source limitations

**Bremer public capabilities** (NOT private OS onboarding):
- https://www.bremermfg.com/custom-aluminum-casting/
- https://www.bremermfg.com/custom-aluminum-casting/machining/

**U.S. manufacturer statements** (publisher-owned self-report, manually reviewed
on 2026-10-19, not independent procurement confirmations):
- GEA (2026-09-30): Janesville, Wisconsin manufacturing/research expansion:
  https://www.gea.com/en/news/trade-press/2026/gea-expand-janesville-campus/
- Vermeer (2026-05-21): Bondurant, Iowa manufacturing expansion:
  https://www.vermeer.com/na/news/vermeer-breaks-ground-on-all-new-des-moines-facility-expanding-iowa-manufacturing-footprint
- Rehlko (2026-06-01): Kenosha assembly capacity for backup generator enclosures:
  https://www.rehlko.com/en-US/newsroom-rehlko-expands-assembly-capacity

GEA's potential equipment-component use is an **analyst hypothesis**.
Vermeer's aluminum-casting need is unknown; its press release is older than 90 days.
Rehlko's announced eFRAME enclosure activity is NOT direct evidence of casting need.
No market-wide "2026 casting growth" claim follows from these three company releases.
Signals are ranked only for manual **research order** based on declared adjacency
and age, NEVER as prospect conversion probabilities or a QBO score.

## Engine contracts and use-case honesty

Files:
- client-pilot/clientIntelligence.js: strict public schema, exclusion gates,
  traceable source facts and research priority; missing requirements remain unknown.
- client-pilot/renderClientPilotHtml.js: offline static browser report.
- scripts/build-client-intelligence-pilot.mjs: read-one-file CLI with stdout output.
- examples/bremer-public-pilot.v1.json: deliberately limited public-source snapshot.
- tests/client-intelligence-pilot.test.mjs: negative/security and positive checks.

Campaigns are an optional **authorized metadata-only** array of existing names,
target industries and supported processes. If absent, output says
"not_evaluable_without_authorized_campaign_records". If supplied, industry
and documented-process overlap are only *candidates for human review*. Known
material/process mismatches veto campaign overlap; no performance/QBO inference,
automatic outreach or campaign activation is implemented.

An SDR question is an **analyst-authored hypothesis**, not a claim about a buyer's
unconfirmed manufacturing requirements. A public expansion announcement is not a
promise that an OEM will source aluminum sand castings from Bremer.

No existing CHUCK production Worker, D1 binding, Part 1 branch or BUILD_12
collector configuration is changed. The ~$5 Cloudflare target remains an
unevaluated budget goal; this particular pilot uses zero Cloudflare runtime calls.

## Remaining chunks

**Chunk 02** — if permitted public evidence and existing campaign metadata
are available, extend opportunity comparisons to a clearer GTM decision sheet
and campaign/SDR review flow; add stronger negative-case tests. Without campaign
metadata, do NOT invent a winner.

**Chunk 03** — small acceptance demo and walkthrough using reviewed public
evidence, optional authorized client data intake, coverage limitations,
regression checks and handoff. No live source promotion or paid intelligence.

**Do not expand** the pilot to NDA-covered meeting summaries, RFQs, POs,
confidential customer names, or Circle notes without separate data-governance
design and explicit scope review.

## Next acceptance requirements

- GitHub CI test suite passes on the isolated collection development branch.
- All new files are additive; frozen branches and production configs unaffected.
- Public fixture passes schema, technical veto, no-false-QBO, no-false-campaign,
  future-date/URL and HTML escaping tests.
- Acceptance is **source-level pilot evidence only**, not an approved market
  conclusion, production deployment, verified client match, or functional LLM.
