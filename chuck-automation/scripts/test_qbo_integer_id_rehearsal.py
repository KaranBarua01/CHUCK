import sqlite3
import unittest
from qbo_integer_id_rehearsal import canonical_id, rehearse


def fixture():
    db = sqlite3.connect(':memory:')
    db.executescript('''
        CREATE TABLE qbo_records(id TEXT PRIMARY KEY NOT NULL,booked_date TEXT,approval TEXT);
        CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY NOT NULL REFERENCES qbo_records(id),status TEXT);
        CREATE TABLE qbo_admin_archives(record_id TEXT PRIMARY KEY,snapshot_json TEXT);
        CREATE TABLE qbo_admin_field_overrides(record_id TEXT NOT NULL,field_name TEXT,PRIMARY KEY(record_id,field_name));
        CREATE TABLE pm_assignment_dm_outbox(request_id TEXT PRIMARY KEY,response_id TEXT NOT NULL);
        CREATE TABLE qbo_admin_action_audit(event_id TEXT PRIMARY KEY,record_id TEXT NOT NULL);
        CREATE TABLE qbo_legacy_identity_evidence_v1(submission_id TEXT PRIMARY KEY,response_id TEXT NOT NULL);
        CREATE INDEX idx_booked ON qbo_records(booked_date);
        CREATE VIEW v_qbo AS SELECT r.id,a.status FROM qbo_records r JOIN qbo_activity a ON r.id=a.response_id;
        CREATE TRIGGER trg_qbo AFTER INSERT ON qbo_records BEGIN INSERT OR IGNORE INTO qbo_activity VALUES(NEW.id,'PENDING'); END;
        INSERT INTO qbo_records VALUES('o1','2026-06-01','APPROVED'),('o99','2026-06-02','APPROVED'),('o100','2026-06-03','PENDING'),('997','2026-06-04','APPROVED'),('261201-1','2026-12-01','PENDING');
        INSERT INTO qbo_admin_archives VALUES('A1','{"id":"A1"}');
        INSERT INTO qbo_admin_field_overrides VALUES('o1','approved');
        INSERT INTO pm_assignment_dm_outbox VALUES('req1','o100');
        INSERT INTO qbo_admin_action_audit VALUES('event','o1');
        INSERT INTO qbo_legacy_identity_evidence_v1 VALUES('old','CHQ-obsolete');
    ''')
    return db


class TestMigration(unittest.TestCase):
    def test_mapping(self):
        for old, new in [('o1',25030101),('o99',25030199),('o100',25030201),('o1203',25031315),('A8',25031408),('997',997),('261201-1',261201001)]:
            self.assertEqual(canonical_id(old)[0],new)
        for old in ('o0','o1288','261201-1000','250229-1','CHQ-old','0','-1'):
            with self.assertRaises(ValueError): canonical_id(old)

    def test_rebuild(self):
        db=fixture()
        result=rehearse(db)
        self.assertEqual(result['mapped_ids'],6)
        self.assertTrue(result['alias_table_removed'])
        self.assertIsNone(db.execute("SELECT name FROM sqlite_schema WHERE name='qbo_response_id_aliases'").fetchone())
        self.assertEqual(db.execute('SELECT id,booked_date,approval FROM qbo_records WHERE id=25030101').fetchone(),(25030101,'2026-06-01','APPROVED'))
        self.assertEqual(db.execute('SELECT response_id FROM pm_assignment_dm_outbox').fetchone(),(25030201,))
        self.assertEqual(db.execute('SELECT record_id,snapshot_json FROM qbo_admin_archives').fetchone(),(25031401,'{"id":"A1"}'))
        self.assertEqual(db.execute('SELECT record_id FROM qbo_admin_action_audit').fetchone(),('o1',))
        self.assertEqual(db.execute('SELECT response_id FROM qbo_legacy_identity_evidence_v1').fetchone(),('CHQ-obsolete',))
        self.assertEqual(db.execute('SELECT count(*) FROM v_qbo').fetchone()[0],5)
        db.execute("INSERT INTO qbo_records VALUES(261201002,'2026-12-01','PENDING')")
        self.assertEqual(db.execute('SELECT status FROM qbo_activity WHERE response_id=261201002').fetchone(),('PENDING',))
        with self.assertRaises(sqlite3.IntegrityError): db.execute("INSERT INTO qbo_records VALUES(0,'2026-12-01','PENDING')")

    def test_collision(self):
        db=fixture()
        db.execute("INSERT INTO qbo_records VALUES('25030101','2026-06-01','APPROVED')")
        db.commit()
        with self.assertRaises(ValueError): rehearse(db)
        self.assertIsNone(db.execute("SELECT name FROM sqlite_schema WHERE name='qbo_response_id_aliases'").fetchone())

    def test_missing_reference(self):
        db=fixture()
        db.execute("INSERT INTO pm_assignment_dm_outbox VALUES('req2','unknown')")
        db.commit()
        with self.assertRaises(KeyError): rehearse(db)

if __name__ == '__main__': unittest.main()
