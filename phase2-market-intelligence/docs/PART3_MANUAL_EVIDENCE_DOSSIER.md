# Build 08B - Offline Manual Evidence Dossier and Analyst Readiness

**Status:** Local-only source development. No publisher downloads, search
requests, Bing/GDELT quota changes, Worker/D1 writes, LLM inference,
source authorization, verified factual evidence or deployments.

## Relationship to Build 08A

Build 08A creates an unverified source review queue from Bing/GDELT article
links. Build 08B takes that previously saved review queue and generates a
manual observation template. Source links, headline wording, search lens and
publisher labels are never assumed to be true evidence.

An operator may inspect original sources using their own browser and type
source-attributed observations. The readiness assessor reports which manual
checks were completed and which remain missing. Operator self-attestation
does NOT independently verify factual accuracy, publisher rights or source
independence, and never enables automated analysis.

## Run on the current empty Automotive queue

The operator already saved automotive.review-queue.json from Build 08A.
From phase2-market-intelligence on the development branch:

    npm run research:evidence -- \
      --review-file automotive.review-queue.json \
      --save-template-file automotive.manual-evidence.json

The template has zero observations because Bing discovery returned zero
accepted article links. It is NOT evidence.

Assess it with zero remote requests:

    npm run research:evidence -- \
      --review-file automotive.review-queue.json \
      --dossier-file automotive.manual-evidence.json \
      --save-report-file automotive.readiness.json

Expected status: NOT_READY_FOR_AUTOMATED_ANALYSIS, zero verified claims,
and no automated analysis authorization. The report records unmet checks,
not a market opportunity. Get usage via npm run research:evidence -- --help.

The local filenames ending *.manual-evidence.json and *.readiness.json are
Git-ignored. Exports use exclusive creation; no existing file is overwritten.

## Workflow once real indexed links are available

1. Perform a separately consented index request if provider quota permits.
2. Triage source-card links with Build 08A, retaining their source/review IDs.
3. Generate a separate local dossier for the new review queue.
4. Inspect permissible publisher documents manually: confirm identity,
   original URLs, publication dates, market and region match, ownership and
   access conditions, original claim attribution, methodology and primary data.
5. Enter concise, cited observations and seek independent corroboration and
   credible opposing evidence before judging market direction.
6. Run the dossier assessment offline. It checks source identity, fields,
   lookback windows, attested source diversity and counterclaim coverage.
   It does NOT independently authenticate the claims or authorize an LLM.

At most 30 queued links may be reviewed. A human summary is bounded to
450 plain-text characters. Two completed attestations on different domains
plus an operator-tagged counterclaim may assemble a human review packet,
but neither facts nor reporting independence are automatically verified.

## Safety boundaries

- Queue input must be unverified, offline and structurally valid.
- Source IDs, review IDs, canonical HTTPS URLs and capture times must match.
- Template and assessment are local JSON files without model calls.
- No provider searches, publisher crawls, new cloud resources or D1 changes.
- Paid AI and Worker analyst execution remain disabled.
- Real verified evidence, publisher rights and trustworthy AI synthesis are
  separate, uncompleted steps.

Build 08B prepares a process; it does not establish real market intelligence.
