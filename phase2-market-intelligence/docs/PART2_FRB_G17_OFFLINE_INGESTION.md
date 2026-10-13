# Build 10B - Offline Import of a Real Federal Reserve G.17 CSV

Status: LOCAL DATA STRUCTURE PARSED, NOT VERIFIED MARKET EVIDENCE.
This build does not enable publisher crawling, source approvals, model calls,
Cloudflare writes, or the production Collector/Analyst.

## File supplied for the first real-data test

The operator uploaded FRB_G17.csv on 2026-10-13. It was inspected locally,
without a publisher request, and the newly implemented Node parser accepted
its complete contents:

- Bytes: 35,071; SHA-256:
  2c4e10c9b870234b95b9d3a3880fd6a6bfcb72ee851930c114687cecfa976101
- Six distinct G.17/MVA seasonally adjusted assembly series.
- Monthly columns from 1967-01 through 2026-08, 716 columns.
- 3,912 populated observations, 384 historical leading blanks.
- CSV unit Number, multiplier 1000000, all numeric cells with four decimals.
- Final month 2026-08; last total motor vehicle assemblies 10.4255.
- Values are preserved as EXACT decimal text, without floats, inferred units,
  rounded calculations, revisions or implied market conclusions.

The file itself contains no authenticated download URL, release date,
copyright grant, rights permission, publisher cryptographic signature or
machine-data access authorization.

Independent contextual cross-check from an official human-readable page:
https://www.federalreserve.gov/releases/g17/current/table3.htm
The page lists G.17 Table 3, September 18, 2026 release and defines values
as *millions of units, seasonally adjusted annual rate*. Rounded August
2026 values agree with the operator's CSV. This comparison is external to
the parser and does NOT cryptographically authenticate local file bytes.

## Operator workflow

1. Copy the manually downloaded file into the local
   phase2-market-intelligence/ directory as FRB_G17.csv.
   (This local file is Git-ignored and is NOT part of the source commit.)

2. Pull the development branch, then run:

    npm run research:ingest-frb -- \
      --file FRB_G17.csv \
      --save-normalized-file automotive-g17-aug2026.g17-normalized.json

The command reads only a local regular file at most 64 KiB. It writes
a local JSON packet ONLY if requested, using an exclusive no-overwrite
flag. Do not repeat with the same output filename or delete previous
packets merely to hide revisions. For a read-only preview, omit
--save-normalized-file.

The optional --as-of YYYY-MM-DDTHH:mm:ssZ sets the local capture clock.
This is an OPERATOR timestamp, not a verified publisher publication date.
Default --as-of is the local command execution time (UTC).

The JSON packet records the SHA-256 file hash, source ID declared by the
operator, all 3,912 monthly readings, original identifiers, full decimal
precision, missing-prefix counts and explicit verification blockers.

## Fail-closed validation

- UTF-8 decoding with strict 64 KiB cap; local file only, no symlinks.
- Exactly six known, uniquely identified series with known descriptions,
  unique identifiers, original Number/1000000/NA metadata.
- Monthly YYYY-MM columns must be continuous, unique and not later
  than the local capture month. Minimum 12, maximum 1,000 months.
- Decimal readings must be nonnegative, four-place strings, or
  leading blanks where the publisher's historical series did not exist.
- Trailing/internal blanks, fake columns, unexpected rates/series,
  malformed quoting, injected spreadsheet expressions and extra records
  all fail closed.
- The original CSV is never modified, and any JSON export contains
  zero eligible automated evidence, zero verified claims and no permissions.

CI uses SYNTHETIC fixtures to check boundaries; the operator-supplied
35,071-byte CSV was separately parsed inside the development sandbox.
The full CSV is intentionally not uploaded to the Git repository.

## Real source release blockers

Parsing a real CSV is progress, but NOT production ingestion. Before
an automated Federal Reserve data fetch or remote D1 write can be
considered, the operator must complete the existing source-policy gates:
specific exact HTTPS download URL, publisher access terms/licensing,
current robots policy, request/response caps, data revisions, final
document timestamp, official series descriptions and account cost
guards. Source registration remains pending and maxPagesPerDay=0.

The next task can design a *separately authorized* exact endpoint and
published-date verification workflow. No new active connection is
implemented here. Part 2 collection remains estimated at 65% until
approved real-data collection succeeds safely.

