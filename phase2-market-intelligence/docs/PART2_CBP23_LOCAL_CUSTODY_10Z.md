# BUILD_10Z — Original local Census CBP archive custody and release receipt cross-check

**Scope:** CHUCK Phase 2 Part 2 backend development, isolated `phase2/market-intelligence-collection` branch.

**Source status:** strictly local operator-supplied bytes, **NOT** authenticated Census publisher evidence. No original publisher network retrieval, permissions, D1 production changes, AI or LYNX integration.

## Deliverables

The new source-only `shared/cbp23LocalCustody.js` accepts the actual bytes of one operator-held `cbp23st.zip` archive, a strict UTC as-of, exact six-digit NAICS filters, optional state FIPS and an optional original 10J.3 operator-reported release receipt. It does not accept a preapproved proof packet.

It composes existing BUILD_10I `projectCbp23Zip` streaming inflation, ZIP/CRC validation, 73-column record-layout validation, and BUILD_10H `parseOfflineIndustryStatistics` suppression/duplicate checks. The digest of the original ZIP, the full expanded CSV and the bounded industry projection are calculated from those actual local bytes.

The result separately reports (1) the locally calculated ZIP SHA-256 compared with the historical operator-accepted 10I ZIP fingerprint, (2) locally calculated SHA-256 and size compared with any untrusted 10J operator-reported receipt, and (3) bounded Census-format statistical parsing. A discrepancy is explicit; equality remains only a local observation, not an authenticated Census signature.

No request headers, user-supplied acquisition metadata, hash string or valid archive structure proves actual Census origin, exact release/revision lineage, permitted bulk host access, rights or current economic conclusions. Even a hypothetical byte match to the historical 10I copy never grants source approval.

The new `scripts/check-cbp23-local-custody.mjs` CLI only reads the exact local basename `cbp23st.zip` (maximum 24 MiB) and optionally a bounded `*.cbp-release-receipt.json` in the current directory. It refuses symlinks, traversal, unsupported flags, remote URLs and invalid source parameters. No output file is created.

## Local-only usage

```sh
npm run research:cbp-custody -- --zip-file cbp23st.zip --codes 336412,333242 --states 09,39 --as-of 2026-10-16T00:00:00Z
```

If an already-held, **operator-reported and untrusted** 10J.3 receipt is present, append `--receipt-file example.cbp-release-receipt.json`.

Test with `npm run research:cbp-custody:test`. Synthetic tests build official-format *fictional* archives; they never fetch or include original Census ZIP contents in GitHub.

## Original-source release gate remains unapproved

The exact archive candidate is `https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip` (2023 reference year; 2017 NAICS). Existing 10J.4/10J.5 review has NOT independently established the exact www2 host's current robots and automated bulk-download rules, reused-content rights, official revision ledger, or an independently authenticated publisher digest. Census API terms cannot substitute for ZIP bulk-host policy. 

Any future scoped source acquisition requires a new, explicit authorization covering this exact URL/host, current rights/robots checks, at most one GET and zero retries/redirects, strict 24 MiB archive ceiling, 30-second timeout, zero credentials, an original-byte hash and acquisition receipt, cost monitoring and stop/rollback rules. **No live request is authorized by this build.**

The historical local SHA-256, if it matches, only proves equality to that historical local copy. It does not establish official publication or current market movement. No collector, approved source, new Worker/D1 binding, database write, paid model or LYNX website change is performed.

**Engineering completion estimate unchanged:** Part 1 100% scoped, Part 2 approximately 65%, Part 3 0%, whole Phase 2 approximately 55%. Only independent publisher authentication and source rights evidence can change source-readiness conclusions.
