#!/usr/bin/env python3
"""D1-equivalent SQLite tests for QBO source override/archive SQL.

No network, Cloudflare credential, production data or personal record required.
Validates reverse-import deletion, both record sources, override persistence,
recursive trigger safety, snapshot restore, stale-version atomic rollback.
"""
from __future__ import annotations
import json
import pathlib
import re
import sqlite3

BASE = pathlib.Path(__file__).resolve().parents[1]
SOURCE = (BASE / "src/data/qfr/sync/d1Sync.js").read_text()
match = re.search(r"export const QBO_COLUMNS = Object\.freeze\(\[(.*?)\]\);", SOURCE, re.S)
assert match, "QBO source column contract unavailable"
COLUMNS = re.findall(r'"([a-z_]+)"', match.group(1))
assert len(COLUMNS) == 51 and len(set(COLUMNS)) == 51
FIELDS = [name for name in COLUMNS if name not in {"id", "refresh_run_id", "updated_at"}]
assert len(FIELDS) == 48
SCHEMA = (BASE / "migrations/qbo-admin-source-guard-002-d1-safe.sql").read_text()
for event in ('insert','update'):
    for group in range(1, 7):
        assert f"trg_qbo_admin_override_{event}_grp_{group:02d}" in SCHEMA
assert "trg_qbo_admin_prevent_archived_reimport" in SCHEMA
assert "DROP TRIGGER IF EXISTS trg_qbo_admin_override_on_insert" in SCHEMA
assert "DELETE FROM qbo_records" not in SCHEMA
conn = sqlite3.connect(":memory:", isolation_level=None)
conn.row_factory = sqlite3.Row
cols = []
for field in COLUMNS:
    kind = "REAL" if field in {"sdr_rating", "tl_rating", "rating_gap"} else (
        "INTEGER" if field.startswith("is_") or field == "lead_days" else "TEXT"
    )
    cols.append(f"{field} {kind}" + (" PRIMARY KEY" if field == "id" else ""))
conn.execute("CREATE TABLE qbo_records (" + ", ".join(cols) + ")")
conn.executescript(SCHEMA)
conn.execute("PRAGMA recursive_triggers=ON")

def get(record, field):
    row = conn.execute(f"SELECT {field} FROM qbo_records WHERE id=?", (record,)).fetchone()
    return row[0] if row else None

def override(record, field, value):
    assert field in FIELDS
    conn.execute(
        "INSERT INTO qbo_admin_field_overrides"
        "(record_id,field_name,value_json,active,actor_member_id,reason,modified_at) "
        "VALUES(?,?,?,?,?,?,?) ON CONFLICT(record_id,field_name) DO UPDATE SET "
        "value_json=excluded.value_json,active=1,modified_at=excluded.modified_at",
        (record,field,json.dumps(value),1,"TEST_ADMIN","Verified correction","2026-11-13T17:00:00Z")
    )

def source_upsert(record, name, origin):
    conn.execute(
        "INSERT INTO qbo_records(id,record_type,qbo,prospect_name,refresh_run_id,updated_at) "
        "VALUES(?,'Meeting','Meeting',?,?,?) ON CONFLICT(id) DO UPDATE SET "
        "prospect_name=excluded.prospect_name,updated_at=excluded.updated_at,"
        "refresh_run_id=excluded.refresh_run_id",
        (record,name,origin,"2026-11-13T18:00:00Z")
    )

source_upsert("Q100","QFR workbook value","QFR_HISTORICAL")
override("Q100","prospect_name","Reviewed manual correction")
override("Q100","sdr_rating",4.5)
source_upsert("Q100","QFR overwritten value","QFR_HISTORICAL")
assert get("Q100","prospect_name") == "Reviewed manual correction"
assert get("Q100","sdr_rating") == 4.5
source_upsert("Q100","QFR overwritten second time","QFR_HISTORICAL")
assert get("Q100","prospect_name") == "Reviewed manual correction"

source_upsert("A100","CHUCK production value","CHUCK_SLACK")
override("A100","prospect_name","CHUCK operator correction")
source_upsert("A100","CHUCK approval backfill","CHUCK_SLACK")
assert get("A100","prospect_name") == "CHUCK operator correction"
override("A100","prospect_name",None)
source_upsert("A100","CHUCK later update","CHUCK_SLACK")
assert get("A100","prospect_name") is None, "Explicit NULL override must persist"