## Build 10D — Historical G.17 TXT extension (2026-10-13)

The operator separately uploaded the original `auto_sa.txt` from the
publisher-hosted historical Table 3 download page. The local file
was parsed **offline** (without fetching any official endpoint):

- 47,538 bytes (ASCII/CRLF), 333 lines.
- SHA-256: `6abf084a95d32d38407262ebc4d19548540fc00badd376010a89821f395a48c9`.
- Exactly six sections: TOTASS, AUTOAS, TRUCKS, LTTRCK, HMTRCK, AUTLTT.
- 716 monthly periods from 1967-01 through 2026-08.
- 3,912 exact-decimal observations (716, 716, 716, 596, 572, 596).
- 2026-08 total motor vehicle assemblies: 10.4255.
- TXT does **not** embed units or publication date. The accompanying
  publisher HTML describes *millions of units, seasonally adjusted annual
  rate* and displays the September 18, 2026 G.17 release date.

The new `shared/offlineFrbG17Text.js` parser rejects unexpected
section order/identity, malformed decimals, year gaps, partial interior
years, inconsistent final months, future months, disallowed characters
and inputs larger than 64 KiB. Output retains decimal text and
original series/month keys. It deliberately uses a new TXT-specific
disabled mode rather than passing an unverified TXT record through
the Build 10C CSV review gate.

`scripts/ingest-frb-g17-text.mjs` offers a local-file-only CLI.
A saved normalized packet is optional, Git-ignored and exclusive
(no overwrite). Local CSV comparison, only when explicitly supplied,
compares every series/month's **exact decimal string** and blocks
saving on mismatch. A local exact match is NOT publisher authentication.

**Operator Windows commands** from
`C:\Users\Karanbarua01\CHUCK\phase2-market-intelligence`:

```powershell
node --test tests/frb-g17-offline-text.test.mjs
npm.cmd run research:ingest-frb-text -- --file auto_sa.txt
npm.cmd run research:ingest-frb-text -- --file auto_sa.txt --csv-file FRB_G17.csv
```

The third command requires that the original real CSV also be present.
**The real TXT and original real CSV have not been compared byte-by-byte
or record-by-record during this build** because the earlier CSV was
not provided again; only the respective historical summary counts
and latest total agree. Seven new synthetic Node tests and GitHub
Actions [38422643399](https://github.com/KaranBarua01/CHUCK/actions/runs/38422643399)
passed; that CI check includes the full source suite, local D1 proof
and dry-run checks, not real publisher or Cloudflare writes.

Source authenticity, publisher rights/robots, automated endpoint
authorization and independent corroboration remain unverified.
Nothing has been deployed or made public. Source collection budget=0;
Part 2 estimate still 65%, overall Phase 2 ~55%, Part 3 0%.


### Build 10D — Operator Windows data comparison ACCEPTED (2026-10-13)

After the source-code/CI acceptance, the operator executed the real
local-file command twice in PowerShell, from the existing CHUCK clone:

- `npm.cmd run research:ingest-frb-text -- --file auto_sa.txt`:
  six series, 716 months, 3,912 readings; exit without error.
- `npm.cmd run research:ingest-frb-text -- --file auto_sa.txt --csv-file FRB_G17.csv`:
  **EXACT DATA MATCH; 0 differing series/month entries** across all
  3,912 observations. No export or write was requested.
- The TXT and CSV hashes matched previously independently recorded
  *local-file* identities: TXT
  `6abf084a95d32d38407262ebc4d19548540fc00badd376010a89821f395a48c9`;
  CSV
  `2c4e10c9b870234b95b9d3a3880fd6a6bfcb72ee851930c114687cecfa976101`.
- Operator UTC capture times: 2026-10-13T15:38:40Z
  (TXT-only), 2026-10-13T15:38:43Z (TXT + CSV).

This operator-reported execution resolves the previously pending **real
local TXT-vs-CSV record comparison**. The seven new focused Windows
regression tests were not shown in this operator output; separate
GitHub CI had already passed. Matching files are not proof of
independently authenticated publisher bytes or a verified reuse grant.
The source verification worksheet remains pending, and automatic
publisher access / D1 / models / production are disabled.
