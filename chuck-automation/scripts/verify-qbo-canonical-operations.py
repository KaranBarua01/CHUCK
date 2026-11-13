#!/usr/bin/env python3
"""Execute actual CHUCK production mutation SQL against the strict SQLite
qbo_records schema. Synthetic data only. Test tracker deliberately absent.
"""
import json
import sqlite3
import subprocess
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
START='2026-11-19T10:00:00.000Z'
REQUEST='550e8400-e29b-41d4-a716-446655440000'

def plans():
    data=subprocess.check_output(
        ['node','scripts/emit-qbo-canonical-plans.mjs'],
        cwd=ROOT,text=True,timeout=45)
    return json.loads(data)

def fresh(identity=False):
    conn=sqlite3.connect(':memory:')
    conn.execute('PRAGMA foreign_keys=ON')
    source=(ROOT/'migrations/qbo-tracker-test-001.sql').read_text()
    marker='CREATE TABLE IF NOT EXISTS qbo_tracker_test ('
    pos=source.index(marker)
    end=source.index('\n);',pos)+3
    official=source[pos:end].replace('qbo_tracker_test','qbo_records',1)
    conn.executescript(official)
    conn.executescript((ROOT/'migrations/qbo-intake-001.sql').read_text())
    # No qbo_tracker_test table. Any hidden dependency fails immediately.
    assert conn.execute("SELECT name FROM sqlite_master WHERE name='qbo_tracker_test'").fetchone() is None
    conn.execute(
        'INSERT INTO qbo_intake_submissions '+
        '(submission_id,response_id,submission_key,source_channel_id,sdr_member_id,'+
        'atl_member_id,tl_member_id,account,qbo_type,company_name,prospect_name,'+
        'prospect_email,job_title,booked_date,actual_date,meeting_time,time_zone,'+
        'call_summary,approval_status,created_at,updated_at) VALUES ('+
        ','.join('?' for _ in range(21))+')',
        ('SUBA15','A15','VIEW_A15','D12345678','U_SDR','U_ATL','U_TL',
         'Bremer','Meeting','OEM Products','Alex Smith','alex@example.com',
         'VP','2026-11-13','2026-11-20','2:30 PM','America/New_York',
         'Initial discussion','APPROVED',START,START))
    conn.execute(
        'INSERT INTO qbo_records (record_type,id,qbo,account,company_name,'+
        'prospect_name,prospect_email,actual_date,meeting_time,time_zone,'+
        'meeting_datetime_ct,meeting_datetime_ist,slot_ct,canonical_status,'+
        'is_approved,updated_at,refresh_run_id,achievement_date) VALUES ('+
        ','.join('?' for _ in range(18))+')',
        ('Meeting','A15','Meeting','Bremer','OEM Products','Alex Smith',
         'alex@example.com','2026-11-20','2:30 PM','America/New_York',
         '2026-11-20T13:30:00','2026-11-21T01:00:00','1:30 PM','Approved',
         1,START,'CHUCK_SLACK','2026-11-13'))
    conn.execute(
        "INSERT INTO qbo_records(record_type,id,qbo,account,updated_at,refresh_run_id) "+
        "VALUES ('Meeting','513','Meeting','Historical client',?,'QFR:OLD')",(START,))
    if identity:
        conn.execute(
            'INSERT INTO qbo_intake_events(event_id,submission_id,event_type,'+
            'actor_member_id,happened_at,details_json) VALUES (?,?,?,?,?,?)',
            ('rs-request:'+REQUEST,'SUBA15','RESCHEDULE_IDENTITY_REQUEST','U_SDR',
             START,json.dumps({'request_id':REQUEST,'old_name':'Alex Smith',
               'old_email':'alex@example.com','new_name':'Alexandra Smith',
               'new_email':'alexandra@example.com'})))
    conn.commit()
    return conn

def run_batch(db,ops):
    db.execute('BEGIN')
    try:
        count=[]
        for op in ops:
            cur=db.execute(op['sql'],op['args'])
            count.append(cur.rowcount)
        if count!=[1]*len(ops):
            raise AssertionError(f'Expected one guarded update each, got {count}')
        db.commit()
    except Exception:
        db.rollback()
        raise

def assert_legacy(db):
    assert db.execute(
        "SELECT account,refresh_run_id FROM qbo_records WHERE id='513'"
    ).fetchone()==('Historical client','QFR:OLD')
    assert db.execute(
        "SELECT COUNT(*) FROM qbo_records WHERE id='A15'"
    ).fetchone()[0]==1
    assert db.execute(
        "SELECT achievement_date,refresh_run_id FROM qbo_records WHERE id='A15'"
    ).fetchone()==('2026-11-13','CHUCK_SLACK')

