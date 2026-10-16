# BUILD_12A — Operator approval and stream-intake preflight (NO LIVE API)

**Status:** SOURCE-ONLY ACCEPTED at `a91288633a0b1f506f0a2a7abedec4b407f91bd9`; [GitHub CI 38910871760](https://github.com/KaranBarua01/CHUCK/actions/runs/38910871760) **PASS 660/660 tests**, isolated local D1 and three Worker dry-runs. Still NOT a Census key registration, live API GET, deployed collector or authenticated publisher transport.
**Source candidate:** [Census 2023 County Business Patterns Data API](https://api.census.gov/data/2023/cbp.html).
**Scope:** Ohio FIPS `39`; 2017 NAICS `332710` Machine Shops; totals `LFO=001` and `EMPSZES=001`.
**Existing mock acceptance:** BUILD_12A source `d6cd73639a25738fcee7d72dd850888109913baf`, [CI 38908000489](https://github.com/KaranBarua01/CHUCK/actions/runs/38908000489) 644/644.

## Approved work and what remains unapproved

The operator's "go next" means continue **isolated offline engineering**. It does **not** expressly approve a Census key registration or live data request. All live collection, secret provisioning, Cloudflare deployment, production D1 writes, AI calls and LYNX integration remain forbidden until independently approved. The static Census ZIP archive route remains blocked.

New code:
- `shared/cbp23ApiStreamPreflight.js` consumes an **injected** web-standard in-memory ReadableStream with an untrusted response-like metadata object. It checks an exact (fake) full origin/2017 NAICS/state/LFO/size query, JSON MIME, no redirects/cookies/compression, optional declared length versus actual bytes, 128-KiB accumulated body ceiling, 64-chunk cap, cancellation and strict BUILD_11F CBP source-shape/suppression parsing.
- `scripts/preview-cbp23-api-approval.mjs` displays keyless proposed request properties; accepts **no** runtime args, key, URL, network action or file.
- `tests/cbp23-api-stream-preflight.test.mjs` tests mistaken trust, query/credential injection, redirects, invalid MIME, capped streaming, abort, duplicate rows and scope mismatch with fictional data.
- This does **not** exercise true Census TLS/DNS or a real 15-second network deadline. The injected response URL and headers can be forged; always mark the output UNAUTHENTICATED. `runLiveCbpCapture()` is an explicit hard stop until a separately approved reviewed transport implementation is built.

## Official documentation and limitations (reviewed 2026-10-16)

1. [Census CBP developer documentation](https://www.census.gov/data/developers/data-sets/cbp-zbp/cbp-api.html): all data queries now require a key; CBP supports state/industry, establishments, March-12 employment and annual payroll.
2. [2023 CBP variables](https://api.census.gov/data/2023/cbp/variables.html): `NAICS2017`, `LFO`, `EMPSZES`, `ESTAB`, `EMP`, `PAYANN` and field-level flag attributes. `PAYANN` is in USD thousands, not single dollars.
3. [2023 CBP example query shapes](https://api.census.gov/data/2023/cbp/examples.html): `for=state:...`, `NAICS2017=...`, `LFO=001`, `EMPSZES=001`, `key=...`.
4. [Census API key guidance](https://www.census.gov/data/developers/guidance/api-user-guide.API_Key.html): free operator registration requiring an activation email; **no key requested or provisioned by CHUCK**.
5. [Census API Terms of Service](https://www.census.gov/data/developers/about/terms-of-service.html): permitted retrieval/analysis subject to published access limitations, privacy and no reidentification of Census respondents, attribution/nonendorsement, no falsely attributing modified data to Census, and limits that may change.
6. [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/): USD $5 Workers Paid base charge includes specific usages but allows metered charges above included usage. It is **not** an enforceable spending ceiling; actual account consumption remains unverified. **Prefer operator-local Node execution** for one GET to avoid Cloudflare runtime requirements.

## Exact future request awaiting separate approval

The request below is a **preview only**, no key is included or sent:

```text
https://api.census.gov/data/2023/cbp?get=NAME,NAICS2017,NAICS2017_LABEL,ESTAB,EMP,PAYANN,LFO,EMPSZES,YEAR,ESTAB_F,EMP_F,PAYANN_F&for=state%3A39&NAICS2017=332710&LFO=001&EMPSZES=001
```

Proposed one-shot: max **one** real GET from locally controlled runtime with a private Census-issued key, **zero** redirects/retries, **15-second** total real deadline, **131072-byte** streaming body ceiling, exact TLS-validated host/path, no cookies or credential forwarding. Capture original bytes privately outside the repository with a read-only original-byte SHA256 and timestamp, a redacted receipt without query key, and strict header/row validation. Do not assume the exact variable selection works until the actual one permitted response is validated. If a request fails, no second attempt is authorized by this plan.

## Approval decision required (separate operator message)

The operator would need to authorize **both**:
- **Credential action:** Register/activate an official free Census API key under the operator's own identity, keep it outside Git/chat/LYNX logs, then prepare a temporary private local environment setting for later one-shot use.
- **Publisher GET:** Exactly one request to the above scope, after the executable local transport is reviewed and tested; no fallback to ZIP, BLS, other geography or a retry. No Cloudflare deployment, production D1 writes, paid model or new resource.
  
A future direct API response is still a historical 2023 snapshot; it cannot establish 2026 market growth. A single operator-provided file or a synthetic stream is not publisher-authenticated data. A response digest verifies internal integrity, **not a government-signed checksum**.

## Release checkpoint

Accept this preflight source only when GitHub no-deployment CI passes the entire Node source test suite, frozen Part 1 integrity, isolated local D1 and the three Worker dry-run builds. Update handoff and progress *without increasing engineering completion* until authentic source response is obtained. The next meaningful gate is explicit user authorization, after which the one-shot real Node runner can be built and revalidated without activating Cloudflare.
