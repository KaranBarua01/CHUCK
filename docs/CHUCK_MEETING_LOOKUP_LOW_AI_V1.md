# CHUCK Meeting Finder: Low-AI Retrieval (v1)

Status: Review branch only; no production deployment. This design modifies meeting lookup, not QFR/D1 truth or the contact databases.

## Decision

Use the inexpensive deterministic lookup as the default. Call the existing Conversation Engine only when an explicit, unusually worded meeting request cannot be interpreted deterministically. AI may reinterpret the request, but it must never manufacture a Response ID, company, account, meeting, date, or result.

## Execution contract

1. Parse a requested meeting date in America/Chicago. Reject invalid dates; default to the current CT day only where existing Meeting Finder rules already permit it.
2. Read only the current, complete, verified QFR-to-D1 snapshot; fail closed on refresh corruption or staleness.
3. Normalize user wording and QFR/D1 client and prospect names for comparisons (case, punctuation, whitespace). Never rewrite original QFR fields.
4. Resolve full client names first, then compact aliases, then unique first-word abbreviations using only the D1 client directory. Full names outrank abbreviations. Abbreviations are checked against the full current directory rather than just one day's meetings.
5. Within that client and date, match the prospect company first, then prospect contact. One verified Response ID may be returned; multiple matches trigger existing choices; an ambiguous client triggers clarification.
6. For novel/complex requests with no verified match, invoke the existing semantic classifier at most once. It can return only an interpretation assembled from words already supplied by the requester, then all matching is repeated against the same verified D1 meeting rows.
7. Cache only this AI interpretation (including negative results) for 10 minutes per Slack requester/channel/input/known-client directory/model. Do not cache meeting records, Response IDs, or Slack tags. Failed AI calls are not cached.
8. If the record is genuinely not found, report the CT date and QFR refresh timestamp. Never substitute an unrelated meeting.

## Expected AI demand

- Ordinary requests (e.g. "Corey Tisch Environmental", "Corey - Tisch Environmental - Response ID", "Corey Associates <> Tisch Environmental", "Response ID 950"): 0 new AI requests from Meeting Finder.
- A novel unresolved meeting-language request: <= 1 classifier request on cache miss; 0 on identical cache hit within 600 seconds.
- No automated retries of AI prompts. "Multiple tries" means multiple cheap matching strategies, not multiple model calls.

## Reserved: Account -> ATL escalation (NOT ENABLED)

No ATL mentions, messages, lookup table, or database migration are included in v1.

Once the Account -> ATL mapping is supplied, propose a read-only routing source such as:

| Column | Purpose |
| --- | --- |
| account_key | Normalized unique client name (primary key) |
| account_display | Original canonical client name |
| atl_slack_user_id | Verified Slack member ID, never a guessed name |
| active | Boolean routing eligibility |
| updated_at | Audit/version timestamp |

Suggested future behavior: after a verified current-snapshot miss, offer an explicit "Ask assigned ATL" action. Resolve the client from the canonical account directory, then resolve the ATL from the supplied mapping. Confirm user authorization, apply deduplication and rate limits, include only the original request, scoped date, and non-sensitive failure context, and allow a human to approve the ping. When the client is ambiguous or the mapping missing, ask for clarification instead of tagging anyone. This is a separate future PR.

## Acceptance checks

- Both real-world Corey/Tisch Slack messages identify Response ID 950 in a deterministic fixture.
- Uppercase and lowercase names compare identically.
- Ambiguous prefixes do not return an ID.
- A missing or stale QFR snapshot cannot be overridden by AI.
- Existing explicit `<>` pair direction and direct Response ID lookup remain unchanged.
- At most one AI request for a complex unresolved query, and repeated queries use the requester-scoped TTL cache.
- All changes pass Chuck's existing `check:two-worker` CI suite before merge.

## Deployment boundary

Review PR and CI first. Do not merge or deploy until accepted. No production D1 mutations or Slack notifications are part of this change.
