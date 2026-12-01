-- Two one-to-one tables become compatibility views. Execute entire file in one D1 batch, only after compatible Worker deployed.
-- Each statement is separated by a dedicated boundary comment for the atomic runner.
CREATE TABLE __cleaner_ops_merge_guard (ok INTEGER NOT NULL CHECK(ok=1));
-- statement-boundary
ALTER TABLE coe_workbooks ADD COLUMN requester_slack_member_id TEXT;
-- statement-boundary
ALTER TABLE coe_workbooks ADD COLUMN requester_user_id INTEGER;
-- statement-boundary
ALTER TABLE coe_workbooks ADD COLUMN client_account_key TEXT;
-- statement-boundary
ALTER TABLE coe_workbooks ADD COLUMN client_id INTEGER;
-- statement-boundary
ALTER TABLE coe_workbooks ADD COLUMN owner_resolution TEXT CHECK(owner_resolution IS NULL OR owner_resolution IN ('MATCHED_USER_ID','UNRESOLVED_USER_ID','LEGACY_UNVERIFIED'));
-- statement-boundary
ALTER TABLE coe_workbooks ADD COLUMN client_resolution TEXT CHECK(client_resolution IS NULL OR client_resolution IN ('MATCHED_ACCOUNT_KEY','MISSING_CLIENT','UNRESOLVED_CLIENT','MULTIPLE_CLIENTS','LEGACY_UNVERIFIED'));
-- statement-boundary
ALTER TABLE coe_workbooks ADD COLUMN identity_version TEXT;
-- statement-boundary
ALTER TABLE coe_workbooks ADD COLUMN recorded_at_utc TEXT;
-- statement-boundary
UPDATE coe_workbooks AS w SET (requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc)=(SELECT requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc FROM coe_workbook_identity_links l WHERE l.workbook_id=w.workbook_id) WHERE EXISTS(SELECT 1 FROM coe_workbook_identity_links l WHERE l.workbook_id=w.workbook_id);
-- statement-boundary
INSERT INTO __cleaner_ops_merge_guard SELECT CASE WHEN (SELECT count(*) FROM coe_workbooks WHERE recorded_at_utc IS NOT NULL)=(SELECT count(*) FROM coe_workbook_identity_links) AND NOT EXISTS(SELECT 1 FROM coe_workbook_identity_links l LEFT JOIN coe_workbooks w USING(workbook_id) WHERE w.workbook_id IS NULL OR w.requester_slack_member_id IS NOT l.requester_slack_member_id OR w.requester_user_id IS NOT l.requester_user_id OR w.client_account_key IS NOT l.client_account_key OR w.client_id IS NOT l.client_id OR w.owner_resolution IS NOT l.owner_resolution OR w.client_resolution IS NOT l.client_resolution OR w.identity_version IS NOT l.identity_version OR w.recorded_at_utc IS NOT l.recorded_at_utc) THEN 1 ELSE 0 END;
-- statement-boundary
DROP VIEW v_coe_workbook_identity_status;
-- statement-boundary
DROP TRIGGER trg_coe_workbook_identity_no_update;
-- statement-boundary
DROP TRIGGER trg_coe_workbook_identity_no_delete;
-- statement-boundary
DROP TABLE coe_workbook_identity_links;
-- statement-boundary
CREATE VIEW coe_workbook_identity_links AS SELECT workbook_id,requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc FROM coe_workbooks WHERE recorded_at_utc IS NOT NULL;
-- statement-boundary
CREATE TRIGGER trg_workbook_identity_validate_insert BEFORE INSERT ON coe_workbooks WHEN (NEW.recorded_at_utc IS NULL AND (NEW.requester_slack_member_id IS NOT NULL OR NEW.requester_user_id IS NOT NULL OR NEW.client_account_key IS NOT NULL OR NEW.client_id IS NOT NULL OR NEW.owner_resolution IS NOT NULL OR NEW.client_resolution IS NOT NULL OR NEW.identity_version IS NOT NULL)) OR (NEW.recorded_at_utc IS NOT NULL AND (NEW.requester_slack_member_id IS NULL OR NEW.owner_resolution IS NULL OR NEW.client_resolution IS NULL OR NEW.identity_version IS NULL)) BEGIN SELECT RAISE(ABORT,'Incomplete workbook identity snapshot'); END;
-- statement-boundary
CREATE TRIGGER trg_workbook_identity_validate_update BEFORE UPDATE OF requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc ON coe_workbooks WHEN (NEW.recorded_at_utc IS NULL AND (NEW.requester_slack_member_id IS NOT NULL OR NEW.requester_user_id IS NOT NULL OR NEW.client_account_key IS NOT NULL OR NEW.client_id IS NOT NULL OR NEW.owner_resolution IS NOT NULL OR NEW.client_resolution IS NOT NULL OR NEW.identity_version IS NOT NULL)) OR (NEW.recorded_at_utc IS NOT NULL AND (NEW.requester_slack_member_id IS NULL OR NEW.owner_resolution IS NULL OR NEW.client_resolution IS NULL OR NEW.identity_version IS NULL)) BEGIN SELECT RAISE(ABORT,'Incomplete workbook identity snapshot'); END;
-- statement-boundary
CREATE TRIGGER trg_workbook_identity_immutable BEFORE UPDATE OF requester_slack_member_id,requester_user_id,client_account_key,client_id,owner_resolution,client_resolution,identity_version,recorded_at_utc ON coe_workbooks WHEN OLD.recorded_at_utc IS NOT NULL AND (NEW.requester_slack_member_id IS NOT OLD.requester_slack_member_id OR NEW.requester_user_id IS NOT OLD.requester_user_id OR NEW.client_account_key IS NOT OLD.client_account_key OR NEW.client_id IS NOT OLD.client_id OR NEW.owner_resolution IS NOT OLD.owner_resolution OR NEW.client_resolution IS NOT OLD.client_resolution OR NEW.identity_version IS NOT OLD.identity_version OR NEW.recorded_at_utc IS NOT OLD.recorded_at_utc) BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot is immutable'); END;
-- statement-boundary
CREATE TRIGGER trg_workbook_identity_no_delete BEFORE DELETE ON coe_workbooks WHEN OLD.recorded_at_utc IS NOT NULL BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot cannot be deleted'); END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_identity_insert INSTEAD OF INSERT ON coe_workbook_identity_links BEGIN SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM coe_workbooks WHERE workbook_id=NEW.workbook_id) THEN RAISE(ABORT,'Workbook does not exist') END; SELECT CASE WHEN NEW.requester_slack_member_id IS NULL OR NEW.owner_resolution IS NULL OR NEW.client_resolution IS NULL OR NEW.owner_resolution NOT IN ('MATCHED_USER_ID','UNRESOLVED_USER_ID','LEGACY_UNVERIFIED') OR NEW.client_resolution NOT IN ('MATCHED_ACCOUNT_KEY','MISSING_CLIENT','UNRESOLVED_CLIENT','MULTIPLE_CLIENTS','LEGACY_UNVERIFIED') THEN RAISE(ABORT,'Invalid workbook identity') END; UPDATE coe_workbooks SET requester_slack_member_id=NEW.requester_slack_member_id,requester_user_id=NEW.requester_user_id,client_account_key=NEW.client_account_key,client_id=NEW.client_id,owner_resolution=NEW.owner_resolution,client_resolution=NEW.client_resolution,identity_version=coalesce(NEW.identity_version,'numeric-id-v1'),recorded_at_utc=coalesce(NEW.recorded_at_utc,strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE workbook_id=NEW.workbook_id AND recorded_at_utc IS NULL; END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_identity_no_update INSTEAD OF UPDATE ON coe_workbook_identity_links BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot is immutable'); END;
-- statement-boundary
CREATE TRIGGER trg_coe_workbook_identity_no_delete INSTEAD OF DELETE ON coe_workbook_identity_links BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot cannot be deleted'); END;
-- statement-boundary
CREATE INDEX idx_coe_workbook_identity_client ON coe_workbooks(client_id);
-- statement-boundary
CREATE INDEX idx_coe_workbook_identity_user ON coe_workbooks(requester_user_id);
-- statement-boundary
CREATE VIEW v_coe_workbook_identity_status AS SELECT w.workbook_id,w.workbook_name,w.workbook_owner,w.stage,w.status,l.requester_user_id,l.client_id,l.client_account_key,coalesce(l.owner_resolution,'LEGACY_UNVERIFIED') AS owner_resolution,coalesce(l.client_resolution,'LEGACY_UNVERIFIED') AS client_resolution FROM coe_workbooks w LEFT JOIN coe_workbook_identity_links l ON l.workbook_id=w.workbook_id;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_client_name TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_assigned_member_id TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_uploaded_by TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_slack_file_id TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_original_filename TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_stored_filename TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_r2_key TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_size_bytes INTEGER CHECK(cv_size_bytes IS NULL OR cv_size_bytes BETWEEN 1 AND 15728640);
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_uploaded_at_utc TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_expires_at_utc TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_notification_channel TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_notification_ts TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_channel_file_id TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_sent_at_utc TEXT;
-- statement-boundary
ALTER TABLE ops_sheet_tracking ADD COLUMN cv_followup_at_utc TEXT;
-- statement-boundary
UPDATE ops_sheet_tracking AS t SET (cv_client_name,cv_assigned_member_id,cv_uploaded_by,cv_slack_file_id,cv_original_filename,cv_stored_filename,cv_r2_key,cv_size_bytes,cv_uploaded_at_utc,cv_expires_at_utc,cv_notification_channel,cv_notification_ts,cv_channel_file_id,cv_sent_at_utc,cv_followup_at_utc)=(SELECT client_name,assigned_member_id,uploaded_by,slack_file_id,original_filename,stored_filename,r2_key,size_bytes,uploaded_at_utc,expires_at_utc,notification_channel,notification_ts,channel_file_id,sent_at_utc,followup_at_utc FROM ops_client_verification_files f WHERE f.workbook_id=t.workbook_id) WHERE EXISTS(SELECT 1 FROM ops_client_verification_files f WHERE f.workbook_id=t.workbook_id);
-- statement-boundary
INSERT INTO __cleaner_ops_merge_guard SELECT CASE WHEN (SELECT count(*) FROM ops_sheet_tracking WHERE cv_slack_file_id IS NOT NULL)=(SELECT count(*) FROM ops_client_verification_files) AND NOT EXISTS(SELECT 1 FROM ops_client_verification_files f LEFT JOIN ops_sheet_tracking t USING(workbook_id) WHERE t.workbook_id IS NULL OR t.cv_client_name IS NOT f.client_name OR t.cv_assigned_member_id IS NOT f.assigned_member_id OR t.cv_uploaded_by IS NOT f.uploaded_by OR t.cv_slack_file_id IS NOT f.slack_file_id OR t.cv_original_filename IS NOT f.original_filename OR t.cv_stored_filename IS NOT f.stored_filename OR t.cv_r2_key IS NOT f.r2_key OR t.cv_size_bytes IS NOT f.size_bytes OR t.cv_uploaded_at_utc IS NOT f.uploaded_at_utc OR t.cv_expires_at_utc IS NOT f.expires_at_utc OR t.cv_notification_channel IS NOT f.notification_channel OR t.cv_notification_ts IS NOT f.notification_ts OR t.cv_channel_file_id IS NOT f.channel_file_id OR t.cv_sent_at_utc IS NOT f.sent_at_utc OR t.cv_followup_at_utc IS NOT f.followup_at_utc) THEN 1 ELSE 0 END;
-- statement-boundary
DROP TABLE ops_client_verification_files;
-- statement-boundary
CREATE VIEW ops_client_verification_files AS SELECT workbook_id,cv_client_name AS client_name,cv_assigned_member_id AS assigned_member_id,cv_uploaded_by AS uploaded_by,cv_slack_file_id AS slack_file_id,cv_original_filename AS original_filename,cv_stored_filename AS stored_filename,cv_r2_key AS r2_key,cv_size_bytes AS size_bytes,cv_uploaded_at_utc AS uploaded_at_utc,cv_expires_at_utc AS expires_at_utc,cv_notification_channel AS notification_channel,cv_notification_ts AS notification_ts,cv_channel_file_id AS channel_file_id,cv_sent_at_utc AS sent_at_utc,cv_followup_at_utc AS followup_at_utc FROM ops_sheet_tracking WHERE cv_slack_file_id IS NOT NULL;
-- statement-boundary
CREATE UNIQUE INDEX idx_cv_file_slack_unique ON ops_sheet_tracking(cv_slack_file_id) WHERE cv_slack_file_id IS NOT NULL;
-- statement-boundary
CREATE UNIQUE INDEX idx_cv_file_r2_unique ON ops_sheet_tracking(cv_r2_key) WHERE cv_r2_key IS NOT NULL;
-- statement-boundary
CREATE INDEX idx_cv_files_client ON ops_sheet_tracking(cv_client_name,cv_uploaded_at_utc);
-- statement-boundary
CREATE INDEX idx_cv_files_expiry ON ops_sheet_tracking(cv_expires_at_utc);
-- statement-boundary
CREATE INDEX idx_cv_files_followup ON ops_sheet_tracking(cv_followup_at_utc);
-- statement-boundary
CREATE TRIGGER trg_cv_metadata_validate_insert BEFORE INSERT ON ops_sheet_tracking WHEN (NEW.cv_slack_file_id IS NULL AND (NEW.cv_client_name IS NOT NULL OR NEW.cv_assigned_member_id IS NOT NULL OR NEW.cv_uploaded_by IS NOT NULL OR NEW.cv_original_filename IS NOT NULL OR NEW.cv_stored_filename IS NOT NULL OR NEW.cv_r2_key IS NOT NULL OR NEW.cv_size_bytes IS NOT NULL OR NEW.cv_uploaded_at_utc IS NOT NULL OR NEW.cv_expires_at_utc IS NOT NULL OR NEW.cv_notification_channel IS NOT NULL OR NEW.cv_notification_ts IS NOT NULL OR NEW.cv_channel_file_id IS NOT NULL OR NEW.cv_sent_at_utc IS NOT NULL OR NEW.cv_followup_at_utc IS NOT NULL)) OR (NEW.cv_slack_file_id IS NOT NULL AND (NEW.cv_client_name IS NULL OR NEW.cv_assigned_member_id IS NULL OR NEW.cv_uploaded_by IS NULL OR NEW.cv_slack_file_id IS NULL OR NEW.cv_original_filename IS NULL OR NEW.cv_stored_filename IS NULL OR NEW.cv_r2_key IS NULL OR NEW.cv_size_bytes IS NULL OR NEW.cv_uploaded_at_utc IS NULL OR NEW.cv_expires_at_utc IS NULL OR (NEW.cv_sent_at_utc IS NULL)!=(NEW.cv_followup_at_utc IS NULL))) BEGIN SELECT RAISE(ABORT,'Invalid verification metadata'); END;
-- statement-boundary
CREATE TRIGGER trg_cv_metadata_validate_update BEFORE UPDATE OF cv_client_name,cv_assigned_member_id,cv_uploaded_by,cv_slack_file_id,cv_original_filename,cv_stored_filename,cv_r2_key,cv_size_bytes,cv_uploaded_at_utc,cv_expires_at_utc,cv_notification_channel,cv_notification_ts,cv_channel_file_id,cv_sent_at_utc,cv_followup_at_utc ON ops_sheet_tracking WHEN (NEW.cv_slack_file_id IS NULL AND (NEW.cv_client_name IS NOT NULL OR NEW.cv_assigned_member_id IS NOT NULL OR NEW.cv_uploaded_by IS NOT NULL OR NEW.cv_original_filename IS NOT NULL OR NEW.cv_stored_filename IS NOT NULL OR NEW.cv_r2_key IS NOT NULL OR NEW.cv_size_bytes IS NOT NULL OR NEW.cv_uploaded_at_utc IS NOT NULL OR NEW.cv_expires_at_utc IS NOT NULL OR NEW.cv_notification_channel IS NOT NULL OR NEW.cv_notification_ts IS NOT NULL OR NEW.cv_channel_file_id IS NOT NULL OR NEW.cv_sent_at_utc IS NOT NULL OR NEW.cv_followup_at_utc IS NOT NULL)) OR (NEW.cv_slack_file_id IS NOT NULL AND (NEW.cv_client_name IS NULL OR NEW.cv_assigned_member_id IS NULL OR NEW.cv_uploaded_by IS NULL OR NEW.cv_slack_file_id IS NULL OR NEW.cv_original_filename IS NULL OR NEW.cv_stored_filename IS NULL OR NEW.cv_r2_key IS NULL OR NEW.cv_size_bytes IS NULL OR NEW.cv_uploaded_at_utc IS NULL OR NEW.cv_expires_at_utc IS NULL OR (NEW.cv_sent_at_utc IS NULL)!=(NEW.cv_followup_at_utc IS NULL))) BEGIN SELECT RAISE(ABORT,'Invalid verification metadata'); END;
-- statement-boundary
CREATE TRIGGER trg_cv_tracking_no_delete BEFORE DELETE ON ops_sheet_tracking WHEN OLD.cv_slack_file_id IS NOT NULL BEGIN SELECT RAISE(ABORT,'Remove verification metadata before deleting tracking'); END;
-- statement-boundary
CREATE TRIGGER trg_cv_files_insert INSTEAD OF INSERT ON ops_client_verification_files BEGIN SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ops_sheet_tracking WHERE workbook_id=NEW.workbook_id AND cv_slack_file_id IS NULL) THEN RAISE(ABORT,'Missing tracking row or duplicate verification record') END; SELECT CASE WHEN NEW.slack_file_id IS NULL THEN RAISE(ABORT,'Missing Slack file ID') END; UPDATE ops_sheet_tracking SET cv_client_name=NEW.client_name,cv_assigned_member_id=NEW.assigned_member_id,cv_uploaded_by=NEW.uploaded_by,cv_slack_file_id=NEW.slack_file_id,cv_original_filename=NEW.original_filename,cv_stored_filename=NEW.stored_filename,cv_r2_key=NEW.r2_key,cv_size_bytes=NEW.size_bytes,cv_uploaded_at_utc=NEW.uploaded_at_utc,cv_expires_at_utc=NEW.expires_at_utc,cv_notification_channel=NEW.notification_channel,cv_notification_ts=NEW.notification_ts,cv_channel_file_id=NEW.channel_file_id,cv_sent_at_utc=NEW.sent_at_utc,cv_followup_at_utc=NEW.followup_at_utc WHERE workbook_id=NEW.workbook_id; END;
-- statement-boundary
CREATE TRIGGER trg_cv_files_update INSTEAD OF UPDATE ON ops_client_verification_files BEGIN SELECT CASE WHEN NEW.workbook_id IS NOT OLD.workbook_id OR NEW.slack_file_id IS NULL THEN RAISE(ABORT,'Invalid verification record key') END; UPDATE ops_sheet_tracking SET cv_client_name=NEW.client_name,cv_assigned_member_id=NEW.assigned_member_id,cv_uploaded_by=NEW.uploaded_by,cv_slack_file_id=NEW.slack_file_id,cv_original_filename=NEW.original_filename,cv_stored_filename=NEW.stored_filename,cv_r2_key=NEW.r2_key,cv_size_bytes=NEW.size_bytes,cv_uploaded_at_utc=NEW.uploaded_at_utc,cv_expires_at_utc=NEW.expires_at_utc,cv_notification_channel=NEW.notification_channel,cv_notification_ts=NEW.notification_ts,cv_channel_file_id=NEW.channel_file_id,cv_sent_at_utc=NEW.sent_at_utc,cv_followup_at_utc=NEW.followup_at_utc WHERE workbook_id=OLD.workbook_id; END;
-- statement-boundary
CREATE TRIGGER trg_cv_files_delete INSTEAD OF DELETE ON ops_client_verification_files BEGIN UPDATE ops_sheet_tracking SET cv_client_name=NULL,cv_assigned_member_id=NULL,cv_uploaded_by=NULL,cv_slack_file_id=NULL,cv_original_filename=NULL,cv_stored_filename=NULL,cv_r2_key=NULL,cv_size_bytes=NULL,cv_uploaded_at_utc=NULL,cv_expires_at_utc=NULL,cv_notification_channel=NULL,cv_notification_ts=NULL,cv_channel_file_id=NULL,cv_sent_at_utc=NULL,cv_followup_at_utc=NULL WHERE workbook_id=OLD.workbook_id; END;
-- statement-boundary
DROP TABLE __cleaner_ops_merge_guard;
