# BUILD_10K — Offline multi-source evidence quality and competing-signal diagnostics

**Engineering date:** 2026-10-14  
**Branch:** phase2/market-intelligence-collection  
**Scope:** source-only, deterministic offline evidence quality, with synthetic and local operator-supplied notes. No new publisher requests, scraping, company harvesting, paid AI, Cloudflare production, or D1 writes.  
**Acceptance:** subject to commit-specific GitHub Actions CI, not publisher authenticity.

## Goal

After BUILD_10J.1–10J.5, the public Census 2023 CBP archive and an accepted local real-format parser exist, but CHUCK lacks independent authentication of the exact government ZIP bytes or clearance for automated access. Instead of repeating the same source-provenance paperwork, BUILD_10K creates a practical multi-source **diagnostic layer** over CHUCK's existing offline unverified market-brief schema.

It does NOT assert market growth, classify companies, compare years without a crosswalk, automatically approve a source, or claim independent factual confirmation.

## Source contracts reused

- The input includes the existing BUILD_07A BRIEF_MODE, containing origin, asOf, research and cards.
- Input origin must be **fictional_demo** or **operator_supplied**. Bing/GDELT metadata cards are intentionally excluded: search links and headlines are not article contents or verified evidence.
- Existing buildOfflineMarketBrief checks research market/region/question, approved signal taxonomy, bounded counts, publication/capture times, HTTPS URLs and source-ID prefix, while marking every card unverified.
- Exactly one new quality annotation must match every source card by **both sourceId and canonical URL**. No unexpected, duplicate, or missing annotation is accepted.

## Quality annotations, not verified claims

Every annotation has exactly these keys:

| Field | Purpose | Review semantics |
| --- | --- | --- |
| sourceId, url | Exact match to original offline source card | No new source can be created by a floating annotation |
| rootDocumentId | Human-declared underlying original publication family | Same root in multiple articles is NOT independent corroboration |
| sourceRole | primary_release, secondary_report or operator_note | Human description only; cannot promote factual or legal certainty |
| indicatorId | Normalized metric identifier | Operator-declared; not validated against publisher methodology |
| unit | persons, establishments, usd, thousand_usd, index, percent, days or qualitative | Different units never auto-combine |
| geography | US or stated two-digit FIPS-like code | Operator-declared geographic scope |
| referenceYear | Integer historical year or null for qualitative notes | 2023 CBP cannot prove 2026 CapEx, bookings or demand |
| naicsVintage, naicsCode | Both null, or 2017/2022 with 6-digit code | Even matching digits do not prove a verified historical crosswalk |
| methodologyId | Operator-stated measurement definition family | Equal labels do not authenticate methods |
| valueStatus | reported, suppressed, missing or not_applicable (qualitative only) | Missing/suppressed values MUST stay null, not zero |
| value | Bounded nonnegative decimal text or null | Numeric values are human reports, never independently certified |

Unknown numeric observations cannot count as comparable records. All quality annotations and the existing source cards remain unverified. The source cap is 30 cards and the inherited research plan caps unique source IDs to 10. Input JSON is limited to 64 KiB.

## Strict matching conditions

A card participates in a **potential** numeric disagreement scope only when:

1. A published date is in the selected lookback period and the original source card includes a polarity of supports or contradicts. Unknown publisher publication date or stale published dates do not count.
2. A reference year is explicitly given and is the report year or no more than one calendar year before asOf; older figures remain visible as *historical evidence only*.
3. Its numeric valueStatus is reported, with a valid bounded decimal value; missing, suppressed and qualitative entries do not fill numeric signal slots.
4. Its signalType, indicatorId, unit, geography, referenceYear, naicsVintage, naicsCode and methodologyId are exactly equal to any proposed comparison record.
5. Potential opposing operator tags require different human-declared rootDocumentId and different publisher **labels**. Reposts with a shared root do not count as independent support or opposition.

