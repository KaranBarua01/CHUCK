-- Run in one atomic D1 batch after the write-adapter-compatible Worker is live.
-- Positive workbook_pk is the issued business ID; negative keys are internal unfinished imports.
-- canonical_workbook_id is a computed read alias, not a second stored ID.
CREATE TABLE __coe_integer_pk_guard(ok INTEGER NOT NULL CHECK(ok=1));
-- statement-boundary
INSERT INTO __coe_integer_pk_guard SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM coe_workbooks WHERE workbook_id IS NULL OR trim(workbook_id)='' OR (canonical_workbook_id IS NOT NULL AND (client_id IS NULL OR client_resolution IS NOT 'MATCHED_ACCOUNT_KEY' OR client_id<>CAST(canonical_workbook_id/1000000000 AS INTEGER)))) AND NOT EXISTS(SELECT 1 FROM coe_workbooks WHERE status='COMPLETED' AND canonical_workbook_id IS NULL AND client_resolution='MATCHED_ACCOUNT_KEY') THEN 1 ELSE 0 END;
-- statement-boundary
CREATE TABLE __coe_workbooks_integer_new (workbook_pk INTEGER PRIMARY KEY,     workbook_id TEXT NOT NULL UNIQUE CHECK(length(trim(workbook_id))>0),     workbook_name TEXT NOT NULL,     workbook_owner TEXT NOT NULL,     processed_at TEXT,      total_rows INTEGER NOT NULL DEFAULT 0,     appended_rows INTEGER NOT NULL DEFAULT 0,     processed_rows INTEGER NOT NULL DEFAULT 0,     new_contacts INTEGER NOT NULL DEFAULT 0,      stage TEXT NOT NULL DEFAULT 'CLEANED',     status TEXT NOT NULL DEFAULT 'PENDING' , canonical_workbook_id INTEGER GENERATED ALWAYS AS (CASE WHEN workbook_pk>0 THEN workbook_pk ELSE NULL END) VIRTUAL, content_fingerprint TEXT
 CHECK(content_fingerprint IS NULL OR (length(content_fingerprint)=64 AND content_fingerprint NOT GLOB '*[^0-9a-f]*')), requester_slack_member_id TEXT, requester_user_id INTEGER, client_account_key TEXT, client_id INTEGER, owner_resolution TEXT CHECK(owner_resolution IS NULL OR owner_resolution IN ('MATCHED_USER_ID','UNRESOLVED_USER_ID','LEGACY_UNVERIFIED')), client_resolution TEXT CHECK(client_resolution IS NULL OR client_resolution IN ('MATCHED_ACCOUNT_KEY','MISSING_CLIENT','UNRESOLVED_CLIENT','MULTIPLE_CLIENTS','LEGACY_UNVERIFIED')), identity_version TEXT, recorded_at_utc TEXT, CHECK((workbook_pk BETWEEN -9007199254740991 AND -1) OR (workbook_pk BETWEEN 1000000001 AND 9007199254740991 AND workbook_pk%1000 BETWEEN 1 AND 999 AND client_id IS NOT NULL AND client_id=CAST(workbook_pk/1000000000 AS INTEGER) AND client_resolution IS NOT NULL AND client_resolution='MATCHED_ACCOUNT_KEY')) );
