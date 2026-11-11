#!/usr/bin/env python3
"""Synthetic CHUCK QBO link smoke test. Does not contact live D1."""
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
original = (ROOT / "migrations/qbo-tracker-test-001.sql").read_text()
first = original.index("CREATE TABLE IF NOT EXISTS qbo_tracker_test (")
last = original.index("\n);", first) + 3
source_ddl = original[first:last].replace("qbo_tracker_test", "qbo_records", 1)
indexes = original[original.index("CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_account_date"):original.index("-- Only one direction")]
links = (ROOT / "migrations/qbo-intake-links-002.sql").read_text().split("-- NEXT_SQL --")
assert len(links) == 3

db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")
db.executescript(source_ddl)
db.execute("INSERT INTO qbo_records (record_type,id,qbo,updated_at) VALUES ('Meeting','PRODUCTION-UNCHANGED','Meeting','2026-11-12')")
db.executescript("CREATE TABLE qbo_tracker_test AS SELECT * FROM qbo_records WHERE 0;")
db.execute("CREATE UNIQUE INDEX idx_qbo_tracker_test_id ON qbo_tracker_test(id)")
db.executescript(indexes)
db.execute("CREATE TABLE sdr_reporting_mapping (sdr_member_id TEXT PRIMARY KEY,sdr_email TEXT,sdr_name TEXT,atl_name TEXT,tl_name TEXT,active INTEGER)")
db.execute("CREATE TABLE account_team_mapping (account TEXT PRIMARY KEY,active INTEGER)")
db.executescript((ROOT / "migrations/qbo-intake-001.sql").read_text())
assert len(list(db.execute("PRAGMA index_list(qbo_tracker_test)"))) == 9
for sql in links:
    db.executescript(sql)
assert len(list(db.execute("SELECT name FROM sqlite_master WHERE name IN ('trg_qbo_intake_test_mirror_insert','trg_qbo_intake_test_mirror_status','qbo_tracker_test_enriched')"))) == 3

db.execute("""
 INSERT INTO qbo_intake_submissions
 (submission_id,response_id,submission_key,sdr_member_id,atl_member_id,tl_member_id,account,qbo_type,
  company_name,prospect_name,prospect_email,job_title,booked_date,actual_date,meeting_time,time_zone,
  call_summary,created_at,updated_at)
 VALUES ('SYNTHETIC-SMOKE-20261112','CHQ-SMOKE-20261112-001','SMOKE-VIEW-20261112',
 'U_CHUCK_SYNTHETIC','U_ATL_SYNTHETIC','U_TL_SYNTHETIC','CHUCK_SYNTHETIC_TEST','Meeting',
 'SYNTHETIC TEST COMPANY','Test Prospect','test@invalid.example','Test Buyer',
 '2026-11-12','2026-11-13','10:30','America/Chicago',
 'SYNTHETIC ONLY','2026-11-12T00:00:00Z','2026-11-12T00:00:00Z')
""")
res = db.execute("SELECT id,approved,is_approved FROM qbo_tracker_test WHERE id='CHQ-SMOKE-20261112-001'").fetchone()
assert res == ('CHQ-SMOKE-20261112-001',None,0),res
db.execute("UPDATE qbo_intake_submissions SET approval_status='APPROVED' WHERE response_id='CHQ-SMOKE-20261112-001'")
assert db.execute("SELECT approved,is_approved FROM qbo_tracker_test WHERE id='CHQ-SMOKE-20261112-001'").fetchone() == ('Yes',1)
db.execute("UPDATE qbo_intake_submissions SET approval_status='PENDING' WHERE response_id='CHQ-SMOKE-20261112-001'")
res = db.execute("""
 SELECT qbo_tracker_test_enriched.id,qbo_intake_submissions.approval_status,qbo_tracker_test_enriched.account
 FROM qbo_tracker_test_enriched
 JOIN qbo_intake_submissions ON qbo_tracker_test_enriched.id=qbo_intake_submissions.response_id
 WHERE qbo_tracker_test_enriched.id='CHQ-SMOKE-20261112-001'
""").fetchone()
assert res == ('CHQ-SMOKE-20261112-001','PENDING','CHUCK_SYNTHETIC_TEST'),res
assert db.execute("SELECT COUNT(*) FROM qbo_records").fetchone()[0] == 1
assert db.execute("SELECT COUNT(*) FROM qbo_tracker_test").fetchone()[0] == 1
print("PASS: legacy 51/9 CTAS tracker, isolated QBO triggers, mapping view, approval/reset, no production QFR writes")
