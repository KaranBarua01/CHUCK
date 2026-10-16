# BUILD_12A — Mock-only API capture safety checkpoint

**Scope:** Ohio state FIPS 39, 2017 NAICS 332710 (Machine Shops), Census 2023 CBP Data API.
**Status:** SOURCE-ONLY MOCK ACCEPTED at `d6cd73639a25738fcee7d72dd850888109913baf`; [full GitHub CI 38908000489](https://github.com/KaranBarua01/CHUCK/actions/runs/38908000489) PASS **644/644 tests**, frozen Part 1 safety, local D1 and all Worker dry-runs. **BUILD_12A live request remains UNAUTHORIZED and OPEN.**
**Base specification:** [BUILD_12A Ohio/332710 pilot plan](PART2_BUILD_12A_OHIO_MACHINE_SHOPS_PILOT_PLAN.md).

## What this code does

- `shared/cbp23ApiMockCapture.js`: constructs a frozen **nonexecutable** exact GET request preview without key, headers or runtime networking, and validates a purely injected fictional JSON frame stream.
- `tests/cbp23-api-mock-capture.test.mjs`: checks fixed query identity, one fake attempt, zero redirects/retries, 15-second simulated deadline, 128 KiB body and bounded frames, strict metadata, malicious key/URL/credential/approval injection, scope changes, altered values, suppression and no live source integration.
- `scripts/preview-cbp23-api-mock.mjs`: emits a clearly labeled fictional replay using invented numbers and existing BUILD_11F local JSON validation; **no CLI parameters, URL, secrets or input files**.
- `npm run research:cbp-api-mock` demonstrates the offline replay. `npm run research:cbp-api-mock:test` runs the focused tests. Full `npm run check` and GitHub Actions validate compatibility.

The adapter requires exactly a UTC timestamp and response `{status,contentType,contentLength,redirectCount,attemptCount,completedAtMs,frames}`; frames must be Buffer objects tagged with monotonically ordered simulated times. It totals frame sizes before concatenating and reuses `inspectOperatorCbpApiJson` from BUILD_11F for header, geography, industry, year, LFO/size and suppression checks. There is exactly one fictional Ohio/332710 data row. The report contains no original raw bytes or secret-bearing URL; all publisher authentication, TLS, actual timer enforcement, source admission, D1, AI, LYNX and cost flags remain false or zero.

## Security interpretation

- **The mock is not a production transport.** An attacker could invent plausible headers, timestamps, content-type and numerical values. Its hashes are local fixture digests, not authenticated Census release receipts.
- **No secret-redaction regex is trusted.** Instead, the code accepts no API key, credential, request headers or caller-provided URL at all. The output is constructed from allowlisted static request fields and bounded computed fixture metadata. Unknown or forged fields fail closed without quoting attacker input in errors.
- Testing a `completedAtMs <= 15000` fixture value is **not real wall-clock timeout enforcement**. Live DNS/TLS/streaming/timeouts need a separately reviewed, explicitly approved runner.
- The Census static ZIP remains blocked. The 2023 data is a historical cross-section; no 2026 market direction, cross-dataset trend, business re-identification or Part 3 conclusion is inferred.
- The existing $5/month Cloudflare target is not an enforceable account-wide spending cap.

## Release gates

This source-only mock checkpoint can be accepted **only after passing GitHub CI** and updating the canonical/machine handoff with its code SHA. It does NOT close BUILD_12A. The next milestone inside BUILD_12A remains independent policy/credential review and exactly one **separately authorized** official Census API GET, with current terms, private key setup, accurate audited request count, actual 15s deadline and 128-KiB response limit.

No real key registration, secret storage, publisher request, Cloudflare Worker deploy, production D1 writes, paid model call, LYNX integration, new resource or extra spend is authorized or performed by this code.

