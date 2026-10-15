# BUILD_10R — Human Research Activity Entry in LYNX (Offline)

**Engineering date:** 2026-10-15  
**Branch:** \`phase2/market-intelligence-collection\`  
**Type:** Source-only, isolated local browser extension. **No live website, Cloudflare/D1 deployment, publisher fetch, paid model, API key, or production permission change.**  
**Acceptance:** Exact feature SHA and complete no-deploy GitHub Actions CI must pass before marking accepted.

## Goal and prior work

BUILD_10Q let an operator define a local research case, manually type unverified evidence cards, recompute 10K evidence quality → 10L research gaps → 10M activity → 10N integrated workspace, and explicitly download an original 10K JSON input without a terminal.

BUILD_10R makes the **Human activity** page editable for human-reported research actions. A human can now pick a pending question, log a bounded manual activity outcome, optionally type unverified citation pointers, remove an activity, and explicitly download a valid original 10M JSON input. The research overview, action priority counts, detailed tasks and reviews recompute immediately in browser memory.

**This is an activity ledger, NOT source authentication, independent fact-checking, evidence-rights clearance, or a market-growth recommendation.**

## Workflow — no PowerShell or hosted website

1. Use GitHub's **Download raw file** option for \`phase2-market-intelligence/lynx-pilot/index.html\`, and open the saved file locally in a modern browser.
2. In **Build research**, start a **FICTIONAL** research case and add an illustrative source note, or use **Open offline evidence or research JSON** to import a previously created original 10K/10M local input.
3. Open **Human activity** and select **Use current offline research evidence**. It lists the source-linked 10L research tasks and existing 10M activities. A precomputed 10N report **alone** cannot be edited because it does not contain the original raw evidence.
4. Select a P0/P1/P2 task and one activity outcome:
   - **Deferred** — no inspected citation pointers.
   - **Evidence not located** — no inspected citation pointers.
   - **Document checked by operator** — at least **one** complete, unverified original/source citation pointer.
   - **Conflicting documents noted** — at least **two** distinct complete citation pointers. Opposing *operator reports* do not prove a verified contradiction.
5. Supply a human-reported check day, 30–500-character notes, limitations, and a next manual action. If reporting document checks, type 1–3 **complete** citation pointers: canonical public HTTPS URL, title, section/table locator, publisher label, and optional publication day. The page **never fetches or navigates to** cited URLs.
6. Choose **Save or update unverified activity**. The report and all task counts update in place. Choose **Remove selected activity** to restore the question to awaiting review. No “verified,” “source approved,” “task factually closed,” or “publishable” status becomes available.
7. Choose **Download local 10M JSON** to explicitly save the original bounded \`*.operator-human-review.json\` (256 KiB maximum) on your own machine. This file can be re-imported through the existing 10P file picker. Unless deliberately downloaded, closing/reloading the browser loses unsaved notes.

The date-only form normalizes a human-reported check date to \`YYYY-MM-DDT00:00:00Z\` for the accepted 10M schema. Midnight UTC is a **placeholder**, not an independently observed check time.

## Code and source-of-truth integrity

- \`shared/lynxGuidedHumanReview.js\`: new pure source-only adapter. Opens only original 10K or 10M input, rejects result-only 10N reports, validates via the existing \`createOfflineHumanResearchDraft\`, \`prepareOfflineHumanResearchReport\`, and \`buildOfflineResearchWorkspace\` paths; adds/replaces/removes task-linked activity and reports consistent accounting. No new authority flags are introduced.
- \`scripts/build-lynx-browser-core.mjs\`: adds a **ninth**, allowlisted pure source module to the deterministic standalone local HTML bundle. Unapproved imports and divergent source code fail CI; the accepted 10K–10N modules remain unchanged.
- \`lynx-pilot/index.html\`: guided review form, up to three complete, inert citation pointers, import/edit/review/export controls. The new browser script uses created DOM elements and \`textContent\` only, never dynamic \`innerHTML\`; no HTTP client, automated source URL opening, local/session storage, server, API key, or service worker.
- \`tests/lynx-guided-human-review.test.mjs\`: pure Node adapter contract and browser runtime tests, including imported 10K/10M, empty reviews, replacements, removed activity, invalid/future/stale dates, unknown tasks, forged approvals, disallowed URLs, citation cardinality, offline DOM integration, stale-evidence protection, and explicitly initiated bounded local download.
- \`tests/lynx-offline-pilot.test.mjs\`: updated only to expect the current build label and four reviewed inline script blocks. Prior accepted 10O–10Q negative tests remain.
- \`package.json\`: single-purpose local test command; existing full CI continues to run all source safety, frozen-branch, isolated local D1 and Worker dry-run checks.

## Critical data-binding safeguard

The browser links a manual review draft to the **exact original evidence and activity input** currently in view. If the operator changes source notes, restores the fictional demo, or imports a different source/review case after beginning a review, the old draft **cannot silently attach its reports to the new case**. Recording, removal and export first revalidate and compare the original case. The user must explicitly bind the new case with **Use current offline research evidence**, replacing the prior in-memory review view. Export an important old draft before rebinding.

If the operator begins with an original 10M file, any already logged manual activities are preserved exactly, with their reported timestamps and inert citations. The UI never promotes or completes the underlying tasks by treating manual activity as proof.

## Preservation of existing gates

- Original Census 2023 CBP publisher ZIP bytes, official distribution edition, host robots/automated-access rules and permission-to-reuse remain **OPEN** under BUILD_10J. An operator-local format parse is not independent publisher authentication.
- A 2023 historical record or human-reported citation is not proof of current 2026 market growth, CapEx or company demand.
- Missing/suppressed numeric evidence stays \`null\`; incompatible scope, geography, methods and NAICS code vintages cannot be joined automatically.
- \`sourceAccessApproved=false\`, \`sourceCollectionEnabled=false\`, \`marketDirectionEstablished=false\`, \`decisionReady=false\`, \`publicationEligible=false\`, \`productionReady=false\`. External publisher requests, searches, model calls and production D1/Worker writes remain **zero**.
- The roughly USD $5 Cloudflare budget is only a target, **not an enforced hard billing cap**. No new paid resource is created.
- The separate existing CHUCK operations dashboard, Phase 1 and frozen Phase 2 Part 1 remain untouched.

## Acceptance and follow-on

BUILD_10R is engineering-accepted only after the exact dev-branch feature commit passes all CI. That proves deterministic behavior on fictional fixtures and synthetic DOM interactions; it **does not** prove a human has inspected the rendered page on their laptop or approved it as a finished UX.

The next safe action is a short local **fictional end-to-end operator walkthrough**: create a case → add observation → inspect P0 research gap → record a deferred activity → observe unchanged truth gates → explicitly download and re-import the 10M JSON. Record any genuine navigation or wording issues before additional features. Do not deploy a live LYNX gateway or activate real collection without separately scoped approvals.

Engineering estimates remain Phase 2 Part 1 100% frozen, Part 2 ~65%, Part 3 0%, Phase 2 overall ~55% until operator usefulness and real-source readiness justify a numerical revision.

## Source-only feature acceptance — 2026-10-15

- **Accepted BUILD_10R feature SHA:** `22c470ead272eff15cc72833fb60524f20fd299a`.
- **Successful full GitHub Actions:** [38737210534](https://github.com/KaranBarua01/CHUCK/actions/runs/38737210534) — **SUCCESS**: 528/528 source tests, frozen-branch safeguards, isolated local D1 validations and all three Worker dry-runs.
- Initial source-only commit `ed2dde3bbde30018748f7b0f43834022ba076607` passed 527/528 tests. The sole failure was a browser VM vs Node JavaScript prototype comparison in a new stale-evidence test; the next commit normalized the test's JSON comparison. No application code, publisher access or source-validation rules were changed.
- The integrated browser UI can add/remove strictly task-linked 10M human activity, distinguish deferral from inspected-document reports, require claimed citation pointers when necessary, reject an attempt to attach prior reviews to changed original evidence, and download bounded original 10M JSON only upon a user gesture. All source/market/production approval flags remain blocked.
- No operator has yet validated the actual rendering or flow in Chrome/Edge; CI tests a deterministic synthetic browser DOM, not a live usability session. The BUILD_10J official publisher release-byte origin, automated host rights, and historical NAICS comparability remain unverified.
- **Next safe checkpoint: BUILD_10S** — user-guided local LYNX fictional-data walkthrough and focused usability corrections based on observed feedback; no real source collection, paid API/LLM, live website or production mutations.

Estimated engineering progress remains Phase 2 Part 1 100% frozen, Part 2 ~65%, Part 3 0%, whole Phase 2 ~55%.
