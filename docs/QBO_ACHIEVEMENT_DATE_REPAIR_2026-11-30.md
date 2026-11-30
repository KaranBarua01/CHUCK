# QBO achievement-date repair — 2026-11-30

User-authorized repair of approved Slack workflow meetings with missing reporting dates. All 19 exact IDs were read before mutation, checked for CHUCK_SLACK source, approval, valid booked date, November month key, Sunday week start, and no active administrative field overrides. Single guarded UPDATE set only achievement_date = booked_date. Read-back verified 19 rows and exactly one changed field per row; zero eligible November records remained with NULL achievement_date at that check. No approval, actual meeting schedule, IDs, other business fields, updated_at timestamps or journey events changed.

- 2026-11-25 (16): 261125-2, 261125-3, 261125-4, 261125-5, 261125-6, 261125-8, 261125-9, 261125-10, 261125-11, 261125-12, 261125-14, 261125-15, 261125-16, 261125-17, 261125-18, 261125-19.
- 2026-11-26 (3): 261126-1, 261126-2, 261126-3.

This is a derived-field correction, not a new QBO or approval. The original values were all SQL NULL. Do not run a blanket rollback; reversing a specific correction requires verified current state and explicit approval.

Root cause: strict two-table Meeting intake initializes achievement_date to NULL while pending, but the atomic approval UPDATE did not populate it. The code change fills NULL/empty achievement_date from stored booked_date on approval, preserves existing dates, leaves rejection unchanged, and adds Booked Date to shared Meeting card rendering. Legacy QFR source and NDA/RFQ handling remain unchanged. Other known discrepancies (test submission, source classification, suspect actual meeting date) intentionally not altered.

Regression tests use synthetic SQLite, and Slack card assertions; no test submission or real approval was sent to production.
