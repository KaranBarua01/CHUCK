#!/usr/bin/env python3
"""Regression tests for the independent immutable meeting-outcome ledger."""
from pathlib import Path
import sqlite3

SQL = (Path(__file__).resolve().parents[1] / 'migrations' / 'meeting-outcome-ledger-001.sql').read_text()
db = sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
db.execute('CREATE TABLE qbo_records(id TEXT PRIMARY KEY)')
db.execute('CREATE TABLE qbo_intake_events(event_id TEXT PRIMARY KEY, submission_id TEXT, event_type TEXT, actor_member_id TEXT, happened_at TEXT, details_json TEXT)')
db.execute("INSERT INTO qbo_records(id) VALUES ('997'),('A6')")
db.executescript(SQL)
db.executescript(SQL)
fields = ('event_id,response_id,source_system,attempt_key,source_event_id,event_kind,'
          'prospect_showed,client_showed,verdict,ops_rating,notes,recorded_by_member_id,'
          'recorded_at_utc,previous_event_id,meeting_date_snapshot,meeting_time_snapshot,time_zone_snapshot')
params = ('qfr-root', '997', 'QFR', 'qfr|2026-11-18|09:00|America/Chicago', 'slack:view1',
          'RECORD', 1, 0, 'No Show', 8, 'Client absent', 'U_TEST',
          '2026-11-18T10:00:00.000Z', None, '2026-11-18','09:00','America/Chicago')
sql = 'INSERT INTO meeting_outcome_ledger('+fields+') VALUES ('+','.join('?' for _ in params)+')'
db.execute(sql,params)
db.execute(sql,tuple(['qfr-corrected', *params[1:4], 'slack:view2', 'CORRECTION', 1, 1,
                       'Show', 9, 'Both attended', 'U_TEST','2026-11-18T10:10:00.000Z',
                       'qfr-root',*params[-3:]]))
assert db.execute("SELECT event_id FROM meeting_outcome_current WHERE response_id='997'").fetchone()[0] == 'qfr-corrected'
assert db.execute("SELECT COUNT(*) FROM meeting_outcome_ledger WHERE response_id='997'").fetchone()[0] == 2
assert db.execute("SELECT COUNT(*) FROM meeting_outcome_unified_history WHERE response_id='997'").fetchone()[0] == 2
db.execute("INSERT INTO qbo_intake_events VALUES(?,?,?,?,?,?)",
           ('legacy-a','sub-a','OPS_MEETING_OUTCOME','U_TEST','2026-11-18T10:00:00.000Z',
            '{"response_id":"A6","prospect_showed":true,"client_showed":false,"rating":7,"attempt_key":"original"}'))
assert db.execute("SELECT response_id,verdict,ops_rating FROM meeting_outcome_unified_history WHERE response_id='A6'").fetchone() == ('A6','No Show',7)
for statement in [
    "UPDATE meeting_outcome_ledger SET verdict='No Show' WHERE event_id='qfr-root'",
    "DELETE FROM meeting_outcome_ledger WHERE event_id='qfr-root'"
]:
    try:
        db.execute(statement)
        raise AssertionError('Immutable ledger allowed mutation')
    except sqlite3.IntegrityError:
        pass
try:
    db.execute(sql,params)
    raise AssertionError('Duplicate root accepted')
except sqlite3.IntegrityError:
    pass
try:
    db.execute(sql,tuple(['bad-next',*params[1:4],'slack:view3','CORRECTION',1,1,'Show',9,
                         'Stale correction','U_TEST','2026-11-18T10:20:00.000Z',
                         'qfr-root',*params[-3:]]))
    raise AssertionError('Stale correction accepted')
except sqlite3.IntegrityError:
    pass
try:
    db.execute(sql,tuple(['invalid-verdict',*params[1:4],'slack:view4','CORRECTION',1,0,
                         'Show',9,'Invalid','U_TEST','2026-11-18T10:30:00.000Z',
                         'qfr-corrected',*params[-3:]]))
    raise AssertionError('Inconsistent attendance accepted')
except sqlite3.IntegrityError:
    pass
print('PASS meeting-outcome ledger: idempotent migration, immutable history, correction chain, verdict integrity')
