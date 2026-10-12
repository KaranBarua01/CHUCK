# Build 08A — Offline Discovery-Source Review

Status: source-only, deterministic local review preparation.
No LLM, publisher download, production D1 write or Worker deployment.

## Why this can progress while the Bing allowance is exhausted

Chuck successfully contacted Bing News RSS twice on October 12, 2026 UTC,
but retained zero source links because all nine returned entries from
each request were filtered. Until the next explicitly permitted capture,
there are no current real market facts to analyze.

This build prepares the next workflow independently of the search provider.
Source-card JSON from either Bing or GDELT can be validated and placed in
a human-review queue. Source titles, search-lens tags and publisher domains
remain unverified search metadata: NO article content is read.

## Commands

Current saved empty results from the earlier operator test can be triaged
with zero requests:

    npm run research:triage -- \
      --market "Automotive" --region "USA" \
      --question "Where are emerging automotive growth opportunities?" \
      --signals demand,technology,risk \
      --provider bing \
      --cards-file automotive-round2.bing-discovery.json

This will correctly show no links and NOT READY. A successful report here
demonstrates ONLY that the local triage workflow is executable, not that
real source evidence has been obtained.

When a future, separately authorized Bing request produces saved nonempty
source-link cards, rerun the command on that file. To export the locally
generated checklist add:

    --save-review-file automotive.review-queue.json

The local queue is not an approval ledger; file names are restricted,
exports will never overwrite existing files, and generated files are
ignored by Git. For GDELT cards use --provider gdelt. Provider labels are
operator declarations, not authenticated source attestations.

## Required independent review checks

1. Verify the true publisher, original URL and source identity.
2. Verify that the article actually concerns the chosen MARKET and REGION.
3. Verify publication date at the publisher (not merely feed timestamp).
4. Review publisher access conditions, license and content reuse rights.
5. Read an original permitted document, confirm attributable facts and
   record methods, dates and primary numerical sources.
6. Check independent corroboration and meaningful counter-evidence.

Every item remains pending_operator_review. All checks are initially
not_checked. No code automatically promotes a candidate to verified
evidence, confirms independent reporting or decides market direction.

Existing Cloudflare Workers and production D1 schema are unchanged.
The two daily search budgets stay as originally recorded; this command
never touches them. Build 08A is workflow readiness, NOT Part 3 evidence
synthesis or an increase in live market-intelligence completion.
