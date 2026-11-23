#!/usr/bin/env python3
"""Offline SQLite regression for the additive QBO activity projection."""
from pathlib import Path
import json
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE qbo_records (
 id TEXT PRIMARY KEY,qbo TEXT,approved TEXT,canonical_status TEXT,
 is_approved INTEGER,refresh_run_id TEXT,actual_date TEXT,meeting_time TEXT,time_zone TEXT
);
CREATE TABLE qbo_intake_submissions (
 submission_id TEXT PRIMARY KEY,response_id TEXT,qbo_type TEXT,approval_status TEXT,
 created_at TEXT,sdr_member_id TEXT,booked_date TEXT,call_summary TEXT
);
CREATE TABLE qbo_intake_events (
 event_id TEXT PRIMARY KEY,submission_id TEXT,event_type TEXT,
 actor_member_id TEXT,happened_at TEXT,details_json TEXT
);
CREATE TABLE meeting_outcome_ledger (
 event_id TEXT PRIMARY KEY,response_id TEXT,prospect_showed INTEGER,
 client_showed INTEGER,ops_rating INTEGER,notes TEXT,recorded_at_utc TEXT,
 attempt_key TEXT,recorded_by_member_id TEXT
);
CREATE TABLE chuck_meeting_ops_followups (
 task_id TEXT PRIMARY KEY,meeting_id TEXT,task_status TEXT,call_result TEXT,
 notes TEXT,completed_by_member_id TEXT,due_at_utc TEXT,completed_at_utc TEXT
);
""")
db.executescript(Path("migrations/qbo-activity-journey-20261123.sql").read_text())

db.execute("INSERT INTO qbo_intake_submissions VALUES (?,?,?,?,?,?,?,?)",
           ("sub1","261123-1","Meeting","PENDING","2026-11-23T09:00:00Z",
            "U_SDR","2026-11-23","Original submission"))
db.execute("INSERT INTO qbo_records VALUES (?,?,?,?,?,?,?,?,?)",
           ("261123-1","Meeting",None,"Pending",0,"CHUCK_SLACK",
            "2026-11-25","10:00","America/Chicago"))
row=db.execute("SELECT approval_status,stage1_sdr_booking FROM qbo_activity WHERE response_id='261123-1'").fetchone()
assert row[0]=="PENDING" and json.loads(row[1])["outcome"]=="SUBMITTED"

db.execute("INSERT INTO qbo_intake_events VALUES (?,?,?,?,?,?)",
           ("approval-1","sub1","APPROVED","U_ATL","2026-11-23T09:30:00Z",
            json.dumps({"reviewer_role":"ATL","rating":5})))
db.execute("UPDATE qbo_intake_submissions SET approval_status='APPROVED' WHERE submission_id='sub1'")
row=db.execute("SELECT approval_status,stage1_atl_approval FROM qbo_activity WHERE response_id='261123-1'").fetchone()
assert row[0]=="APPROVED" and json.loads(row[1])["actor_member_id"]=="U_ATL"

for i in range(1,6):
    db.execute("INSERT INTO qbo_intake_events VALUES (?,?,?,?,?,?)",
               (f"resched-{i}","sub1","RESCHEDULED","U_SDR",
                f"2026-11-{23+i:02d}T10:00:00Z",json.dumps({"sequence":i})))
row=db.execute("""
 SELECT reschedule_count,sdr_reschedule_1,sdr_reschedule_2,sdr_reschedule_3
 FROM qbo_activity WHERE response_id='261123-1'
""").fetchone()
assert row[0]==5
assert [json.loads(v)["details"]["sequence"] for v in row[1:]]==[3,4,5]

for i,show in enumerate([True,False]):
    db.execute("INSERT INTO qbo_intake_events VALUES (?,?,?,?,?,?)",
               (f"pm-{i}","sub1","OPS_MEETING_OUTCOME","U_PM",
                f"2026-11-27T0{8+i}:00:00Z",
                json.dumps({"prospect_showed":show,"client_showed":True,
                            "rating":10 if show else None,
                            "notes":"First" if show else "Corrected",
                            "attempt_key":"original"})))
row=db.execute("""
 SELECT pm_prospect_showed,pm_client_showed,pm_rating,pm_notes,
        pm_outcome_history FROM qbo_activity WHERE response_id='261123-1'
""").fetchone()
assert row[:4]==(0,1,None,"Corrected")
assert len(json.loads(row[4]))==1 and json.loads(row[4])[0]["rating"]==10

for i in range(1,7):
    db.execute("INSERT INTO chuck_meeting_ops_followups VALUES (?,?,?,?,?,?,?,?)",
               (f"task-{i}","261123-1","PLANNED",None,f"Note {i}",None,
                "2026-11-28T08:00:00Z",None))
    db.execute("""UPDATE chuck_meeting_ops_followups
       SET task_status='COMPLETED',call_result='DNP',
           completed_by_member_id='U_SDR',completed_at_utc='2026-11-28T09:00:00Z'
       WHERE task_id=?""",(f"task-{i}",))
row=db.execute("SELECT sdr_followup_count,sdr_followup_5 FROM qbo_activity WHERE response_id='261123-1'").fetchone()
assert row[0]==5 and json.loads(row[1])["notes"]=="Note 5"

db.execute("INSERT INTO qbo_intake_submissions VALUES (?,?,?,?,?,?,?,?)",
           ("sub2","261123-2","Meeting","PENDING",
            "2026-11-23T10:00:00Z","U_SDR","2026-11-23",""))
db.execute("INSERT INTO qbo_records VALUES (?,?,?,?,?,?,?,?,?)",
           ("261123-2","Meeting",None,"Pending",0,"CHUCK_SLACK",None,None,None))
db.execute("INSERT INTO qbo_intake_events VALUES (?,?,?,?,?,?)",
           ("reject-1","sub2","REJECTED","U_ATL","2026-11-23T10:30:00Z",
            json.dumps({"reviewer_role":"ATL","reason":"Missing evidence"})))
db.execute("UPDATE qbo_intake_submissions SET approval_status='REJECTED' WHERE submission_id='sub2'")
assert db.execute("SELECT approval_status FROM qbo_activity WHERE response_id='261123-2'").fetchone()[0]=="REJECTED"

db.execute("INSERT INTO qbo_records VALUES (?,?,?,?,?,?,?,?,?)",
           ("1103","Meeting","Yes","Approved",1,"QFR",None,None,None))
for i,show in enumerate([1,0]):
    db.execute("INSERT INTO meeting_outcome_ledger VALUES (?,?,?,?,?,?,?,?,?)",
               (f"ledger-{i}","1103",show,1,9 if show else None,
                f"PM note {i}",f"2026-11-23T1{i}:00:00Z","original","U_PM"))
assert db.execute("SELECT json_array_length(pm_outcome_history) FROM qbo_activity WHERE response_id='1103'").fetchone()[0]==1

db.execute("INSERT INTO qbo_records VALUES (?,?,?,?,?,?,?,?,?)",
           ("A7","NDA","Yes","Approved",1,"CHUCK_SLACK",None,None,None))
db.execute("INSERT INTO qbo_records VALUES (?,?,?,?,?,?,?,?,?)",
           ("A8","RFQ",None,"Pending",0,"CHUCK_SLACK",None,None,None))
assert db.execute("SELECT COUNT(*) FROM qbo_activity").fetchone()[0]==5
assert db.execute("PRAGMA foreign_key_check").fetchall()==[]
print("PASS: Meeting/NDA/RFQ, pending/rejected, rolling three, five followups, PM correction, QFR history")
