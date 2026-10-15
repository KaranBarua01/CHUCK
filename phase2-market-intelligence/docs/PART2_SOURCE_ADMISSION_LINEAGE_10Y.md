# BUILD_10Y — Offline source admission

Source-only CHUCK Phase 2 Part 2 checkpoint. The existing LYNX frontend and all production Workers remain unchanged.

## Input contract

Pass original BUILD_10K evidence input, one pending registry candidate for each original card, a 10W original annual QCEW file pair, and three BUILD_10J Census review drafts. All research snapshots must use the same UTC instant. The candidate source ID, publisher, hostname, exact HTTPS URL and method must match the original evidence card.

## Validation

The admission engine reruns the existing source registry and source-review draft validators, Census 10J provenance/release/access checks, and BUILD_10K/10L/10W/10X diagnostics. It carries forward manually reported source families and human research tasks. It rejects mismatches, duplicate identities, forged permissions, incompatible NAICS definitions and unsafe files.

Registry records stay pending. Even a manually reported Census HTTP 200 receipt and matching operator-entered checksum cannot authenticate the publisher's original bytes or grant rights. The historical Census CBP archive and QCEW operator files are kept separate, without a statistical cross-survey join.

## Local use

The local CLI is scripts/assess-source-admission.mjs. Supply a bounded *.operator-source-admission.json packet and two locally supplied *.qcew-annual.csv files with explicit annual years, NAICS vintage and codes. It prints a blocked report to stdout and writes no files.

## Stop conditions

No source gets approved or enabled. Source collection, D1 writes, model inference, cloud deployment and LYNX integration remain disabled. The existing approximately $5 monthly Cloudflare cost is a target, not a hard cap. Engineering completion estimates remain Part 1 100% (bounded), Part 2 approximately 65%, Part 3 0%, overall approximately 55%.

Full acceptance evidence is recorded in the canonical handoff and development tracker.
