# SAGI-003: provider fields on sagi_call_logs, fields backfill, lost-call fix

Prepared 18 Dec 2026 on branch `cursor/chuck-sagi-call-fields-20261218`. Nothing in this change runs until the owner approves each step below.

## What changes

1. **Ten nullable columns on `sagi_call_logs`** (`migrations/sagi-003-call-provider-fields.sql`). No new tables, views or indexes.
   - `provider_user_id`, `provider_workspace_id`
   - `superagi_number`, `superagi_number_name`, `cost_incurred`
   - `contact_number`, `contact_email`, `contact_name`
   - `call_notes`, `call_recording_url`

   The key stays `(workspace_label, sagi_call_id)`. `workspace_label` is always the configured label from `src/features/sagi/workspaces.json`; `provider_workspace_id` is informational only.
2. **Ingest stores those fields** when `SAGI_CALL_FIELDS_ENABLED=true`.
   - `user_email` is never stored.
   - An agent ID of `0` (no agent) is stored as NULL.
   - Values are trimmed and length-capped, and recording links must be `https`.
   - The hourly upsert refreshes a field when SuperAGI sends a value and never replaces a stored value with an empty one.
3. **Fields backfill** (`src/features/sagi/fieldBackfill.js`) runs on the existing every-two-minutes trigger when `SAGI_FIELDS_BACKFILL_ENABLED=true`. Modes (`SAGI_FIELDS_BACKFILL_MODE`):
   - `probe`: 3 tiny read-only requests per workspace. Reports whether newest-first sort, oldest-first sort and an undocumented date window are honoured, plus the provider total. Writes nothing.
   - `dry-run` (default): reads pages and reports how many calls would be inserted or filled. Writes nothing.
   - `write`: inserts missing calls, and on stored calls fills provider fields that are still NULL. It never changes `workspace_label`, `sagi_call_id` or any stored value.

   Progress is kept in `sagi_backfill_state` rows named `fields-v1:<desc|asc>:<label>`; the legacy backfill ignores these rows. Each pass stops before offset 10,000, which the provider rejects.

   The optional oldest-first pass (`SAGI_FIELDS_BACKFILL_ASC=true`) reaches the oldest 10,000 calls of large workspaces, but only after `probe` shows ascending sort works.

   A page from a different provider workspace than the one first recorded for a label stops that workspace (guards against a key mapped to the wrong label).

   Default pace: 2 workspaces per tick, 1 page of 500 calls each, 1.5 s between requests, stopping on HTTP 429.
4. **Lost-call fix in the hourly sync.**
   - Before, each run read only the newest 100 calls per workspace. In busy hours more than 100 calls arrived between runs, and the oldest of them were never read: 165 workspace-hours in the last 30 days stopped at exactly 100.
   - Now each run keeps reading older pages until it reaches calls already stored, up to 300.
   - The history walk no longer requests page 201 and above, which the provider rejects; that removes the "error" status shown on 30 workspaces.
   - Two late runs are added (`30 20,21 * * *`, 2:30 and 3:30 PM CT in winter), because calling continues after the last 1:30 PM CT run.
5. **Missing secret is fail-safe.** A configured workspace without a usable `SAGI_<NAME>_API_KEY` is skipped alone and logged by label. Before, one missing secret stopped every workspace.

## Tuning the fields backfill (plain variables; invalid values fall back to the defaults)

