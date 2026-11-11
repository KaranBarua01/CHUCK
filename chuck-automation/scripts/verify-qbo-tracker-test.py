#!/usr/bin/env python3
"""Local, synthetic SQLite safety test. No network or production D1 credentials."""
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE_COLS = (
    "record_type id email booked_date account prospect_name prospect_email job_title "
    "phone_number company_name os_update source qbo actual_date meeting_time time_zone "
    "material volume commodity_offered specific_part urgency call_summary call_recording "
    "sdr_rating atl team_lead tl_rating approved client_invited invite_accepted "
    "verdict event qt_msop slack_update meeting_datetime_ist meeting_datetime_ct "
    "canonical_status achievement_date month_key week_start slot_ct is_approved "
    "is_show is_no_show is_cancelled is_rescheduled is_confirmed lead_days rating_gap "
    "refresh_run_id updated_at"
).split()

def main():
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys=ON")
    fields = [f"{name} {'INTEGER' if name == 'is_approved' else 'TEXT'}" for name in SOURCE_COLS if name != "id"]
    db.execute("CREATE TABLE qbo_records (id TEXT PRIMARY KEY, " + ", ".join(fields) + ")")
    db.execute("INSERT INTO qbo_records (id,account) VALUES ('LEGACY-RECORD','ExistingClient')")
    db.execute("CREATE TABLE sdr_reporting_mapping (sdr_member_id TEXT PRIMARY KEY, sdr_email TEXT, sdr_name TEXT, atl_name TEXT, tl_name TEXT, active INTEGER)")
    db.execute("CREATE TABLE account_team_mapping (account TEXT PRIMARY KEY,active INTEGER)")
    db.execute("INSERT INTO sdr_reporting_mapping VALUES ('U_SDR','sdr@sample.invalid','Test SDR','ATL Test','TL Test',1)")
    db.execute("INSERT INTO account_team_mapping VALUES ('Bremer',1)")
    db.executescript((ROOT / "migrations/qbo-intake-001.sql").read_text())
    db.executescript((ROOT / "migrations/qbo-tracker-test-001.sql").read_text())

    def affinity(declaration):
        kind = str(declaration or "").upper()
        if "INT" in kind:
            return "INTEGER"
        if any(token in kind for token in ("CHAR", "CLOB", "TEXT")):
            return "TEXT"
        if kind == "" or "BLOB" in kind:
            return "BLOB"
        if any(token in kind for token in ("REAL", "FLOA", "DOUB")):
            return "REAL"
        return "NUMERIC"

    original = [(x[1], affinity(x[2])) for x in db.execute("PRAGMA table_info(qbo_records)")]
    tracker = [(x[1], affinity(x[2])) for x in db.execute("PRAGMA table_info(qbo_tracker_test)")]
    # SQLite CTAS normalizes INTEGER to INT and VARCHAR to TEXT: effective affinities match.
    assert original == tracker, (original, tracker)
    assert db.execute("SELECT COUNT(*) FROM qbo_records").fetchone()[0] == 1
    assert db.execute("SELECT COUNT(*) FROM qbo_tracker_test").fetchone()[0] == 0

    db.execute("""
        INSERT INTO qbo_intake_submissions
        (submission_id,response_id,submission_key,sdr_member_id,atl_member_id,tl_member_id,
         account,qbo_type,company_name,prospect_name,prospect_email,job_title,
         booked_date,actual_date,meeting_time,time_zone,call_summary,
         call_recording_file_id,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    """, (
        "SUB1","CHQ-TEST-001","VIEW1","U_SDR","U_ATL","U_TL",
        "Bremer","Meeting","Example Prospect Inc","Alex","test@sample.invalid","Buyer",
        "2026-11-11","2026-11-12","10:30","America/Chicago","Manufacturing qualification",
        "F12345678","2026-11-11T10:00:00Z","2026-11-11T10:00:00Z"
    ))
    got = db.execute("""
       SELECT id,record_type,qbo,approved,is_approved,call_recording,
              sdr_slack_id,assigned_atl_slack_id,assigned_tl_slack_id,
              sdr_current_name,atl_current_name,tl_current_name,account_current_active
       FROM qbo_tracker_test_enriched WHERE id='CHQ-TEST-001'
    """).fetchone()
    assert got == (
        "CHQ-TEST-001","Meeting","Meeting",None,0,"F12345678",
        "U_SDR","U_ATL","U_TL","Test SDR","ATL Test","TL Test",1
    ), got
    db.execute("UPDATE qbo_intake_submissions SET approval_status='APPROVED',updated_at='2026-11-11T11:00:00Z' WHERE response_id='CHQ-TEST-001'")
    assert db.execute("SELECT approved,is_approved,canonical_status FROM qbo_tracker_test WHERE id='CHQ-TEST-001'").fetchone() == ('Yes',1,'Approved')
    db.execute("UPDATE qbo_intake_submissions SET approval_status='REJECTED' WHERE response_id='CHQ-TEST-001'")
    assert db.execute("SELECT approved,is_approved FROM qbo_tracker_test WHERE id='CHQ-TEST-001'").fetchone() == ('No',0)
    assert db.execute("SELECT COUNT(*) FROM qbo_records").fetchone()[0] == 1
    assert db.execute("SELECT COUNT(*) FROM qbo_tracker_test").fetchone()[0] == 1
    # Safe and idempotent migration declaration.
    db.executescript((ROOT / "migrations/qbo-intake-001.sql").read_text())
    db.executescript((ROOT / "migrations/qbo-tracker-test-001.sql").read_text())
    assert db.execute("SELECT COUNT(*) FROM qbo_tracker_test").fetchone()[0] == 1
    print("PASS: same QBO column shape, zero-row initial clone, isolated test mirroring, mapping view, approval sync, repeat-safe DDL.")

if __name__ == "__main__":
    main()
