# Build 10C — Federal Reserve G.17 Source Verification (OFFLINE ONLY)

**Current scope:** Local operator review worksheet and a fail-closed
verification report. No official endpoint approved, no source registered
for crawling, no HTTP request initiated, no Cloudflare/D1 write, no
model call and no additional charges. CI accepted on 2026-10-13: [GitHub Actions run 38398163002](https://github.com/KaranBarua01/CHUCK/actions/runs/38398163002) passed source and local D1 tests and three Worker dry-runs. No network source rights or real publisher permission has been independently established.

## Why 10C exists

Build 10B validated the structural content of an operator-supplied
Federal Reserve G.17 Table 3 CSV. That test **did not** prove who
published the file, whether the bytes match an official download, whether
robots permits automation, or whether the intended commercial reuse is
allowed. No CSV-contained release timestamp establishes publication.

The existing publisher-first catalog labels the Federal Reserve G.17
Table 3 HTML page as a **landing/documentation URL**:

https://www.federalreserve.gov/releases/g17/current/table3.htm

It is NOT a machine endpoint already cleared for automatic download.
An unrelated prior Federal Reserve press-release RSS candidate is NOT
G.17 automotive data and cannot be substituted.

## What this build provides

The new `shared/frbG17SourceVerification.js` and
`scripts/verify-frb-g17-source.mjs` offer eight independently named
manual checks:

1. Publisher identity and official dataset ownership.
2. Exact machine-readable data endpoint and HTTP method.
3. Official release date and current/historical freshness.
4. Historical revisions and update schedule.
5. Terms, rights and permission for the intended reuse.
6. Current publisher robots rules and automated-access restrictions.
7. Measurement units, seasonal adjustment, coverage and methodology.
8. Independent corroboration and meaningful counter-evidence.

Every check starts `not_checked`. A human may manually change it to
`operator_reported` only with a canonical public HTTPS reference,
30–400-character note, and UTC review time no older than 30 days.
Publisher-related checks accept only the exact official
`www.federalreserve.gov` hostname; the robots check must reference
`https://www.federalreserve.gov/robots.txt`. Corroboration must
reference a distinct public hostname, though this does not prove
independence or source quality.

Optional `claimedReleaseDate` (YYYY-MM-DD) requires an
`operator_reported` publication-date check. Optional
`candidateDataEndpointUrl` requires an `operator_reported`
exact-endpoint check and a canonical official HTTPS URL.
Neither field is ever independently authenticated or executable.
Unsafe URLs, secret-bearing query strings, forged approvals,
unknown fields, stale operator reviews, or changed publisher
identities fail closed.

## How to run — no network or Cloudflare resources

From `phase2-market-intelligence` on the active collection branch:

    npm run research:verify-frb-source -- \
      --as-of 2026-10-13T15:00:00Z \
      --save-draft-file automotive.frb-source-review.json

This creates a local review JSON (exclusive, no overwrite) and prints
a blocked checklist. The file is Git-ignored and has restrictive
permissions. Edit its eight `checks` entries only after personally
checking sources; use `operator_reported` rather than `approved`.
Example entry:

    "publication_date": {
      "state": "operator_reported",
      "referenceUrl": "https://www.federalreserve.gov/releases/g17/current/table3.htm",
      "notes": "Publisher release page reviewed manually; date still requires independent confirmation.",
      "checkedAt": "2026-10-13T14:00:00Z"
    }

A matching `claimedReleaseDate` may be added after a human review;
the validator checks only date shape, not whether it is true. The input
`checkedAt` must not be in the future relative to `--as-of`. For a
real review, use current UTC values, not the historical example.

Run again with the saved observations (omit the output flag to avoid
writing any file):

    npm run research:verify-frb-source -- \
      --review-file automotive.frb-source-review.json

Optional local CSV identity can be linked, still UNVERIFIED:

    npm run research:verify-frb-source -- \
      --review-file automotive.frb-source-review.json \
      --csv-file FRB_G17.csv \
      --save-packet-file automotive.frb-source-verification.json

The CSV parser enforces the same strict 64 KiB/known-six-series rules
from Build 10B. The output packet contains only its checksum, periods
and counts — not the raw observations. Its hash is an operator-local
file identifier, not proof of an official publisher version.
Outputs use no-overwrite writes, remain local and are Git-ignored.

## Hard release blocks and cost safeguards

The output ALWAYS states:

- `sourceCollectionEnabled=false`, `trustedSourceApproval=false`
  and `productionReady=false` even when all eight checks are reported.
- `publisherAuthenticityVerified=false`,
  `actualPublisherTermsVerified=false`,
  `actualRobotsPermissionVerified=false` and
  `independentCorroborationVerified=false`.
- `networkRequests=0`, `cloudflareWrites=0`,
  `modelCalls=0`, `eligibleAutomatedEvidence=0`.
- Active approved max publisher requests per day is **0**.
  A hypothetical later release would require separately reviewing
  an upper bound of 1 request/day, 86400 s interval, 65536-byte
  response cap, 10000 ms timeout and zero redirects. These are
  suggested OFFLINE bounds, not a real network or billing guard.
- No amount of manually reported observations can enable the Collector
  or publish an Analyst conclusion. Trusted source review and explicit
  operator release remain separate mandatory gates.

## What remains after this milestone

1. Human-verify the official exact download endpoint, rights/robots,
   current release timestamp, revision behavior and data format.
2. Record a trustworthy provenance and original-publisher confirmation
   without equating a manually downloaded CSV with authenticated bytes.
3. Agree on automated access frequency and Cloudflare cost safeguards
   within the $5 target, which is **not** a guaranteed billing cap.
4. Obtain explicit approval before any real publisher fetch, D1 write,
   new Worker deployment or paid reasoning.
5. Only after independently reviewable verified evidence exists should
   Chuck derive cautiously sourced market signals or a thesis.

Build 10C adds review instrumentation, **not** production source
approval or a working market-direction engine. Engineering completion
remains Part 2 **65%**, overall Phase 2 **~55%**, Part 3 **0%**.
