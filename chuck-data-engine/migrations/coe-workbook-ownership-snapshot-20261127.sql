-- Additive ownership snapshot. Apply to COE Cleaner D1 BEFORE releasing
-- numericDirectory.js: no existing workbook is retroactively assigned an owner.
CREATE TABLE IF NOT EXISTS coe_workbook_assignment_snapshots (
  workbook_id TEXT PRIMARY KEY NOT NULL REFERENCES coe_workbooks(workbook_id) ON DELETE RESTRICT,
  client_id INTEGER,
  assigned_coe_user_id INTEGER,
  assignment_resolution TEXT NOT NULL CHECK(assignment_resolution IN
    ('VERIFIED_AT_CREATION','UNVERIFIED_AT_CREATION')),
  recorded_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((assignment_resolution='VERIFIED_AT_CREATION' AND client_id IS NOT NULL AND assigned_coe_user_id IS NOT NULL)
    OR (assignment_resolution='UNVERIFIED_AT_CREATION' AND assigned_coe_user_id IS NULL))
);
CREATE TRIGGER IF NOT EXISTS trg_coe_workbook_assignment_no_update BEFORE UPDATE ON coe_workbook_assignment_snapshots
BEGIN SELECT RAISE(ABORT,'Historical ownership snapshot is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_coe_workbook_assignment_no_delete BEFORE DELETE ON coe_workbook_assignment_snapshots
BEGIN SELECT RAISE(ABORT,'Historical ownership snapshot cannot be deleted'); END;
CREATE INDEX IF NOT EXISTS idx_coe_workbook_assignment_client ON coe_workbook_assignment_snapshots(client_id);
