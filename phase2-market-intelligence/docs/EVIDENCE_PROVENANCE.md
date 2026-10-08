# CHMI-P1-008 — Evidence and provenance foundation

**Source-only v0.1.6. Not deployed.** No additional Cloudflare Worker or D1
schema is required for this source-only validation.

## Intent

Market Intelligence must distinguish publisher evidence from inferred market
signals. Every future extracted assertion needs:

* a specific approved publisher and source registry identity;
* exact original canonical HTTPS URL;
* publication timestamp when available, UTC capture timestamp;
* source document title and a SHA-256 content fingerprint;
* an attributable summary, signal type and polarity;
* a conservative excerpt budget, plus explicit uncertainty;
* counter-evidence research coverage and manual human review before release.

The code in `shared/evidenceProvenance.js` stages evidence candidates and
returns `publicationEligible: false`. It **never fetches URLs, writes to D1,
performs model inference, or approves a market thesis**.

## Before collector integration (Part 2)

The source policy object in this module is a **trusted-DB-hydrated adapter
contract**, not data that an unauthenticated client may submit. A source is not
eligible to be staged unless the record is enabled, explicitly approved and
has independently recorded permitted-method, terms, robots and copyright
reviews, nonzero page budget, and conservative fetch spacing.

The current `chmi_sources` table does not persist all of these
review fields, and there are **zero approved live source records**. Part 2
must add a reviewed D1 migration and a trusted source adapter before any
collector writes. The adapter must revalidate redirects, resolved IP/DNS,
robots rules, license, request caps and canonicalization at fetch time.
Pure source validation does not imply network permission.

A candidate must contain no raw full article HTML or body text. Individual
excerpts are capped at 160 characters and 20 words. This is a conservative
engineering safeguard, **not** an assurance of copyright licensing; Part 2
must enforce aggregate publisher quotation and retention policies.

SHA-256 is supplied by the future capture layer and syntax-checked here; it
must be **computed and verified against captured content** by the trusted
collector. This validator alone cannot authenticate an external document.

## Review coverage

`assessEvidenceCoverage` returns publisher counts and issues for
insufficient independent confirmation, undocumented counter-evidence search,
no contradictory evidence, unknown publication date, and empty evidence.
Even if all coverage checks pass, the result is
`publishable: false` and `manualReviewRequired: true`.

Part 3 may draft a market thesis only from versioned, attributed evidence
saved by the trusted collector; conclusions must remain gated behind
independent review. The current Phase 2 API does not expose either
function. No LLM inference or website crawling is enabled.

## Test targets

The source-only regression suite rejects unapproved publishers, HTTP/private
URLs, credentials in canonical URLs, impossible timestamps, invented
corroboration, oversized excerpts and unrecognized signals. It also verifies
that both single-publisher and multi-publisher contradictory evidence stay
nonpublishable until approved.