| Variable | Default | Allowed | Effect |
| --- | --- | --- | --- |
| `SAGI_FIELDS_BACKFILL_WORKSPACES_PER_TICK` | 2 | 1–6 | Workspaces handled per two-minute tick |
| `SAGI_FIELDS_BACKFILL_PAGES_PER_WORKSPACE` | 1 | 1–5 | Pages of 500 per workspace per tick |
| `SAGI_FIELDS_BACKFILL_DELAY_MS` | 1500 | 250–10000 | Pause between provider requests |
| `SAGI_FIELDS_BACKFILL_TICK_BUDGET_MS` | 90000 | 10000–100000 | Stop starting new pages after this; the next tick resumes |
| `SAGI_FIELDS_BACKFILL_MAX_OFFSET` | 10000 | 1000–200000 | Row offset each pass stops before. Raise only if the page probe shows deeper offsets work |
| `SAGI_FIELDS_BACKFILL_SINCE` | none | `YYYY-MM-DD` | Phase cutoff. A newest-first pass that reaches a page older than this is marked complete with `SAGI_FIELDS_SINCE_REACHED`, keeping its page. Lowering or removing the cutoff resumes from that page |
| `SAGI_FIELDS_PROBE_WORKSPACE` | first usable | a configured label | Target for `SAGI_FIELDS_BACKFILL_MODE=page-probe` |

`page-probe` mode makes 5 read-only requests (999 per page, 500 per page, offset 10,000, a 999 page crossing 10,000, and offset 20,000). It reports row counts, timings and status codes, and writes nothing.

The four SAGI flags are also declared in `wrangler.jsonc` with off defaults, so a version built from source turns them off when promoted. After promoting a new version, re-apply the live flag values.

## Order of steps (each needs the owner's yes; one yes may cover several)

1. Review and approve this PR.
2. **Record a D1 Time Travel bookmark** (restore point), from `chuck-data-engine/`:
   `npx wrangler d1 time-travel info injcoedb`
3. **Check, then apply the migration:**
   - `npx wrangler d1 execute injcoedb --remote --command "SELECT name FROM pragma_table_info('sagi_call_logs')"` (expect 15 columns)
   - `npx wrangler d1 execute injcoedb --remote --file migrations/sagi-003-call-provider-fields.sql`
   - Re-run the first command (expect 25 columns).
4. **Merge the PR.** Workers Builds uploads a version of `chuck-data-engine`; it does not promote it.
5. **Promote that version:**
   `npx wrangler versions deploy <version-id>@100% --name chuck-data-engine --message "SAGI-003 exact main <sha>; rollback <previous-version-id>"`

   All four new flags are `false` or `dry-run`, so behaviour changes only in the hourly sync (overlap paging, no page-201 errors).
6. **Add the late trigger:** `npx wrangler triggers deploy` (from `chuck-data-engine/`). This applies the five crons in `wrangler.jsonc`. Before running, check that the list there matches the live triggers plus `30 20,21 * * *`.
7. **Turn on field capture for new calls:** set `SAGI_CALL_FIELDS_ENABLED=true` (dashboard, Settings, Variables, Deploy).
8. **Probe:** set `SAGI_FIELDS_BACKFILL_ENABLED=true`, `SAGI_FIELDS_BACKFILL_MODE=probe`. Wait about 20 minutes (each tick probes 2 workspaces) and read the `SAGI_FIELDS_BACKFILL` log lines. If `ascHonored` is true for large workspaces, plan step 10 with `SAGI_FIELDS_BACKFILL_ASC=true`.
9. **Dry run:** set `SAGI_FIELDS_BACKFILL_MODE=dry-run`. Each tick reports `inserts` and `fills` counts for 2 workspaces. Review a few ticks.
10. **Real run:** set `SAGI_FIELDS_BACKFILL_MODE=write` (optionally `SAGI_FIELDS_BACKFILL_ASC=true`). Watch progress with:

    ```sql
    SELECT workspace_label, phase, page_size, next_page, rows_fetched, source_total, last_error_code
    FROM sagi_backfill_state WHERE workspace_label LIKE 'fields-v1:%' ORDER BY workspace_label;
    SELECT COUNT(*) calls, SUM(provider_user_id IS NOT NULL) with_agent_id,
           SUM(superagi_number IS NOT NULL) with_caller_id, SUM(contact_number IS NOT NULL) with_contact
    FROM sagi_call_logs;
    ```

    When every row is `complete` or `capped`, set `SAGI_FIELDS_BACKFILL_ENABLED=false`.

