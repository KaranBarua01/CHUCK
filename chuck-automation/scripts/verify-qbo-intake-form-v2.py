#!/usr/bin/env python3
"""Verify additive QBO form v2 upgrade against a legacy intake schema and test-only mirror."""
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parents[1]
intake = (root / "migrations/qbo-intake-001.sql").read_text()
tracker = (root / "migrations/qbo-tracker-test-001.sql").read_text()
form = (root / "migrations/qbo-intake-form-002.sql").read_text()
links = (root / "migrations/qbo-intake-links-002.sql").read_text().split("-- NEXT_SQL --")
assert len(links) == 3

old_tail = intake.index("  updated_at TEXT NOT NULL,")
tail_end = intake.index("\n);", old_tail)
legacy_intake = intake[:old_tail] + "  updated_at TEXT NOT NULL" + intake[tail_end:]
assert "source TEXT" not in legacy_intake
assert "call_recording_url TEXT" not in legacy_intake

first = tracker.index("CREATE TABLE IF NOT EXISTS qbo_tracker_test (")
last = tracker.index("\n);", first) + 3
source_ddl = tracker[first:last].replace("qbo_tracker_test", "qbo_records", 1)
start = tracker.index("CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_test_mirror_insert")
end = tracker.index("\nEND;", start) + 5
new_trigger = tracker[start:end].strip()
assert "NEW.source" in new_trigger and "NEW.os_update" in new_trigger
assert "NEW.call_recording_url" in new_trigger

db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")
db.executescript(source_ddl)
db.execute("INSERT INTO qbo_records (record_type,id,qbo,updated_at) VALUES ('Meeting','PROD-UNCHANGED','Meeting','2026-11-12')")
db.executescript("CREATE TABLE qbo_tracker_test AS SELECT * FROM qbo_records WHERE 0;")
db.execute("""CREATE TABLE sdr_reporting_mapping (
    sdr_member_id TEXT PRIMARY KEY,sdr_email TEXT,sdr_name TEXT,
    atl_name TEXT,tl_name TEXT,active INTEGER)""")
db.execute("CREATE TABLE account_team_mapping (account TEXT PRIMARY KEY,active INTEGER)")
db.executescript(legacy_intake)
for fragment in links:
    db.executescript(fragment)
db.execute("""
    INSERT INTO qbo_intake_submissions
      (submission_id,response_id,submission_key,sdr_member_id,atl_member_id,tl_member_id,
       account,qbo_type,company_name,prospect_name,prospect_email,job_title,
       booked_date,call_summary,created_at,updated_at)
    VALUES ('OLD','CHQ-OLD','V-OLD','U_SDR','U_ATL','U_TL','Bremer','NDA',
            'Company','Prospect','prospect@example.invalid','',
            '2026-11-10','','2026-11-10','2026-11-10')
""")
assert db.execute("SELECT COUNT(*) FROM qbo_tracker_test").fetchone()[0] == 1

columns = ("source", "os_update", "call_recording_url")
for field in columns:
    assert ("ALTER TABLE qbo_intake_submissions ADD COLUMN " + field + " TEXT;") in form
    current = {r[1] for r in db.execute("PRAGMA table_info(qbo_intake_submissions)")}
    if field not in current:
        db.execute("ALTER TABLE qbo_intake_submissions ADD COLUMN " + field + " TEXT")
db.execute("DROP TRIGGER IF EXISTS trg_qbo_intake_test_mirror_insert")
db.executescript(new_trigger)
db.execute("""
    INSERT INTO qbo_intake_submissions
      (submission_id,response_id,submission_key,sdr_member_id,atl_member_id,tl_member_id,
       account,qbo_type,company_name,prospect_name,prospect_email,job_title,
       booked_date,call_summary,created_at,updated_at,source,os_update,call_recording_url)
    VALUES ('NEW','CHQ-NEW','V-NEW','U_SDR','U_ATL','U_TL','Bremer','RFQ',
            'Company 2','Prospect 2','prospect2@example.invalid','',
            '2026-11-12','','2026-11-12','2026-11-12','Email','No',
            'https://recordings.example.invalid/123')
""")
actual = db.execute(
    "SELECT source,os_update,call_recording FROM qbo_tracker_test WHERE id='CHQ-NEW'"
).fetchone()
assert actual == ('Email','No','https://recordings.example.invalid/123'), actual
assert db.execute(
    "SELECT source,os_update,call_recording_url FROM qbo_intake_submissions WHERE response_id='CHQ-NEW'"
).fetchone() == ('Email','No','https://recordings.example.invalid/123')
assert db.execute("SELECT COUNT(*) FROM qbo_intake_submissions").fetchone()[0] == 2
assert db.execute("SELECT COUNT(*) FROM qbo_records").fetchone()[0] == 1
assert db.execute("SELECT COUNT(*) FROM qbo_tracker_test").fetchone()[0] == 2

# Re-running the guarded migration must not add columns or alter existing data.
for field in columns:
    current = {r[1] for r in db.execute("PRAGMA table_info(qbo_intake_submissions)")}
    if field not in current:
        db.execute("ALTER TABLE qbo_intake_submissions ADD COLUMN " + field + " TEXT")
assert db.execute("SELECT COUNT(*) FROM pragma_table_info('qbo_intake_submissions') WHERE name IN ('source','os_update','call_recording_url')").fetchone()[0] == 3
print("PASS: legacy pending intake migrated additively; old rows preserved; new source/OS/recording fields mirrored; qbo_records unchanged")
