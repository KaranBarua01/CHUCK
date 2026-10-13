# Build 10F — NHTSA Recalls Offline Adapter (No Publisher Requests)

**Status:** Source-only adapter and synthetic fixture tests. Nothing deployed.
The first Automotive/USA open-data source adapter targets the NHTSA
vehicle-recall **risk** lens. It does not measure US vehicle sales,
manufacturing capacity, demand, market share or investment potential.

## Official interface and rights review

- NHTSA public dataset/API documentation:
  https://www.nhtsa.gov/nhtsa-datasets-and-apis
  Official example uses
  `GET https://api.nhtsa.gov/recalls/recallsByVehicle?make=acura&model=rdx&modelYear=2012`.
  The parameters are make, model, and *model year*; the answer is
  recall campaigns listed for that combination, not records for
  every individual vehicle currently driven.
- Published NHTSA API use policy:
  https://api.nhtsa.gov/
  It identifies automated traffic-rate controls and warns against
  using the service for **bulk VIN lookups**. Our adapter exposes
  no VIN search, iteration or automated request facility.
- NHTSA website privacy/public information policy:
  https://www.nhtsa.gov/about-nhtsa/privacy-policy
  says website information is publicly distributable/copiable,
  with accuracy disclaimers. This general notice does not grant
  a blanket exemption from specific endpoint terms or traffic controls.
- The *separate* NHTSA vPIC API FAQ:
  https://vpic.nhtsa.dot.gov/api/Home/Index/FAQ
  says the Vehicle API has no license or registration requirement,
  but **do not substitute vPIC terms for the distinct recalls API**.

The official page provides examples that do not show an API key.
This is a strong no-signup candidate, not independently verified
permission for CHUCK to automate broad collection or commercial AI
reuse. We will rely on published conditions and skip any endpoint
requiring individual permission. No agency contact is needed.

## Implementation

`shared/nhtsaRecallOffline.js` validates one candidate exact
GET URL without sending a request, using strict vehicle input and a
publisher-approved request cap of **ZERO**. It also parses a local,
operator-supplied JSON file, limited to 64 KiB and 64 recall
records, with strict response/field and campaign/date checks.
It preserves reported narrative fields without inventing
confidence, and records a local SHA-256 for repeatability.

`scripts/preview-nhtsa-recalls.mjs` prints a disabled API request
plan and optionally processes a *local* `*.nhtsa-recalls.json` file.
An optional ignored `*.nhtsa-recalls-normalized.json` output is
written only on explicit request with exclusive no-overwrite mode.
No source is permitted to transition to verified market evidence.

`examples/synthetic.nhtsa-recalls.json` contains two completely
**FICTIONAL records** for the invented manufacturer "Example Motors".
All examples and CI tests must remain explicitly labelled synthetic.
No live API bytes have been tested. The first actual response might
have unexpected fields and require a reviewed parser update.

## Windows operator smoke tests — safe/offline

After pulling the isolated development branch, from
`phase2-market-intelligence`:

```powershell
node --test tests/nhtsa-recalls-offline.test.mjs
npm.cmd run research:preview-nhtsa -- --make "Example Motors" --model "Prototype" --year 2025 --json-file examples/synthetic.nhtsa-recalls.json
```

The output must report `NOT executed`, two synthetic campaigns,
`NOT VERIFIED EVIDENCE`, no approved collection and zero network,
Cloudflare/D1 writes, Worker deployments or model calls.

Real publisher API calls, production schema changes, recurring
refresh, machine consent and budget release are **OUT OF SCOPE**.
Any live test requires separate explicit operator approval, exact
endpoint/rights/quotas review, a bounded response gate and test
isolation. The $5/month Cloudflare target is not an enforced cap.

## Next safe milestone

Validate the synthetic fixture command locally and examine the
published NHTSA terms for this *specific* recalls endpoint.
Then decide on an isolated, single-request **live test under
a separately explicit user authorization** or choose a different
fully documented no-contact open-data source.

This build does not increase Part 2 from 65% or Phase 2 from
approximately 55%; Part 3 remains 0%.