-- statement-boundary
INSERT INTO __coe_workbooks_integer_new(workbook_pk,workbook_id,workbook_name,workbook_owner,processed_at,total_rows,appended_rows,processed_rows,new_contacts,stage,status,content_fingerprint,requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc) SELECT coalesce(canonical_workbook_id,-row_number() OVER (ORDER BY workbook_id)),workbook_id,workbook_name,workbook_owner,processed_at,total_rows,appended_rows,processed_rows,new_contacts,stage,status,content_fingerprint,requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc FROM coe_workbooks;
-- statement-boundary
INSERT INTO __coe_integer_pk_guard SELECT CASE WHEN NOT EXISTS(SELECT workbook_id,workbook_name,workbook_owner,processed_at,total_rows,appended_rows,processed_rows,new_contacts,stage,status,canonical_workbook_id,content_fingerprint,requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc FROM coe_workbooks EXCEPT SELECT workbook_id,workbook_name,workbook_owner,processed_at,total_rows,appended_rows,processed_rows,new_contacts,stage,status,canonical_workbook_id,content_fingerprint,requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc FROM __coe_workbooks_integer_new) AND NOT EXISTS(SELECT workbook_id,workbook_name,workbook_owner,processed_at,total_rows,appended_rows,processed_rows,new_contacts,stage,status,canonical_workbook_id,content_fingerprint,requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc FROM __coe_workbooks_integer_new EXCEPT SELECT workbook_id,workbook_name,workbook_owner,processed_at,total_rows,appended_rows,processed_rows,new_contacts,stage,status,canonical_workbook_id,content_fingerprint,requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc FROM coe_workbooks) AND (SELECT count(*) FROM coe_workbooks)=(SELECT count(*) FROM __coe_workbooks_integer_new) THEN 1 ELSE 0 END;
-- statement-boundary
CREATE TABLE __coe_assignment_pk_backup AS SELECT * FROM coe_workbook_assignment_snapshots;
-- statement-boundary
DROP VIEW v_coe_workbook_id_write;
-- statement-boundary
DROP VIEW v_coe_workbook_identity_status;
-- statement-boundary
DROP VIEW coe_workbook_identity_links;
-- statement-boundary
DROP TABLE coe_workbook_assignment_snapshots;
-- statement-boundary
DROP TABLE coe_workbooks;
-- statement-boundary
ALTER TABLE __coe_workbooks_integer_new RENAME TO coe_workbooks;
-- statement-boundary
CREATE TABLE coe_workbook_assignment_snapshots (workbook_id TEXT PRIMARY KEY NOT NULL REFERENCES coe_workbooks(workbook_id) ON DELETE RESTRICT,client_id INTEGER,assigned_coe_user_id INTEGER,assignment_resolution TEXT NOT NULL CHECK(assignment_resolution IN ('VERIFIED_AT_CREATION','UNVERIFIED_AT_CREATION')),recorded_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),CHECK ((assignment_resolution='VERIFIED_AT_CREATION' AND client_id IS NOT NULL AND assigned_coe_user_id IS NOT NULL) OR (assignment_resolution='UNVERIFIED_AT_CREATION' AND assigned_coe_user_id IS NULL)));
-- statement-boundary
INSERT INTO coe_workbook_assignment_snapshots(workbook_id,client_id,assigned_coe_user_id,assignment_resolution,recorded_at_utc) SELECT workbook_id,client_id,assigned_coe_user_id,assignment_resolution,recorded_at_utc FROM __coe_assignment_pk_backup;
-- statement-boundary
INSERT INTO __coe_integer_pk_guard SELECT CASE WHEN NOT EXISTS(SELECT workbook_id,client_id,assigned_coe_user_id,assignment_resolution,recorded_at_utc FROM __coe_assignment_pk_backup EXCEPT SELECT workbook_id,client_id,assigned_coe_user_id,assignment_resolution,recorded_at_utc FROM coe_workbook_assignment_snapshots) AND NOT EXISTS(SELECT workbook_id,client_id,assigned_coe_user_id,assignment_resolution,recorded_at_utc FROM coe_workbook_assignment_snapshots EXCEPT SELECT workbook_id,client_id,assigned_coe_user_id,assignment_resolution,recorded_at_utc FROM __coe_assignment_pk_backup) THEN 1 ELSE 0 END;
-- statement-boundary
DROP TABLE __coe_assignment_pk_backup;
-- statement-boundary
CREATE VIEW coe_workbook_identity_links AS SELECT workbook_id,requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc FROM coe_workbooks WHERE recorded_at_utc IS NOT NULL;
-- statement-boundary
CREATE VIEW v_coe_workbook_identity_status AS SELECT w.workbook_id,w.workbook_name,w.workbook_owner,w.stage,w.status,l.requester_user_id,l.client_id,l.client_account_key,coalesce(l.owner_resolution,'LEGACY_UNVERIFIED') AS owner_resolution,coalesce(l.client_resolution,'LEGACY_UNVERIFIED') AS client_resolution FROM coe_workbooks w LEFT JOIN coe_workbook_identity_links l ON l.workbook_id=w.workbook_id;
-- statement-boundary
CREATE VIEW v_coe_workbook_id_write AS SELECT workbook_id,workbook_name,workbook_owner,total_rows,canonical_workbook_id,content_fingerprint FROM coe_workbooks;
-- statement-boundary
CREATE INDEX idx_coe_workbook_assignment_client ON coe_workbook_assignment_snapshots(client_id);
-- statement-boundary
CREATE INDEX idx_coe_workbook_identity_client ON coe_workbooks(client_id);
-- statement-boundary
CREATE INDEX idx_coe_workbook_identity_user ON coe_workbooks(requester_user_id);
-- statement-boundary
CREATE UNIQUE INDEX idx_coe_workbooks_canonical_id ON coe_workbooks(canonical_workbook_id) WHERE canonical_workbook_id IS NOT NULL;
-- statement-boundary
CREATE INDEX idx_coe_workbooks_fingerprint ON coe_workbooks(content_fingerprint) WHERE content_fingerprint IS NOT NULL;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_assignment_no_delete BEFORE DELETE ON coe_workbook_assignment_snapshots BEGIN SELECT RAISE(ABORT,'Historical ownership snapshot cannot be deleted'); END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_assignment_no_update BEFORE UPDATE ON coe_workbook_assignment_snapshots BEGIN SELECT RAISE(ABORT,'Historical ownership snapshot is immutable'); END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_identity_insert INSTEAD OF INSERT ON coe_workbook_identity_links BEGIN SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM coe_workbooks WHERE workbook_id=NEW.workbook_id) THEN RAISE(ABORT,'Workbook does not exist') END; SELECT CASE WHEN NEW.requester_slack_member_id IS NULL OR NEW.owner_resolution IS NULL OR NEW.client_resolution IS NULL OR NEW.owner_resolution NOT IN ('MATCHED_USER_ID','UNRESOLVED_USER_ID','LEGACY_UNVERIFIED') OR NEW.client_resolution NOT IN ('MATCHED_ACCOUNT_KEY','MISSING_CLIENT','UNRESOLVED_CLIENT','MULTIPLE_CLIENTS','LEGACY_UNVERIFIED') THEN RAISE(ABORT,'Invalid workbook identity') END; UPDATE coe_workbooks SET requester_slack_member_id=NEW.requester_slack_member_id,requester_user_id=NEW.requester_user_id,client_account_key=NEW.client_account_key,client_id=NEW.client_id,owner_resolution=NEW.owner_resolution,client_resolution=NEW.client_resolution,identity_version=coalesce(NEW.identity_version,'numeric-id-v1'),recorded_at_utc=coalesce(NEW.recorded_at_utc,strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE workbook_id=NEW.workbook_id AND recorded_at_utc IS NULL; END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_identity_no_delete INSTEAD OF DELETE ON coe_workbook_identity_links BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot cannot be deleted'); END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_identity_no_update INSTEAD OF UPDATE ON coe_workbook_identity_links BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot is immutable'); END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbooks_canonical_id_no_delete
 BEFORE DELETE ON coe_workbooks WHEN OLD.canonical_workbook_id IS NOT NULL
 BEGIN SELECT RAISE(ABORT,'Allocated workbook ID cannot be reused'); END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbooks_canonical_id_no_update BEFORE UPDATE OF workbook_pk ON coe_workbooks WHEN (OLD.workbook_pk>0 AND NEW.workbook_pk IS NOT OLD.workbook_pk) OR (OLD.workbook_pk<0 AND NEW.workbook_pk<0 AND NEW.workbook_pk IS NOT OLD.workbook_pk) BEGIN SELECT RAISE(ABORT,'Canonical workbook ID is immutable'); END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbooks_fingerprint_no_update
 BEFORE UPDATE OF content_fingerprint ON coe_workbooks
 WHEN OLD.content_fingerprint IS NOT NULL AND NEW.content_fingerprint IS NOT OLD.content_fingerprint
 BEGIN SELECT RAISE(ABORT,'Workbook content fingerprint is immutable'); END;
