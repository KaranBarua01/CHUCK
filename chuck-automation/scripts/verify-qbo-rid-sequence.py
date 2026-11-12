#!/usr/bin/env python3
"""Pure SQLite regression for the source-controlled A-series D1 migration.

No Cloudflare account or customer records are read, and nothing is deployed.
"""
from pathlib import Path
import sqlite3
import tempfile
import concurrent.futures

SQL = (Path(__file__).resolve().parents[1] / "migrations/qbo-rid-a-series-001.sql").read_text()
assert "CREATE TABLE IF NOT EXISTS qbo_rid_sequence" in SQL
assert "INSERT OR IGNORE INTO qbo_rid_sequence" in SQL
assert not any(token in SQL.upper() for token in (
    "INSERT INTO QBO_RECORDS", "UPDATE QBO_RECORDS",
    "DELETE FROM QBO_RECORDS", "ALTER TABLE QBO_RECORDS", "DROP TABLE QBO_RECORDS"
))


RID_STATEMENTS = [
    " ".join(line for line in chunk.splitlines()
             if not line.strip().startswith("--")).strip()
    for chunk in SQL.split(";")
]
RID_STATEMENTS = [sql for sql in RID_STATEMENTS if sql]
assert len(RID_STATEMENTS) == 3
assert RID_STATEMENTS[0].startswith("CREATE TABLE IF NOT EXISTS qbo_rid_sequence")
assert RID_STATEMENTS[1].startswith("INSERT OR IGNORE INTO qbo_rid_sequence")
assert RID_STATEMENTS[2].startswith("UPDATE qbo_rid_sequence SET")


def apply_source_migration(db):
    # Match the production temporary Worker: three prepared statements in
    # one rollback-safe transaction, never a newline-parsing D1.exec().
    db.execute("BEGIN IMMEDIATE")
    try:
        for sql in RID_STATEMENTS:
            db.execute(sql)
        db.commit()
    except Exception:
        db.rollback()
        raise

UPDATE = ("UPDATE qbo_rid_sequence SET next_number=next_number+1,updated_at=? "
          "WHERE series='A' AND next_number<9007199254740990")
INSERT = ("INSERT INTO qbo_intake_submissions (response_id,submission_key) "
          "VALUES ((SELECT 'A'||CAST(next_number-1 AS TEXT) "
          "FROM qbo_rid_sequence WHERE series='A'),?)")


def connection(path=":memory:"):
    db = sqlite3.connect(path, timeout=15.0)
    db.execute("PRAGMA busy_timeout=15000")
    db.executescript("""
        CREATE TABLE qbo_records(id TEXT PRIMARY KEY);
        CREATE TABLE qbo_intake_submissions (
          response_id TEXT PRIMARY KEY NOT NULL,
          submission_key TEXT NOT NULL UNIQUE
        );
    """)
    return db


def submit(db, view):
    db.execute("BEGIN IMMEDIATE")
    try:
        db.execute(UPDATE, ("2026-11-12T00:00:00.000Z",))
        db.execute(INSERT, (view,))
        rid = db.execute(
            "SELECT response_id FROM qbo_intake_submissions WHERE submission_key=?",
            (view,)
        ).fetchone()[0]
        db.commit()
        return rid
    except Exception:
        db.rollback()
        raise


def main():
    db = connection()
    db.execute(
        "INSERT INTO qbo_intake_submissions VALUES ('CHQ-legacy','legacy')"
    )
    db.commit()
    apply_source_migration(db)
    assert db.execute("SELECT next_number FROM qbo_rid_sequence WHERE series='A'").fetchone()[0] == 1
    assert submit(db, "view-one") == "A1"
    assert submit(db, "view-two") == "A2"
    before = db.execute("SELECT next_number FROM qbo_rid_sequence WHERE series='A'").fetchone()[0]
    try:
        submit(db, "view-two")
        raise AssertionError("Duplicate submission_key incorrectly accepted")
    except sqlite3.IntegrityError:
        pass
    assert db.execute("SELECT next_number FROM qbo_rid_sequence WHERE series='A'").fetchone()[0] == before
    assert submit(db, "view-three") == "A3"
    apply_source_migration(db)  # idempotent schema migration must not rewind the counter
    assert db.execute("SELECT next_number FROM qbo_rid_sequence WHERE series='A'").fetchone()[0] == 4
    assert db.execute("SELECT response_id FROM qbo_intake_submissions WHERE submission_key='legacy'").fetchone()[0] == "CHQ-legacy"
    db.close()

    old = connection()
    old.execute("INSERT INTO qbo_records (id) VALUES ('A8')")
    old.commit()
    apply_source_migration(old)
    assert submit(old, "view-with-existing-production-rid") == "A9"
    assert old.execute("SELECT id FROM qbo_records").fetchall() == [("A8",)]
    old.close()

    # Two real SQLite writers prove no two committed records can obtain the
    # same A number when each counter advance + insert shares a transaction.
    with tempfile.TemporaryDirectory() as directory:
        path = str(Path(directory) / "qbo.db")
        base = connection(path)
        apply_source_migration(base)
        base.close()

        def worker(i):
            handle = sqlite3.connect(path, timeout=15)
            try:
                handle.execute("PRAGMA busy_timeout=15000")
                return submit(handle, f"parallel-{i}")
            finally:
                handle.close()

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
            ids = list(executor.map(worker, range(12)))
        assert len(set(ids)) == 12
        assert set(ids) == {f"A{i}" for i in range(1, 13)}

    print("A-series migration: A1 start, legacy preservation, restart, "
          "rollback, seeded collision avoidance and concurrent writes passed.")


if __name__ == "__main__":
    main()