def test_ops(plan):
    db=fresh()
    run_batch(db,plan['batch'])
    row=db.execute(
        "SELECT canonical_status,verdict,is_show,is_no_show,is_cancelled "+
        "FROM qbo_records WHERE id='A15'").fetchone()
    assert row==('Show','Show',1,0,0),row
    ev=db.execute(
        "SELECT actor_member_id,details_json FROM qbo_intake_events "+
        "WHERE event_type='OPS_MEETING_OUTCOME'").fetchone()
    assert ev and ev[0]=='U_PM'
    details=json.loads(ev[1])
    assert details['prospect_showed'] and details['client_showed']
    assert details['rating']==8 and details['attempt_key']=='original'
    assert db.execute(
        "SELECT actual_date FROM qbo_intake_submissions WHERE response_id='A15'"
    ).fetchone()[0]=='2026-11-20'
    assert_legacy(db)
    # Record version changed after modal opened: no phantom audit or update.
    stale=fresh()
    stale.execute(
        "UPDATE qbo_records SET updated_at='2026-11-19T11:00:00.000Z' WHERE id='A15'")
    stale.commit()
    try:
        run_batch(stale,plan['batch'])
    except sqlite3.IntegrityError:
        pass
    else:
        raise AssertionError('Ops stale-version write did not fail closed')
    assert stale.execute(
        "SELECT canonical_status FROM qbo_records WHERE id='A15'"
    ).fetchone()[0]=='Approved'
    assert stale.execute(
        "SELECT COUNT(*) FROM qbo_intake_events"
    ).fetchone()[0]==0

def test_reschedule(plan):
    db=fresh()
    run_batch(db,plan['batch'])
    row=db.execute(
        "SELECT actual_date,meeting_time,meeting_datetime_ct,canonical_status,"+
        "is_rescheduled,is_show,is_no_show FROM qbo_records WHERE id='A15'"
    ).fetchone()
    assert row==('2026-11-23','3:30 PM','2026-11-23T14:30:00',
                 'Rescheduled',1,0,0),row
    assert db.execute(
        "SELECT actual_date,meeting_time FROM qbo_intake_submissions WHERE response_id='A15'"
    ).fetchone()==('2026-11-23','3:30 PM')
    details=json.loads(db.execute(
        "SELECT details_json FROM qbo_intake_events WHERE event_type='RESCHEDULED'"
    ).fetchone()[0])
    assert details['old']['date']=='2026-11-20'
    assert details['new']['date']=='2026-11-23'
    assert_legacy(db)
    # Even if intake update matched, stale canonical version must cause D1
    # batch rollback, reverting intake and preventing an orphaned attempt event.
    stale=fresh()
    stale.execute("UPDATE qbo_records SET updated_at='2026-11-19T11:00:00.000Z' WHERE id='A15'")
    stale.commit()
    try:
        run_batch(stale,plan['batch'])
    except sqlite3.IntegrityError:
        pass
    else:
        raise AssertionError('Stale reschedule did not roll back')
    assert stale.execute(
        "SELECT actual_date FROM qbo_intake_submissions WHERE response_id='A15'"
    ).fetchone()[0]=='2026-11-20'
    assert stale.execute("SELECT actual_date FROM qbo_records WHERE id='A15'").fetchone()[0]=='2026-11-20'
    assert stale.execute("SELECT COUNT(*) FROM qbo_intake_events").fetchone()[0]==0

def test_identity(plan):
    db=fresh(identity=True)
    run_batch(db,plan['batch'])
    assert db.execute(
        "SELECT prospect_name,prospect_email,actual_date FROM qbo_records WHERE id='A15'"
    ).fetchone()==('Alexandra Smith','alexandra@example.com','2026-11-20')
    assert db.execute(
        "SELECT prospect_name,prospect_email FROM qbo_intake_submissions WHERE response_id='A15'"
    ).fetchone()==('Alexandra Smith','alexandra@example.com')
    assert db.execute(
        "SELECT COUNT(*) FROM qbo_intake_events WHERE event_type='RESCHEDULE_IDENTITY_APPROVED'"
    ).fetchone()[0]==1
    assert_legacy(db)

def main():
    result=plans()
    assert sorted(result)==['identity','ops','reschedule'],result.keys()
    for name,entry in result.items():
        assert all('qbo_tracker_test' not in q['sql'] for q in entry['batch']),name
        assert any(q['sql'].startswith('UPDATE qbo_records AS q') for q in entry['batch']),name
        assert any(q['sql'].startswith('INSERT INTO qbo_intake_events') for q in entry['batch']),name
    test_ops(result['ops'])
    test_reschedule(result['reschedule'])
    test_identity(result['identity'])
    print('PASS: canonical Ops, schedule and identity SQL applied to strict 51-column qbo_records; no test tracker; audited versions, rollback, historical ID and achievement preservation.')

if __name__=='__main__':
    main()
