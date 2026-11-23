-- Non-Meeting Journey backup (428 NDA/RFQ records) preserved in private R2.
-- Restored authoritative business records remain in qbo_records. No consumers found.
-- Verified 0 orphan IDs, 0 QBO Journey rows, 0 compiled Worker text refs.
-- Prerequisites: verified R2 row+schema archive and D1 recovery bookmark.
DROP TABLE IF EXISTS qbo_activity_nonmeeting_backup_20261123;