override("Q200","account","Manually assigned account")
source_upsert("Q200","New raw record","QFR_HISTORICAL")
assert get("Q200","account") == "Manually assigned account", "AFTER INSERT must honor overrides"

# Archive original QFR row with a full 51-column recoverable snapshot.
json_args = ",".join("'" + c + "'," + c for c in COLUMNS)
conn.execute("BEGIN")
conn.execute(
    "INSERT INTO qbo_admin_archives(record_id,snapshot_json,archived_at,archived_by,reason,restored_at) "
    f"SELECT id,json_object({json_args}),?,?,?,NULL FROM qbo_records WHERE id=?",
    ("2026-11-13T18:10:00Z","TEST_ADMIN","Duplicate QBO record","Q100")
)
conn.execute("DELETE FROM qbo_records WHERE id=?",( "Q100",))
conn.execute(
    "INSERT INTO qbo_admin_action_audit(event_id,request_id,record_id,action,actor_member_id,"
    "reason,before_json,after_json,recorded_at,guard) "
    "VALUES(?,?,?,?,?,?,?,?,?,changes())",
    ("event-1","request-1","Q100","archive","TEST_ADMIN","Duplicate QBO record",None,None,
     "2026-11-13T18:10:00Z")
)
conn.execute("COMMIT")
assert get("Q100","id") is None
for n in range(2):
    source_upsert("Q100","Reimport attempt "+str(n),"QFR_HISTORICAL")
    assert get("Q100","id") is None, "Archived record cannot resurrect on QFR UPSERT"

conn.execute("BEGIN")
conn.execute(
    "UPDATE qbo_admin_archives SET restored_at=?,restored_by=? WHERE record_id=?",
    ("2026-11-13T18:20:00Z","TEST_ADMIN","Q100")
)
values_sql = ",".join(f"json_extract(snapshot_json,'$.{c}')" for c in COLUMNS)
conn.execute(
    f"INSERT INTO qbo_records ({','.join(COLUMNS)}) "
    f"SELECT {values_sql} FROM qbo_admin_archives WHERE record_id=? AND restored_at IS NOT NULL",
    ("Q100",)
)
conn.execute("COMMIT")
assert get("Q100","prospect_name") == "Reviewed manual correction"
source_upsert("Q100","QFR refresh after restore","QFR_HISTORICAL")
assert get("Q100","prospect_name") == "Reviewed manual correction"

# A stale or non-matching version must rollback both override and audit.
old = conn.execute(
    "SELECT value_json FROM qbo_admin_field_overrides WHERE record_id='Q100' AND field_name='prospect_name'"
).fetchone()[0]
conn.execute("BEGIN")
try:
    override("Q100","prospect_name","Must NOT commit")
    conn.execute(
        "UPDATE qbo_records SET updated_at=? WHERE id=? AND updated_at=?",
        ("2026-11-13T19:00:00Z","Q100","STALE_TIMESTAMP")
    )
    conn.execute(
        "INSERT INTO qbo_admin_action_audit(event_id,request_id,record_id,action,actor_member_id,"
        "reason,before_json,after_json,recorded_at,guard) "
        "VALUES(?,?,?,?,?,?,?,?,?,changes())",
        ("event-2","request-2","Q100","edit","TEST_ADMIN","Rejected stale write",None,None,
         "2026-11-13T19:00:00Z")
    )
    raise AssertionError("Stale edit incorrectly committed")
except sqlite3.IntegrityError:
    conn.execute("ROLLBACK")
assert conn.execute(
    "SELECT value_json FROM qbo_admin_field_overrides WHERE record_id='Q100' AND field_name='prospect_name'"
).fetchone()[0] == old
assert conn.execute("SELECT COUNT(*) FROM qbo_admin_action_audit WHERE event_id='event-2'").fetchone()[0] == 0

# A-series archive must also prevent production intake resurrecting its record.
conn.execute(
    "INSERT INTO qbo_admin_archives(record_id,snapshot_json,archived_at,archived_by,reason) "
    "VALUES(?,?,?,?,?)",
    ("A100",json.dumps({"id":"A100"}),"2026-11-13T19:00:00Z",
     "TEST_ADMIN","Rejected duplicate production intake")
)
conn.execute("DELETE FROM qbo_records WHERE id='A100'")
source_upsert("A100","CHUCK re-projection retry","CHUCK_SLACK")
assert get("A100","id") is None
print("PASS: 51-field schema, 48 overrides, QFR+CHUCK retries, archive/restore, recursion and atomic stale-audit rollback")
