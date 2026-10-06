# Bridge Directory-First Routing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make email_directory_grid the authoritative Bridge router so Bridge reads only the CM/NA rows named by directory locations and directly inserts contacts with no directory entry.

**Architecture:** PREPARE hashes normalized emails, batch-reads directory pages, then resolves only referenced IDs using the existing directory-first helpers. MASTER keeps current merge/insert behavior, DIRECTORY promotes every processed contact to CM, and FINALIZE removes reconciled NA rows and Bridge source rows only after prior phases succeed.

**Tech Stack:** Node.js ESM, Cloudflare Workers, Cloudflare D1, SQLite test harness, Wrangler.

**Spec:** `docs/superpowers/specs/2026-10-06-bridge-directory-first-design.md`

## Global Constraints
- Preserve one normalized email = one physical COE_MASTER row.
- Preserve appearances, email_delivery, call_outcome, and QBO reconciliation.
- Fail closed on stale directory references; never silently fall back to full-table email scans.
- Do not remove COE_MASTER indexes in this change.
- Keep PREPARE -> MASTER -> DIRECTORY -> FINALIZE retry safety.

## Review Focus
- Missing directory entry must create one Master row without a legacy normalized-email table scan.
- END/CND/QND combinations must merge all available status into the same Master row.
- Stale CM/END/CND/QND IDs must stop the chunk before destructive cleanup.
- Retry after a partial Master write must not create a duplicate contact.
- Existing CM contacts with no changes must remain skipped.

---

### Task 1: Pin directory-first PREPARE behavior

**Files:**
- Modify: `chuck-data-engine/tests/release-3.9.99.5-bridge-master.mjs`

**Interfaces:**
- Consumes: `lookupDirectoryLeads(env, emails)`, `loadMasterFromDirectory(env, directory)`, `loadNaMapFromDirectory(env, directory)`
- Produces: regression assertions that PREPARE does not issue normalized-email scans against Master/NA tables.

- [ ] **Step 1: Write failing assertions** for CM, END+CND, QND, and no-directory contacts, and reject SQL containing `LOWER(TRIM(...))` table lookups during the new routing path.
- [ ] **Step 2: Run** `node tests/release-3.9.99.5-bridge-master.mjs` and verify the new assertions fail on the legacy lookup path.
- [ ] **Step 3: Commit the failing test.**

### Task 2: Wire directory-first routing into Bridge PREPARE and batch processing

**Files:**
- Modify: `chuck-data-engine/src/features/coe/bridge-to-master/engine.js`

**Interfaces:**
- Consumes: `lookupDirectoryLeads(env, emails)`
- Produces: a prepared state whose `master` and `na` values come only from directory-referenced IDs; missing directory entries produce empty state and therefore a direct Master insert.

- [ ] **Step 1: Replace routine `loadMasterByEmails()` / `loadNaMapByEmails()` calls** in PREPARE and the direct batch path with one directory lookup followed by `loadMasterFromDirectory()` / `loadNaMapFromDirectory()`.
- [ ] **Step 2: Keep existing stale-ID validation** in the directory loaders and preserve current Master insert/update logic.
- [ ] **Step 3: Run** `node tests/release-3.9.99.5-bridge-master.mjs` and verify it passes.
- [ ] **Step 4: Commit.**

### Task 3: Make preview use the same routing source

**Files:**
- Modify: `chuck-data-engine/src/features/coe/bridge-to-master/engine.js`
- Test: `chuck-data-engine/tests/release-3.9.99.5-bridge-master.mjs`

**Interfaces:**
- Consumes: the same directory lookup/resolution path as PREPARE.
- Produces: preview counts derived from directory-routed Master/NA state, avoiding duplicate four-table scans before Apply.

- [ ] **Step 1: Add failing preview assertions** that legacy normalized-email Master/NA lookups are absent.
- [ ] **Step 2: Change preview to resolve directory once and load only referenced IDs.**
- [ ] **Step 3: Run the focused Bridge test and verify PASS.**
- [ ] **Step 4: Commit.**

### Task 4: Verify stale-directory, retry, and no-directory safety

**Files:**
- Modify: `chuck-data-engine/tests/release-3.9.99.5-bridge-master.mjs`

**Interfaces:**
- Consumes: directory-first engine behavior from Tasks 2-3.
- Produces: regression coverage for destructive-cleanup ordering and duplicate prevention.

- [ ] **Step 1: Add tests** for stale CM, stale END/CND/QND, combined NA locations, direct insert on missing directory entry, and retry after partial insertion.
- [ ] **Step 2: Run focused Bridge tests and verify all pass.**
- [ ] **Step 3: Commit.**

### Task 5: Run complete verification and prepare rollout

**Files:**
- Modify only if verification exposes a defect.

- [ ] **Step 1: Run** `npm run check:two-worker` in `chuck-data-engine`.
- [ ] **Step 2: Run** `npm run dry-run`.
- [ ] **Step 3: Review the diff to confirm no index removal and no unrelated changes.**
- [ ] **Step 4: Create a PR from `feature/bridge-directory-first` to `experiment/bridge-indexed-staging`.**
- [ ] **Step 5: Do not deploy production until the production directory-integrity check is run and passes.**
