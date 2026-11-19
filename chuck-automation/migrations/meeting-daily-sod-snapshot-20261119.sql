-- CHUCK's non-Championship operational reporting snapshot.
-- An SOD lineup is append-only so EOD can find meetings moved to a later actual_date.
-- This table does not change canonical QBO, meeting outcomes, or scheduling workflows.
CREATE TABLE IF NOT EXISTS chuck_report_sod_meetings (
  business_date TEXT NOT NULL,
  meeting_id TEXT NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  meeting_datetime_ct TEXT NOT NULL DEFAULT '',
  meeting_datetime_ist TEXT NOT NULL DEFAULT '',
  sdr_name TEXT NOT NULL DEFAULT '',
  captured_at_utc TEXT NOT NULL,
  PRIMARY KEY (business_date, meeting_id)
);
CREATE INDEX IF NOT EXISTS idx_chuck_report_sod_meetings_date
 ON chuck_report_sod_meetings(business_date);
CREATE TRIGGER IF NOT EXISTS trg_chuck_report_sod_meetings_no_update
 BEFORE UPDATE ON chuck_report_sod_meetings
 BEGIN SELECT RAISE(ABORT, 'SOD snapshot is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_chuck_report_sod_meetings_no_delete
 BEFORE DELETE ON chuck_report_sod_meetings
 BEGIN SELECT RAISE(ABORT, 'SOD snapshot cannot be deleted'); END;