-- statement-boundary
CREATE TRIGGER trg_workbook_identity_immutable BEFORE UPDATE OF requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc ON coe_workbooks WHEN OLD.recorded_at_utc IS NOT NULL AND (NEW.requester_slack_member_id IS NOT OLD.requester_slack_member_id OR NEW.requester_user_id IS NOT OLD.requester_user_id OR NEW.client_account_key IS NOT OLD.client_account_key OR NEW.client_id IS NOT OLD.client_id OR NEW.owner_resolution IS NOT OLD.owner_resolution OR NEW.client_resolution IS NOT OLD.client_resolution OR NEW.identity_version IS NOT OLD.identity_version OR NEW.recorded_at_utc IS NOT OLD.recorded_at_utc) BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot is immutable'); END;
-- statement-boundary
CREATE TRIGGER trg_workbook_identity_no_delete BEFORE DELETE ON coe_workbooks WHEN OLD.recorded_at_utc IS NOT NULL BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot cannot be deleted'); END;
-- statement-boundary
CREATE TRIGGER trg_workbook_identity_validate_insert BEFORE INSERT ON coe_workbooks WHEN (NEW.recorded_at_utc IS NULL AND (NEW.requester_slack_member_id IS NOT NULL OR NEW.requester_user_id IS NOT NULL OR NEW.client_account_key IS NOT NULL OR NEW.client_id IS NOT NULL OR NEW.owner_resolution IS NOT NULL OR NEW.client_resolution IS NOT NULL OR NEW.identity_version IS NOT NULL)) OR (NEW.recorded_at_utc IS NOT NULL AND (NEW.requester_slack_member_id IS NULL OR NEW.owner_resolution IS NULL OR NEW.client_resolution IS NULL OR NEW.identity_version IS NULL)) BEGIN SELECT RAISE(ABORT,'Incomplete workbook identity snapshot'); END;
-- statement-boundary
CREATE TRIGGER trg_workbook_identity_validate_update BEFORE UPDATE OF requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc ON coe_workbooks WHEN (NEW.recorded_at_utc IS NULL AND (NEW.requester_slack_member_id IS NOT NULL OR NEW.requester_user_id IS NOT NULL OR NEW.client_account_key IS NOT NULL OR NEW.client_id IS NOT NULL OR NEW.owner_resolution IS NOT NULL OR NEW.client_resolution IS NOT NULL OR NEW.identity_version IS NOT NULL)) OR (NEW.recorded_at_utc IS NOT NULL AND (NEW.requester_slack_member_id IS NULL OR NEW.owner_resolution IS NULL OR NEW.client_resolution IS NULL OR NEW.identity_version IS NULL)) BEGIN SELECT RAISE(ABORT,'Incomplete workbook identity snapshot'); END;
-- statement-boundary
CREATE TRIGGER trg_workbook_import_key_immutable BEFORE UPDATE OF workbook_id ON coe_workbooks WHEN NEW.workbook_id IS NOT OLD.workbook_id BEGIN SELECT RAISE(ABORT,'Workbook import key is immutable'); END;
-- statement-boundary
CREATE TRIGGER trg_workbook_pk_insert_guard BEFORE INSERT ON coe_workbooks WHEN NEW.workbook_pk>0 BEGIN SELECT RAISE(ABORT,'Reserve positive workbook IDs after identity verification'); END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_write_insert INSTEAD OF INSERT ON v_coe_workbook_id_write BEGIN SELECT CASE WHEN NEW.canonical_workbook_id IS NOT NULL OR NEW.content_fingerprint IS NOT NULL OR NEW.workbook_id IS NULL OR trim(NEW.workbook_id)='' THEN RAISE(ABORT,'Invalid workbook import key or reservation') END; INSERT INTO coe_workbooks(workbook_pk,workbook_id,workbook_name,workbook_owner,total_rows) VALUES((SELECT coalesce(min(workbook_pk),0)-1 FROM coe_workbooks WHERE workbook_pk<0),NEW.workbook_id,NEW.workbook_name,NEW.workbook_owner,NEW.total_rows) ON CONFLICT(workbook_id) DO NOTHING; END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_write_update INSTEAD OF UPDATE ON v_coe_workbook_id_write BEGIN SELECT CASE WHEN NEW.workbook_id IS NOT OLD.workbook_id OR NEW.workbook_name IS NOT OLD.workbook_name OR NEW.workbook_owner IS NOT OLD.workbook_owner OR NEW.total_rows IS NOT OLD.total_rows THEN RAISE(ABORT,'Only workbook ID reservation and fingerprint are writable here') END; SELECT CASE WHEN OLD.canonical_workbook_id IS NOT NULL AND NEW.canonical_workbook_id IS NOT OLD.canonical_workbook_id THEN RAISE(ABORT,'Canonical workbook ID is immutable') END; UPDATE coe_workbooks SET workbook_pk=coalesce(NEW.canonical_workbook_id,workbook_pk),content_fingerprint=NEW.content_fingerprint WHERE workbook_id=OLD.workbook_id; END;
-- statement-boundary
INSERT INTO __coe_integer_pk_guard SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check) AND (SELECT pk FROM pragma_table_info('coe_workbooks') WHERE name='workbook_pk')=1 THEN 1 ELSE 0 END;
-- statement-boundary
DROP TABLE __coe_integer_pk_guard;
