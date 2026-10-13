# Build 10C — Federal Reserve G.17 Source Verification (OFFLINE ONLY)

**SUPERSEDED DIRECTION (2026-10-13):** The operator explicitly selected
an **open-data-first, no-individual-permission-contact** source strategy.
The Build 10E Federal Reserve inquiry below was NEVER submitted and is
now retained as historical draft documentation ONLY, not a next step.
Do not contact any publisher. Prefer separately documented no-signup
public APIs with compatible published reuse terms; skip sources that
need individual permission or have unresolved restrictions. See
`docs/PART2_OPEN_DATA_FIRST_SEARCH.md`. G.17 local parsing remains valid;
its automatic source collection stays disabled.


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


## Build 10E — Research-only publisher access review (2026-10-13)

**State: PRELIMINARY DOCUMENTARY RESEARCH; NOT SOURCE APPROVAL.**
This section records public publisher documentation examined for a
proposed monthly data integration. It does NOT transform 10C's
operator-reported worksheet entries into trusted approvals and it
does NOT grant any release capability or network budget.

### Official references and supported observations

1. **Owner, content, units:**
   https://www.federalreserve.gov/releases/g17/current/table3.htm
   is the Board of Governors G.17 Table 3 release page for motor
   vehicle assemblies, displaying the September 18, 2026 release.
   Its figures are in millions of units at a seasonally adjusted
   annual rate. The manually uploaded historical TXT itself has
   no embedded release date or unit statement.

2. **Candidate historical TXT data path:**
   https://www.federalreserve.gov/releases/g17/Current/ipdisk/table3.htm
   links a "Seasonally Adjusted" text option. An operator previously
   opened https://www.federalreserve.gov/releases/g17/Current/ipdisk/auto_sa.txt
   in a browser and supplied the original file. That identifies an
   official-host download *candidate*, not a permitted CHUCK crawler URL.

3. **Format and cadence:**
   https://www.federalreserve.gov/releases/g17/download.htm
   says Board text files are updated monthly and their lines hold an
   industry code, year and up to 12 monthly four-decimal values. It
   warns some series identifiers may change with annual revisions.
   The release calendar at
   https://www.federalreserve.gov/releases/g17/default.htm
   lists October 16, 2026 as the next monthly release and
   November 24 as the 2026 annual revision.

4. **Revisions and method:**
   https://www.federalreserve.gov/releases/g17/revisions/Current/DefaultRev.htm
   documents the 2025 annual revision, including updated vehicle
   assembly seasonal factors. Board material identifies both
   routine updates and historical revisions; a future collector
   must version publisher snapshots and never silently overwrite
   prior evidence.

5. **DDP alternative:**
   https://www.federalreserve.gov/DataDownload/help/default.htm
   describes a "Direct download for automated systems" link for
   Data Download Program packages. This is documentation of a DDP
   facility, **not permission for automated requests to
   auto_sa.txt** and not a general commercial-use licence.
   https://www.federalreserve.gov/data/data-download-fred-information.htm
   announces the planned removal of DDP "Build Your Package"
   in the week of November 9, 2026; do not rely on a custom
   DDP package link as a permanent endpoint without review.

6. **Board website security/policy:**
   https://www.federalreserve.gov/website-linking-policies.htm
   discusses security protections and unauthorized access. The
   operator opened https://www.federalreserve.gov/robots.txt
   and reported a "Page not found" response. A missing robots
   document is **neither an allow rule nor a prohibition**.
   Current robot directives, throttling policy, intended commercial
   reuse and automated access to the TXT link remain UNKNOWN.

7. **FRED is not an automatically approved substitute:**
   https://fred.stlouisfed.org/legal contains separate terms
   governing FRED services and data, including restrictions on
   extraction, commercial use, caching and AI-associated usage
   (subject to full text and applicable exceptions). Its
   terms must not be silently treated as the Board website's terms,
   or vice versa. Do not build an unapproved FRED ingestion path.