**Important:** Matching scopes, labels and roots are still all operator-supplied assertions. Even if two apparently different publishers report opposing findings, the module marks only **operator-tagged potential disagreement**, never a factually verified contradiction, independent corroboration, market direction or investment signal. There is no ratio, forecast, weighted-confidence score or market verdict.

## Diagnostics and next evidence tasks

The resulting report identifies:

- Re-used original publication roots and copied/reposted observations.
- Missing or stale publisher dates, disclosure suppression and missing values.
- Different measurement methods, years, units or geography that cannot be combined.
- 2017 versus 2022 NAICS entries and unresolved crosswalk risks.
- Scope-matched opposing human tags that warrant inspection of primary evidence.
- Signals with no recent comparable numeric observations or no plausible counter-evidence.
- Explicit absence of independently verified sources, publisher rights, and release-byte authenticity.

The output ALWAYS keeps independentEvidenceEstablished, marketDirectionEstablished, decisionReady, publicationEligible, analystAutoRunAllowed, sourceCollectionEnabled and productionReady **false**. No model calls, network operations, quotas, D1 writes or Cloudflare deployments.

## Files

- shared/offlineEvidenceQuality.js — pure assessor and escaped Markdown reporter.
- examples/synthetic.evidence-quality.json — fictional six-card example with copied demand coverage, an opposing fictional index, a suppressed historical 2017 NAICS figure, a newer 2022 NAICS figure, and an undated qualitative risk note.
- scripts/assess-evidence-quality.mjs — local JSON preview, with fixed safe basenames, optional no-clobber ignored report, symlink rejection and strict 64-KiB input cap.
- tests/offline-evidence-quality.test.mjs — synthetic regressions and abuse cases.
- package.json — research:evidence-quality / syntax checks in existing no-deploy CI.
- .gitignore — locally provided raw operator notes and generated reports stay out of Git.

### GitHub-hosted demo

From the project directory on any Node-capable development environment:

    npm run research:evidence-quality

This runs a committed **fictional** example. For a real user-supplied OFFLINE file only:

    node scripts/assess-evidence-quality.mjs --input-file local.operator-evidence-quality.json

Optionally add:

    --save-report-file local.operator-evidence-quality-report.json

No PowerShell step is necessary to test or accept the feature: the existing GitHub Actions tests execute automatically on the dev branch. Operator-local Census archives and private source dossiers should NOT be uploaded.

## Unresolved gates and next safe build

The broader BUILD_10J publisher ZIP identity, host-specific robots/automation rights and release history remain OPEN. BUILD_10K does not change dataset catalog status or the agreed $5 Cloudflare target (which is not an enforced cap).

**Next safe engineering step after CI:** build a deterministic offline *evidence-gap research queue*, using these diagnostics to specify exactly which primary documents, competing sources, definition checks and crosswalk verifications are missing. That is a research workflow, not a crawler or LLM-enabled analyst. A later human-authored interpretive report must cite verified primary evidence and explicitly separate historical trends from present demand. Any actual publisher request, production action, paid model, API-key setup, company identification or deployment needs separate operator approval.

Engineering percentages may remain unchanged until evidence provenance and collection-readiness gates are materially advanced: Part 1 100% frozen, Part 2 ~65%, Part 3 0%, overall Phase 2 ~55%.

## Source-only CI acceptance (2026-10-14)

- **Feature SHA:** `ef299ce0a2c5e5c91c10f1d6cb82c901beff9b76`.
- **GitHub Actions:** [38589466959](https://github.com/KaranBarua01/CHUCK/actions/runs/38589466959) — **SUCCESS**, full source suite including the fictional demo, synthetic negative tests, local D1 safeguards, frozen-branch checks and all three Worker dry-runs.
- No personal-source upload, existing 10I ZIP replay, publisher HTTP request, model/API fees, production D1 or Worker deployment. All evidence and market verdict gates remain blocked.
- **BUILD_10K OFFLINE ENGINEERING ACCEPTED; NOT independently verified market intelligence.** Next source-only step is BUILD_10L evidence-gap checklist. Completeness estimates held at Part 2 ~65%, Phase 2 ~55%, Part 3 0%.
