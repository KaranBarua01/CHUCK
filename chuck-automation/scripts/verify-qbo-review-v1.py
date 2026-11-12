#!/usr/bin/env python3
"""Synthetic D1 approval contract: original QFR rows stay untouched; no schema changes."""
import json
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parents[1] / "migrations"
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")
db.executescript("""CREATE TABLE qbo_records (id TEXT PRIMARY KEY,qbo TEXT);
INSERT INTO qbo_records VALUES ('QFR-EXISTING','Meeting');
CREATE TABLE sdr_reporting_mapping (
 sdr_member_id TEXT PRIMARY KEY,sdr_email TEXT,sdr_name TEXT,atl_name TEXT,tl_name TEXT,active INTEGER);
INSERT INTO sdr_reporting_mapping VALUES ('U_SDR','sdr@example.invalid','Test SDR','Test ATL','Test TL',1);
CREATE TABLE account_team_mapping (account TEXT PRIMARY KEY,active INTEGER);
INSERT INTO account_team_mapping VALUES ('Bremer',1);""")
db.executescript((root / "qbo-intake-001.sql").read_text())
db.executescript((root / "qbo-tracker-test-001.sql").read_text())

def submit(n, kind):
    db.execute("""
    INSERT INTO qbo_intake_submissions (
      submission_id,response_id,submission_key,
      sdr_member_id,atl_member_id,tl_member_id,account,qbo_type,
      company_name,prospect_name,prospect_email,job_title,booked_date,
      call_summary,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    """,(f"SUB-{n}",f"CHQ-{n}",f"VIEW-{n}",
          "U_SDR","U_ATL","U_TL","Bremer",kind,
          "Example Mfg","Alex","alex@example.invalid","",
          "2026-11-12","Intro","2026-11-12T00:00:00Z","2026-11-12T00:00:00Z"))
    db.execute("""
      INSERT INTO qbo_intake_events
      (event_id,submission_id,event_type,actor_member_id,happened_at,details_json)
      VALUES (?,?,?,?,?,?)
    """,(f"EV-{n}",f"SUB-{n}","SUBMITTED","U_SDR","2026-11-12T00:00:00Z",'{}'))

submit("NDA","NDA")
db.execute("""UPDATE qbo_intake_submissions SET approval_status='APPROVED'
  WHERE submission_id='SUB-NDA' AND approval_status='PENDING'""")
db.execute("""INSERT INTO qbo_intake_events
 (event_id,submission_id,event_type,actor_member_id,happened_at,details_json)
 VALUES ('AUTO-NDA','SUB-NDA','AUTO_ACCEPTED','CHUCK_SYSTEM','2026-11-12T00:00:01Z',?)""",
 (json.dumps({"approval_required":False,"policy":"NDA_RFQ_NO_REVIEW"}),))
assert db.execute("SELECT approval_status FROM qbo_intake_submissions WHERE submission_id='SUB-NDA'").fetchone()[0] == "APPROVED"
assert db.execute("SELECT is_approved FROM qbo_tracker_test WHERE id='CHQ-NDA'").fetchone()[0] == 1
assert db.execute("SELECT COUNT(*) FROM qbo_intake_events WHERE event_type='APPROVED' AND submission_id='SUB-NDA'").fetchone()[0] == 0

submit("MEETING","Meeting")
row=db.execute("SELECT approval_status FROM qbo_intake_submissions WHERE submission_id='SUB-MEETING'").fetchone()
assert row == ("PENDING",)
def decide(action,actor,reason="",rating=None):
    db.execute("""
    INSERT OR IGNORE INTO qbo_intake_events
    (event_id,submission_id,event_type,actor_member_id,happened_at,details_json)
    SELECT 'DECISION-MEETING',submission_id,?,?,?,?
    FROM qbo_intake_submissions
    WHERE submission_id='SUB-MEETING' AND qbo_type='Meeting' AND approval_status='PENDING'
    """,(action,actor,"2026-11-12T01:00:00Z",json.dumps(
        {"reason":reason,"rating":rating,"reviewer_role":"TL"})))
    db.execute("""
    UPDATE qbo_intake_submissions SET approval_status=?
    WHERE submission_id='SUB-MEETING' AND qbo_type='Meeting' AND approval_status='PENDING'
    """,(action,))
decide("APPROVED","U_OTHER_TL",rating=4)
decide("REJECTED","U_ASSIGNED_TL",reason="Not confirmed")
assert db.execute("SELECT approval_status FROM qbo_intake_submissions WHERE submission_id='SUB-MEETING'").fetchone() == ("APPROVED",)
assert db.execute("SELECT COUNT(*) FROM qbo_intake_events WHERE event_id='DECISION-MEETING'").fetchone()[0] == 1
assert db.execute("SELECT actor_member_id FROM qbo_intake_events WHERE event_id='DECISION-MEETING'").fetchone()[0] == "U_OTHER_TL"
assert db.execute("SELECT canonical_status,is_approved FROM qbo_tracker_test WHERE id='CHQ-MEETING'").fetchone() == ("Approved",1)
assert db.execute("SELECT COUNT(*) FROM qbo_records").fetchone()[0] == 1
assert db.execute("SELECT id FROM qbo_records").fetchone()[0] == "QFR-EXISTING"
print("PASS: NDA automatic no-review acceptance, Meeting first-TL decision, D1 audit and mirror; production QFR unchanged.")
