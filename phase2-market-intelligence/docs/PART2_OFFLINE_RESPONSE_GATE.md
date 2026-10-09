# Build 06B.1 — Bounded Response Gate (Offline)

**Purpose:** Improve how Chuck would stop when an RSS response is unsafe.

**How it should work:** Once a real feed is independently permitted and outbound security is built, Chuck must reject redirects, HTTP errors, compressed/unexpected responses, oversized bodies and stalled streams.

**How it works now:** `shared/offlineResponseGate.js` reads an already-supplied streaming test response. It limits content to 64 KiB, 64 chunks and at most four seconds, checks response URL and content type, and cancels the reader on failure. This is source-only code, **not connected to a network fetcher**.

**Main problem:** This does not resolve DNS, ensure safe outbound connections, verify robots.txt or permit access to the Federal Reserve feed. A true network timeout needs an underlying request AbortController as well. The Federal Reserve candidate stays pending and disabled.

**Next:** Independently review publisher robots and rights; verify a production-safe outbound connection design, production XML parser and D1 concurrency. Require explicit activation approval before any real request.

**Starting Part 2 estimate:** 50%. Proposed source-level estimate after validated tests: **~53%**. Real collection is still at zero.
