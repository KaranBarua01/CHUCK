# Chuck Phase 2 — Market Intelligence

This directory is the dedicated workspace for **Chuck Phase 2 Market Intelligence** on branch `phase2/market-intelligence`.

## Worker layout (planned)

- `chph2-mi-api/` — Research requests, authentication, job management, and future LYNX APIs.
- `chph2-mi-collector/` — Approved-source discovery, crawling, extraction, normalization, and evidence collection.
- `chph2-mi-analyst/` — Controlled Workers AI/LLM analysis, market theses, citations, and human review.

Each directory will contain its own Cloudflare Worker source, Wrangler configuration, package metadata, and tests. Phase 2 will use its own D1 database and queues; it must not write to Phase 1 databases.

## Phase 1 freeze / scope guard

Do **not** modify the frozen Phase 1 directories:

- `chuck-automation/`
- `chuck-data-engine/`

Do not alter production workflows, shared root configuration, or Phase 1 bindings for this work. Phase 2 development should add files exclusively under `phase2-market-intelligence/` unless a change elsewhere is specifically authorized and reviewed.

Creating this branch and directory does **not** deploy or connect the three Cloudflare Workers. LYNX integration will be through a future authenticated API.
