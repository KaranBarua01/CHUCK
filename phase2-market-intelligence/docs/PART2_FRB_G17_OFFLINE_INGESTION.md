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
