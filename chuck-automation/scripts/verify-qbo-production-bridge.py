#!/usr/bin/env python3
"""Synthetic SQLite integration for official QBO 51-column write contract.
No Cloudflare credentials, network calls, real records or production mutations.
"""
import sqlite3
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
def writer_sql():
    cmd = [
      "node", "--input-type=module", "-e",
      "import {buildQboProductionUpsertSql} from './src/features/qbo-intake/qboProductionWriter.js'; process.stdout.write(buildQboProductionUpsertSql());"
    ]
    return subprocess.check_output(cmd, cwd=ROOT, text=True)

def main():
    db=sqlite3.connect(':memory:')
    db.execute('PRAGMA foreign_keys=ON')
    ddl=(ROOT/'migrations/qbo-tracker-test-001.sql').read_text()
    marker='CREATE TABLE IF NOT EXISTS qbo_tracker_test ('
    first=ddl.index(marker);end=ddl.index('\n);',first)+3
    db.executescript(ddl[first:end].replace('qbo_tracker_test','qbo_records',1))
    db.execute('CREATE TABLE sdr_reporting_mapping(sdr_member_id TEXT PRIMARY KEY,sdr_email TEXT,sdr_name TEXT,atl_name TEXT,tl_name TEXT,active INTEGER)')
    db.execute("INSERT INTO sdr_reporting_mapping VALUES('U_SDR','sdr@example.com','SDR','ATL Test','TL Test',1)")
    db.execute('CREATE TABLE account_team_mapping(account TEXT PRIMARY KEY,active INTEGER)')
    db.execute("INSERT INTO account_team_mapping VALUES ('Bremer',1)")
    db.executescript((ROOT/'migrations/qbo-intake-001.sql').read_text())
    db.executescript(ddl)
    db.execute("INSERT INTO qbo_records(record_type,id,qbo,account,updated_at,refresh_run_id) VALUES('Meeting','1501','Meeting','Legacy Historical','2026-09-01','QFR:OLD')")
    base_legacy=tuple(db.execute("SELECT * FROM qbo_records WHERE id='1501'").fetchone())
    def intake(id,kind='Meeting',status='PENDING'):
      db.execute('''INSERT INTO qbo_intake_submissions (
        submission_id,response_id,submission_key,sdr_member_id,atl_member_id,tl_member_id,
        source_channel_id,account,qbo_type,company_name,prospect_name,prospect_email,
        job_title,booked_date,actual_date,meeting_time,time_zone,call_summary,
        sdr_rating,created_at,updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
       (f'SUB{id}',id,f'VIEW{id}','U_SDR','U_ATL','U_TL','C_TEST','Bremer',kind,'OEM Products','Alex Smith',
        'alex@example.com','VP','2026-11-13','2026-11-20' if kind=='Meeting' else None,
        '2:30 PM' if kind=='Meeting' else None,'America/New_York' if kind=='Meeting' else None,
        'Qualification call' if kind=='Meeting' else '',4,'2026-11-13T00:00:00Z','2026-11-13T00:00:00Z'))
      if status=='APPROVED':
        db.execute("UPDATE qbo_intake_submissions SET approval_status='APPROVED' WHERE response_id=?",(id,))
    sql=writer_sql()
    assert sql.startswith('INSERT INTO qbo_records'),sql[:90]
    assert sql.count('?')==2
    assert 'WHERE qbo_records.refresh_run_id' in sql
    intake('A1')
    assert db.execute(sql,('C_TEST','SUBA1')).rowcount==0, 'Pending Meeting must not publish'
    assert db.execute("SELECT COUNT(*) FROM qbo_records").fetchone()[0]==1
    db.execute("INSERT INTO qbo_intake_events(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) VALUES (?,?,?,?,?,?)",
      ('qbo-decision-v1:SUBA1','SUBA1','APPROVED','U_ATL','2026-11-13','{"rating":5,"client_invited":"PM_WILL_DECIDE"}'))
    db.execute("UPDATE qbo_intake_submissions SET approval_status='APPROVED' WHERE response_id='A1'")
    db.execute("UPDATE qbo_tracker_test SET meeting_datetime_ct='2026-11-20T13:30:00',meeting_datetime_ist='2026-11-21T01:00:00',slot_ct='1:30 PM' WHERE id='A1'")
    assert db.execute(sql,('C_TEST','SUBA1')).rowcount==1
    first=db.execute("""SELECT id,record_type,approved,is_approved,client_invited,tl_rating,
      achievement_date,month_key,week_start,meeting_datetime_ct,refresh_run_id,os_update
      FROM qbo_records WHERE id='A1'""").fetchone()
    assert first==('A1','Meeting','Yes',1,'PM Will Decide',5.0,'2026-11-13',
      '2026-11','2026-11-08','2026-11-20T13:30:00','CHUCK_SLACK',None),first
    db.execute("UPDATE qbo_records SET os_update='Confirmed by Vik',invite_accepted='Yes' WHERE id='A1'")
    db.execute("UPDATE qbo_intake_submissions SET actual_date='2026-11-23',meeting_time='3:30 PM' WHERE response_id='A1'")
    db.execute("UPDATE qbo_tracker_test SET actual_date='2026-11-23',meeting_time='3:30 PM',meeting_datetime_ct='2026-11-23T14:30:00',canonical_status='Rescheduled',is_rescheduled=1 WHERE id='A1'")
    assert db.execute(sql,('C_TEST','SUBA1')).rowcount==1
    meeting=db.execute("SELECT actual_date,meeting_time,canonical_status,os_update,invite_accepted FROM qbo_records WHERE id='A1'").fetchone()
    assert meeting==('2026-11-23','3:30 PM','Rescheduled','Confirmed by Vik','Yes'),meeting
    db.execute("UPDATE qbo_tracker_test SET canonical_status='Show',verdict='Show',is_show=1,is_no_show=0 WHERE id='A1'")
    assert db.execute(sql,('C_TEST','SUBA1')).rowcount==1
    assert db.execute("SELECT verdict,is_show,is_no_show,is_approved FROM qbo_records WHERE id='A1'").fetchone()==('Show',1,0,1)
    intake('A2','NDA','APPROVED')
    assert db.execute(sql,('C_TEST','SUBA2')).rowcount==1
    assert db.execute("SELECT record_type,qbo,is_approved,actual_date FROM qbo_records WHERE id='A2'").fetchone()==('NonMeeting','NDA',1,None)
    # A-series collision in qbo_records, e.g. workbook row, must not be overwritten.
    db.execute("INSERT INTO qbo_records(record_type,id,qbo,account,updated_at,refresh_run_id) VALUES('Meeting','A3','Meeting','Do Not Touch','2026-09-01','QFR:OLD')")
    intake('A3',status='APPROVED')
    assert db.execute(sql,('C_TEST','SUBA3')).rowcount==0
    assert db.execute("SELECT account,refresh_run_id FROM qbo_records WHERE id='A3'").fetchone()==('Do Not Touch','QFR:OLD')
    assert db.execute("SELECT * FROM qbo_records WHERE id='1501'").fetchone()==base_legacy
    assert db.execute("SELECT COUNT(*) FROM qbo_records WHERE id='A1'").fetchone()[0]==1
    # Wrong source channel and still-pending records cannot slip into official table.
    db.execute("UPDATE qbo_intake_submissions SET source_channel_id='C_OTHER' WHERE response_id='A2'")
    assert db.execute(sql,('C_TEST','SUBA2')).rowcount==0
    print('PASS: official 51-column SQLite UPSERT, approved gate, two meeting updates, NDA, legacy protection, collision guard, idempotency, CT/IST and OS-owned field preservation.')

if __name__=='__main__':
    main()