8. **Official contact route:**
   https://www.federalreserve.gov/apps/ContactUs/feedback.aspx
   provides an Economic Data -> G.17 - Industrial Production
   subject. The Board's DDP partnership FAQ specifically directs
   Board-data questions to that form:
   https://www.federalreserve.gov/data/data-download-fred-information.htm
   The form asks for sender contact/location fields, which are
   not supplied here. NO inquiry has been submitted.

### Cross-reference against the eight 10C gates

| Gate | 10E document finding | Release status |
| --- | --- | --- |
| publisher_identity | Official Board G.17 Table 3 release identified | NOT APPROVED |
| exact_endpoint | Board-hosted `auto_sa.txt` candidate located | NOT APPROVED |
| publication_date | Sept. 18 release on HTML; no date in TXT | NOT ATTESTED |
| revision_policy | Board documents annual/historical updates | REVIEW REQUIRED |
| terms_and_reuse | No verified grant for CHUCK's intended commercial/AI use | UNRESOLVED |
| robots_automation | Browser reports `/robots.txt` not found | UNRESOLVED |
| units_and_methodology | Release labels units and SAAR; TXT omits them | REVIEW REQUIRED |
| independent_corroboration | TXT vs CSV exact local match shares Board origin; not independent | UNRESOLVED |

**Never set `operator_reported` solely from this assistant review.**
The current 10C JSON is an operator-only worksheet; its reviewer
timestamps and URLs must be independently checked by the operator.
No field should be changed to `approved`. External approval,
including a separate trusted review and explicit operator release,
must be evaluated in a later authorized task.

### Ready-to-submit inquiry (NOT SENT)

Use the official Contact Us form's **Economic Data / G.17 -
Industrial Production** routing; a sender must provide their own
contact details. Suggested body:

> We are evaluating CHUCK, a small market-intelligence research
> application, for analysis of publicly published U.S. motor vehicle
> assembly statistics. We have manually reviewed G.17 Table 3 and
> its seasonally adjusted historical text file
> (https://www.federalreserve.gov/releases/g17/Current/ipdisk/auto_sa.txt).
> The proposed automated usage would be approximately one GET request
> after a monthly release, with no bulk scraping. We would store
> historical observations and release-version metadata and use them
> for internal/commercial research, including potentially AI-assisted
> analysis and attributed charts or summaries. No automated use is
> currently enabled. Could you clarify:
>
> (1) Whether automated retrieval of this exact text endpoint is
> permitted, including any applicable robots, rate or User-Agent rules;
> (2) whether storage, internal/commercial research, redistribution
> of derived statistics, and AI-assisted analysis are permitted,
> and the required citation/licence terms;
> (3) whether this text endpoint is expected to remain supported
> through the DDP transition, or a recommended stable alternative;
> (4) how historical corrections/revisions and release timestamps
> should be identified; and
> (5) whether there is a public policy document governing these
> specific uses that we should follow.
>
> If another department manages this access policy, would you
> please route the inquiry or identify the correct contact?

### Gates retained

`sourceCollectionEnabled=false`; `trustedSourceApproval=false`;
`productionReady=false`; `analystEnabled=false`;
`publicationEligible=false`; `decisionReady=false`;
`networkRequests=0`; `cloudflareWrites=0`; `modelCalls=0`.
The collector has no approved publisher endpoint, and active
publisher daily requests remain 0. The proposed future once-per-
release request is **not activated**. No new spending or changes
to production D1/Workers. The approximate $5 Cloudflare target
is NOT a guaranteed cost ceiling.

**Next safe step:** Submit the inquiry through the official form
with the sender's own required details, record the case number or
response, independently corroborate the answer, and only then
review a separately approved, bounded ingestion pilot. Without
the publisher's answer, Build 10E is **OPEN / REVIEW PENDING**.
