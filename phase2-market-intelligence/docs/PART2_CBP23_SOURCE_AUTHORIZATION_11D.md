# BUILD_11D — Official-source authorization decision dossier (SOURCE ONLY)

**Acceptance:** Source commit `8473535de26dc24e7f7ce796369e2af780bfe9cf`;
[GitHub CI 38891606525](https://github.com/KaranBarua01/CHUCK/actions/runs/38891606525)
PASS 611/611 tests, isolated local D1 safeguards and three
Worker dry-runs. The first run 38891467188 caught a
test-only attempt to mutate an intentionally frozen
request descriptor; corrected before acceptance.

**Scope:** CHUCK Phase 2 Part 2 on
`phase2/market-intelligence-collection`. This is an **offline,
nonexecuting operator decision packet**. It authorizes **zero real
publisher HTTP requests, zero cloud expenditure, zero production D1
writes, zero source admissions, zero paid-model calls and zero
LYNX/CQI changes**.

## Question this build answers

Before requesting permission for *one* genuine original publisher
archive, what must be independently verified, which limits must be
actually enforced, and which human decisions are still missing?

The candidate is exactly:

```text
GET https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip
```

The file is the Census 2023 State County Business Patterns ZIP
with declared **2017 NAICS**. The previous 10J documents described
a June 26, 2025 release and a public directory listing. These
are **historically recorded documentation observations, not a
fresh publisher verification in BUILD_11D**. The previously accepted
10I local file fingerprint is
`9fc306ecc4f9633092e2432c2db2acdf53798da0480e6f6beeb953d583b41ede`.
This fingerprint is from an operator-held local file, not a
Census-authenticated original checksum/signature.

## Composed validation

`shared/cbp23AuthorizationDecisionDossier.js` exports
`buildCbp23AuthorizationDecisionDossier({baseline,candidate})`
and `renderCbp23AuthorizationDecisionDossier()`.

Inputs are the **original two BUILD_11C capture pair objects**,
not submitted reports or approval states. It recomputes all
prior 11C -> 11B -> 11A/10Z/10Y -> 10J/10K/10L/10W/10X
validators, and independently rebuilds the original 10J.2
Census provenance, 10J.3 release receipt and 10J.4 exact-host
preflight for both inputs.

Every Census source policy item must stay either
`not_reviewed` or `operator_reported`. An operator report
is **not independently authenticated publisher permission**.
All seven host/rights/robots/revision checks, even if completed,
still have `permissionGranted=false`.

The decision matrix has eight BLOCKED items:

1. Exact Census publisher/archive byte origin and edition.
2. Current www2 host robots and automated access restrictions.
3. Static ZIP reuse rights, privacy, citation and attribution.
4. 11C local ZIP/CSV revision/duplicate investigation.
5. Real transport timeout, DNS/TLS binding, abort and byte limits.
6. Cloudflare cost, quota and fail-closed rollback audit.
7. Separate, explicit operator consent for the exact one-shot source.
8. Independent market evidence and cross-survey publication review.

The dossier retains three possible **unverified LOCAL** 11C
classifications: identical ZIP bytes, different ZIP packaging
with the same CSV, or different CSV contents. Different files
require manual investigation of official release and errata.
Neither copied bytes nor two fictional timestamps prove a new
publisher revision, independent original or market growth.

Census CBP 2023/2017 NAICS and the separate operator-local
QCEW 2024–25/2022 NAICS example are NOT automatically joined,
crosswalked or promoted to current market evidence. Missing
and suppressed data are not zero.

## Proposed limits — only for a future separately authorized design

| Parameter | Proposed boundary | Status now |
| --- | --- | --- |
| Source | Exact HTTPS URL and `www2.census.gov` host above | No access approved |
| HTTP method | `GET`, no query, credential-free, no cookies | No execution |
| Requests | At most 1 if specifically approved later | 0 approved |
| Redirects and retries | 0 and 0 | Not implemented in live client |
| Concurrency | Maximum 1 | No live client |
| ZIP body size | 25,165,824 bytes (24 MiB) | No live stream abort |
| Expanded CSV size | 268,435,456 bytes (256 MiB) | Verified only in offline ZIP code |
| Actual wall-clock deadline | 30,000 milliseconds | No real abort deadline tested |
| DNS/TLS | Exact publisher peer verification, no host substitution | Unverified |
| Budget | Monthly Cloudflare target around USD 5 | **Not** a hard spending cap |
| New spend/resources | 0 authorized | Not approved |
| Production D1 / AI | 0 writes and 0 model calls | Disabled |

**Design ceilings are not enforceable runtime controls.**
The existing $5 Cloudflare target is a planning constraint,
not a provider billing ceiling or evidence that a request is free.

## Required original-source evidence before any network authorization

Reviewers must obtain separately grounded evidence of the
current `www2.census.gov` robots/automation rules, bulk
static ZIP distribution and reuse terms, release edition/
revision and corrections, attribution/privacy restrictions,
original publisher byte custody, and cost/rate/operational
exposure. A documentation host `www.census.gov` is not the
same policy scope as archive host `www2.census.gov`.
Generic Census API terms or an API key are not automatic
authorization for the ZIP host. A source listing, HTTP 200,
operator-entered ETag or local SHA-256 match does not establish
Census-signed original bytes or legal reuse permission.

Even after independently resolving the policy checks, a
future real source action requires **separate explicit user
authorization** with the exact URL, approved request count,
enforced bounds and rollback. Approval of BUILD_11D does not
authorize that action. A real fetch would then need its own
implementation, QA, receipts and production gating.

## Local demonstration (fictional only)

Run from `phase2-market-intelligence` with a prior unapproved
10Y original packet, two annual QCEW CSV samples and two
**fictional** original-Census-format ZIP fixtures:

```sh
npm run research:cbp-authorization -- --packet-file demo.operator-source-admission.json --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv --first-zip-file baseline.synthetic-cbp23.zip --second-zip-file candidate.synthetic-cbp23.zip --baseline-year 2024 --candidate-year 2025 --vintage 2022 --qcew-codes 336412,333242 --cbp-codes 336412,333242
```

It prints `CURRENT DECISION: NOT AUTHORIZED — ZERO PUBLISHER
REQUESTS`. There is no option to turn this into a live GET
or to write an approval to a source registry. Input files
are bounded local regular files; URLs, symlinks, traversal
and unsupported flags are rejected.

```sh
npm run research:cbp-authorization:test
```

12 regression groups assert that identical local archives,
changed ZIP wrapper, modified full CSV, filled human checklists,
forged approvals, receipt hash claims, stale snapshots, external
URLs, unsafe local files and altered report data do not grant
publisher access. The local dossier SHA-256 is a reproducible
fingerprint of review facts, **not a signed authorization**.

## Acceptance and next decision

Acceptance requires full non-deploying GitHub Actions source
tests, frozen Phase 1 guard, isolated local D1 safeguards and
three Worker dry-run compilations. Then record the exact SHA
and passing CI in the canonical handoff and Part 2 progress
tracker.

The next milestone should address the independent policy/origin
evidence gap or, if still no real-source authorization, an
offline-only signed-off checklist and release rejection test.
Avoid endlessly treating more synthetic tests as real-source
readiness.

Engineering progress estimates remain scoped Part 1 100%,
Part 2 ~65%, Part 3 0%, overall Phase 2 ~55%. No percentage
increase is justified by an unapproved offline dossier.