**Rollback:**
- Promote the previous version, which restores the earlier code and flag values.
- To remove the stored fields entirely: first make sure `SAGI_CALL_FIELDS_ENABLED=false` and `SAGI_FIELDS_BACKFILL_ENABLED=false` are live, then run `migrations/sagi-003-call-provider-fields.rollback.sql`.
- Use the Time Travel bookmark only if a whole-database restore is truly needed. It also reverts unrelated writes made since the bookmark.

## Estimate

Based on the provider totals recorded at the last backfill: 548,466 calls, probably about 20% more now.

- **Provider requests:** probe 99; dry run about 33 per round; newest-first pass about 630 pages of 500; oldest-first pass about 370 more. About 1,100 in total.
- **Duration at the default pace** (1 page a minute): newest-first about 11 hours; with oldest-first about 18 hours.
- **D1 writes:**
  - About 320,000 row updates (filling fields on stored calls).
  - Up to about 180,000 inserts (older calls not yet stored).
  - Index writes on inserts.
  - Well under 2 million rows written in total, against the 50 million included each month.
- **Storage:** about 100 to 150 MB more on `injcoedb`, against the 5 GB included.
- **Cost:** $0 extra on the $5 Workers Paid plan.
- **Still unreachable:** about 53,000 to 120,000 of the oldest calls on 13 workspaces above 20,000 calls, unless the probe shows the date window works. Those months stay partial; `calls/user_stats` daily totals could cover them (separate decision).

## Workspace keys: how they map, and how to replace one

- `src/features/sagi/workspaces.json` lists the configured labels.
- Each label's key is the Worker secret named by `workspaceSecretName(label)`:
  - drop a leading `sagi`;
  - turn other characters into `_`;
  - upper-case the result;
  - wrap it as `SAGI_<NAME>_API_KEY`.

  Examples: `SAGI_Bremer` → `SAGI_BREMER_API_KEY`, `Sagi_Magic metal` → `SAGI_MAGIC_METAL_API_KEY`, `Sagi_E&M` → `SAGI_E_M_API_KEY`.
- `chuck-data-engine` holds the 33 individual secrets. The older combined `SAGI_WORKSPACE_KEYS_JSON` is used only if no individual secret exists.
- SuperAGI sends no workspace name. The label-to-key pairing is the only link, so a key pasted under the wrong secret name would file calls under the wrong label.

**Replace one workspace's key (owner, in their own terminal):**
1. `npx wrangler versions list --name chuck-data-engine`: confirm the newest version is the one currently deployed. `versions secret put` builds on the newest version.
2. `npx wrangler versions secret put SAGI_<NAME>_API_KEY --name chuck-data-engine --message "rotate SAGI key <label>"`
   - Paste the new key at the prompt; never put it on the command line.
   - The new key must not equal another workspace's key; duplicates are skipped.
3. `npx wrangler versions deploy <new-version-id>@100% --name chuck-data-engine --message "rotate SAGI key <label>; rollback <previous-version-id>"`
4. After the next hourly run, check that the label synced and still points at the same SuperAGI workspace:

   ```sql
   SELECT status, last_error_code, last_attempt_at_utc FROM sagi_sync_state WHERE workspace_label='<label>';
   SELECT provider_workspace_id, COUNT(*) FROM sagi_call_logs
   WHERE workspace_label='<label>' AND ingested_at_utc >= datetime('now','-2 hours') GROUP BY 1;
   ```

   The second query works once SAGI-003 is live: the provider workspace ID on new rows must equal the ID on earlier rows.
5. Revoke the old key in SuperAGI only after step 4 succeeds.
6. **Rollback:** promote the previous version. It still holds the previous key.

## Adding a new workspace

1. Add the label to `src/features/sagi/workspaces.json`, and update the counts in `tests/sagi-workspaces.test.mjs`.
2. Add the Worker secret `SAGI_<NAME>_API_KEY` before promoting. If it's missing, only that workspace is skipped (warning `SAGI_WORKSPACES_SKIPPED_MISSING_KEY`).
3. Insert the `sagi_workspace_mapping` row for the label's client. This is a manual D1 write and needs the owner's yes.
