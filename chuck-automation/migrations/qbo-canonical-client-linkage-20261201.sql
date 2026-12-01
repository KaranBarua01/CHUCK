-- Canonical integer Client ID on existing QBO master. Deploy Admin storage compatibility first.
-- Run ALL statements as one atomic D1 batch. Historical backfill preserves original record fields.
CREATE TABLE __qbo_client_guard_20261201(ok INTEGER NOT NULL CHECK(ok=1));
-- statement-boundary
CREATE TABLE __qbo_client_records_before AS SELECT * FROM qbo_records;
-- statement-boundary
CREATE TABLE __qbo_client_activity_before AS SELECT * FROM qbo_activity;
-- statement-boundary
CREATE TABLE __qbo_client_archives_before AS SELECT * FROM qbo_admin_archives;
-- statement-boundary
CREATE TABLE __qbo_client_audit_before AS SELECT * FROM qbo_admin_action_audit;
-- statement-boundary
CREATE TABLE __qbo_client_evidence_before AS SELECT * FROM v_canonical_qbo_evidence;
-- statement-boundary
INSERT INTO __qbo_client_guard_20261201 SELECT CASE WHEN (SELECT count(*) FROM __qbo_client_records_before)=(SELECT count(*) FROM __qbo_client_evidence_before) AND (SELECT count(*) FROM __qbo_client_evidence_before)=(SELECT count(DISTINCT response_id) FROM __qbo_client_evidence_before) AND NOT EXISTS(SELECT 1 FROM __qbo_client_evidence_before e LEFT JOIN client_registry c USING(client_id) WHERE e.client_id IS NOT NULL AND (c.client_id IS NULL OR length(trim(coalesce(e.source_account,'')))=0 OR e.client_evidence NOT IN ('CURRENT_ACCOUNT_KEY_ONLY','HUMAN_APPROVED_ALIAS','INTAKE_RECORDED_CLIENT'))) THEN 1 ELSE 0 END;
-- statement-boundary
ALTER TABLE qbo_records ADD COLUMN client_id INTEGER REFERENCES client_registry(client_id) ON DELETE RESTRICT CHECK(client_id IS NULL OR (typeof(client_id)='integer' AND client_id BETWEEN 1 AND 9007199254740991));
-- statement-boundary
ALTER TABLE qbo_records ADD COLUMN client_identity_account_key TEXT CHECK(client_identity_account_key IS NULL OR (length(client_identity_account_key)>0 AND client_identity_account_key=lower(trim(client_identity_account_key))));
-- statement-boundary
ALTER TABLE qbo_records ADD COLUMN client_identity_evidence TEXT CHECK((client_id IS NULL AND client_identity_account_key IS NULL AND client_identity_evidence IS NULL) OR (client_id IS NOT NULL AND client_identity_account_key IS NOT NULL AND client_identity_evidence IS NOT NULL AND client_identity_evidence IN ('BACKFILL_CURRENT_ACCOUNT_KEY_ONLY','BACKFILL_HUMAN_APPROVED_ALIAS','BACKFILL_INTAKE_RECORDED_CLIENT','CAPTURE_CURRENT_ACCOUNT_KEY_ONLY','CAPTURE_HUMAN_APPROVED_ALIAS','CAPTURE_INTAKE_RECORDED_CLIENT','RESTORE_CURRENT_ACCOUNT_KEY_ONLY','RESTORE_HUMAN_APPROVED_ALIAS','RESTORE_INTAKE_RECORDED_CLIENT','CORRECTION_CURRENT_ACCOUNT_KEY_ONLY','CORRECTION_HUMAN_APPROVED_ALIAS','CORRECTION_INTAKE_RECORDED_CLIENT','ALIAS_CURRENT_ACCOUNT_KEY_ONLY','ALIAS_HUMAN_APPROVED_ALIAS','ALIAS_INTAKE_RECORDED_CLIENT')));
-- statement-boundary
UPDATE qbo_records AS q SET client_id=e.client_id,client_identity_account_key=lower(trim(e.source_account)),client_identity_evidence='BACKFILL_'||e.client_evidence FROM __qbo_client_evidence_before e WHERE e.response_id=q.id AND e.client_id IS NOT NULL;
-- statement-boundary
CREATE INDEX idx_qbo_records_client_id ON qbo_records(client_id,achievement_date);
-- statement-boundary
DROP VIEW v_canonical_qbo_evidence_v3;
-- statement-boundary
DROP VIEW v_canonical_qbo_evidence;
-- statement-boundary
CREATE VIEW v_canonical_qbo_evidence AS
WITH intake AS (
  SELECT response_id,COUNT(*) AS n,MIN(client_id) AS client_id,
         MIN(sdr_user_id) AS sdr_user_id
  FROM qbo_legacy_identity_evidence_v1 GROUP BY response_id
), email_matches AS (
  SELECT lower(trim(employee_email)) normalized_email,
         COUNT(*) n,MIN(user_id) AS candidate_user_id
  FROM user_registry
  WHERE length(trim(coalesce(employee_email,'')))>0
    AND operational_active=1 AND primary_role_code='SDR'
  GROUP BY lower(trim(employee_email))
)
SELECT q.id response_id,q.record_type,q.account source_account,
       q.email source_email,
       CASE WHEN i.n=1 THEN i.client_id WHEN q.client_id IS NOT NULL AND q.client_identity_account_key=lower(trim(q.account)) THEN q.client_id ELSE a.client_id END client_id,
       CASE WHEN i.n=1 THEN i.sdr_user_id ELSE NULL END
         historically_recorded_sdr_user_id,
       CASE WHEN e.n=1 THEN e.candidate_user_id ELSE NULL END
         current_email_candidate_user_id,
       CASE WHEN i.n>1 THEN 'DUPLICATE_INTAKE_REFERENCE'
            WHEN i.n=1 AND i.client_id IS NOT NULL THEN 'INTAKE_RECORDED_CLIENT'
            WHEN q.client_id IS NOT NULL AND q.client_identity_account_key=lower(trim(q.account)) THEN substr(q.client_identity_evidence,instr(q.client_identity_evidence,'_')+1)
            WHEN length(trim(coalesce(q.account,'')))=0 THEN 'MISSING_SOURCE_ACCOUNT'
            WHEN a.normalized_key IS NULL THEN 'UNRESOLVED_SOURCE_ACCOUNT'
            WHEN a.client_id IS NULL THEN 'AMBIGUOUS_SOURCE_ACCOUNT'
            WHEN a.source='HUMAN_APPROVED_ALIAS' THEN 'HUMAN_APPROVED_ALIAS'
            ELSE 'CURRENT_ACCOUNT_KEY_ONLY' END client_evidence,
       CASE WHEN i.n>1 THEN 'DUPLICATE_INTAKE_REFERENCE'
            WHEN i.n=1 AND i.sdr_user_id IS NOT NULL THEN 'INTAKE_RECORDED_SDR'
            WHEN length(trim(coalesce(q.email,'')))=0 THEN 'MISSING_SOURCE_EMAIL'
            WHEN e.n IS NULL THEN 'UNRESOLVED_CURRENT_EMAIL'
            WHEN e.n>1 THEN 'AMBIGUOUS_CURRENT_EMAIL'
            ELSE 'CURRENT_EMAIL_CANDIDATE_ONLY' END sdr_evidence
FROM qbo_records q
LEFT JOIN intake i ON i.response_id=q.id
LEFT JOIN v_identity_account_key_evidence a
  ON a.normalized_key=lower(trim(q.account))
LEFT JOIN email_matches e
  ON e.normalized_email=lower(trim(q.email));
-- statement-boundary
CREATE VIEW v_canonical_qbo_evidence_v3 AS SELECT * FROM v_canonical_qbo_evidence;
-- statement-boundary
CREATE TRIGGER trg_qbo_client_identity_capture AFTER INSERT ON qbo_records WHEN NEW.client_id IS NULL BEGIN UPDATE qbo_records SET (client_id,client_identity_account_key,client_identity_evidence)=(SELECT e.client_id,lower(trim(qbo_records.account)),(CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_archives WHERE record_id=NEW.id) THEN 'RESTORE' ELSE 'CAPTURE' END)||'_'||e.client_evidence FROM v_canonical_qbo_evidence e JOIN client_registry c ON c.client_id=e.client_id WHERE e.response_id=qbo_records.id AND e.client_id IS NOT NULL AND length(trim(coalesce(qbo_records.account,'')))>0 AND e.client_evidence IN ('CURRENT_ACCOUNT_KEY_ONLY','HUMAN_APPROVED_ALIAS','INTAKE_RECORDED_CLIENT')) WHERE id=NEW.id AND client_id IS NULL AND EXISTS(SELECT 1 FROM v_canonical_qbo_evidence e WHERE e.response_id=qbo_records.id AND e.client_id IS NOT NULL AND length(trim(coalesce(qbo_records.account,'')))>0 AND e.client_evidence IN ('CURRENT_ACCOUNT_KEY_ONLY','HUMAN_APPROVED_ALIAS','INTAKE_RECORDED_CLIENT')); END;
-- statement-boundary
CREATE TRIGGER trg_qbo_client_identity_account_correction AFTER UPDATE OF account ON qbo_records WHEN lower(trim(coalesce(NEW.account,''))) IS NOT lower(trim(coalesce(OLD.account,''))) BEGIN UPDATE qbo_records SET (client_id,client_identity_account_key,client_identity_evidence)=(SELECT e.client_id,lower(trim(qbo_records.account)),('CORRECTION')||'_'||e.client_evidence FROM v_canonical_qbo_evidence e JOIN client_registry c ON c.client_id=e.client_id WHERE e.response_id=qbo_records.id AND e.client_id IS NOT NULL AND length(trim(coalesce(qbo_records.account,'')))>0 AND e.client_evidence IN ('CURRENT_ACCOUNT_KEY_ONLY','HUMAN_APPROVED_ALIAS','INTAKE_RECORDED_CLIENT')) WHERE id=NEW.id; END;
-- statement-boundary
CREATE TRIGGER trg_qbo_client_identity_stable BEFORE UPDATE OF client_id,client_identity_account_key,client_identity_evidence ON qbo_records WHEN OLD.client_id IS NOT NULL AND OLD.client_identity_account_key=lower(trim(coalesce(NEW.account,''))) AND (NEW.client_id IS NOT OLD.client_id OR NEW.client_identity_account_key IS NOT OLD.client_identity_account_key OR NEW.client_identity_evidence IS NOT OLD.client_identity_evidence) BEGIN SELECT RAISE(ABORT,'QBO client identity is stable until an authorized source-account correction'); END;
-- statement-boundary
CREATE TRIGGER trg_qbo_client_identity_verified_alias AFTER INSERT ON client_verified_aliases BEGIN UPDATE qbo_records SET (client_id,client_identity_account_key,client_identity_evidence)=(SELECT e.client_id,lower(trim(qbo_records.account)),('ALIAS')||'_'||e.client_evidence FROM v_canonical_qbo_evidence e JOIN client_registry c ON c.client_id=e.client_id WHERE e.response_id=qbo_records.id AND e.client_id IS NOT NULL AND length(trim(coalesce(qbo_records.account,'')))>0 AND e.client_evidence IN ('CURRENT_ACCOUNT_KEY_ONLY','HUMAN_APPROVED_ALIAS','INTAKE_RECORDED_CLIENT')) WHERE client_id IS NULL AND lower(trim(account))=NEW.normalized_alias AND EXISTS(SELECT 1 FROM v_canonical_qbo_evidence e WHERE e.response_id=qbo_records.id AND e.client_id=NEW.client_id AND e.client_evidence='HUMAN_APPROVED_ALIAS'); END;
-- statement-boundary
CREATE VIEW v_qbo_client_identity_status AS SELECT q.id AS response_id,q.account AS source_account,q.client_id AS stored_client_id,e.client_id AS effective_client_id,q.client_identity_account_key,q.client_identity_evidence,e.client_evidence,CASE WHEN q.client_id IS NULL AND e.client_id IS NULL THEN 'UNRESOLVED' WHEN q.client_id IS NULL THEN 'RECONCILIATION_REQUIRED' WHEN q.client_id IS NOT e.client_id OR q.client_identity_account_key IS NOT lower(trim(q.account)) THEN 'DRIFT_REVIEW' ELSE 'LINKED' END AS identity_status FROM qbo_records q JOIN v_canonical_qbo_evidence e ON e.response_id=q.id;
-- statement-boundary
INSERT INTO __qbo_client_guard_20261201 SELECT CASE WHEN NOT EXISTS(SELECT "record_type","id","email","booked_date","account","prospect_name","prospect_email","job_title","phone_number","company_name","os_update","source","qbo","actual_date","meeting_time","time_zone","material","volume","commodity_offered","specific_part","urgency","call_summary","call_recording","sdr_rating","atl","team_lead","tl_rating","approved","client_invited","invite_accepted","verdict","event","qt_msop","slack_update","meeting_datetime_ist","meeting_datetime_ct","canonical_status","achievement_date","month_key","week_start","slot_ct","is_approved","is_show","is_no_show","is_cancelled","is_rescheduled","is_confirmed","lead_days","rating_gap","refresh_run_id","updated_at","workflow_submission_id","workflow_submission_key","workflow_source_channel_id","workflow_slack_team_id","workflow_sdr_member_id","workflow_atl_member_id","workflow_tl_member_id","workflow_nonmeeting_events_json","workflow_last_decision_json","workflow_delivery_json","workflow_last_pm_event_json","workflow_last_reschedule_json","workflow_last_identity_json","call_recording_file_id","workflow_qfr_source_schedule_json" FROM qbo_records EXCEPT SELECT "record_type","id","email","booked_date","account","prospect_name","prospect_email","job_title","phone_number","company_name","os_update","source","qbo","actual_date","meeting_time","time_zone","material","volume","commodity_offered","specific_part","urgency","call_summary","call_recording","sdr_rating","atl","team_lead","tl_rating","approved","client_invited","invite_accepted","verdict","event","qt_msop","slack_update","meeting_datetime_ist","meeting_datetime_ct","canonical_status","achievement_date","month_key","week_start","slot_ct","is_approved","is_show","is_no_show","is_cancelled","is_rescheduled","is_confirmed","lead_days","rating_gap","refresh_run_id","updated_at","workflow_submission_id","workflow_submission_key","workflow_source_channel_id","workflow_slack_team_id","workflow_sdr_member_id","workflow_atl_member_id","workflow_tl_member_id","workflow_nonmeeting_events_json","workflow_last_decision_json","workflow_delivery_json","workflow_last_pm_event_json","workflow_last_reschedule_json","workflow_last_identity_json","call_recording_file_id","workflow_qfr_source_schedule_json" FROM __qbo_client_records_before) AND NOT EXISTS(SELECT "record_type","id","email","booked_date","account","prospect_name","prospect_email","job_title","phone_number","company_name","os_update","source","qbo","actual_date","meeting_time","time_zone","material","volume","commodity_offered","specific_part","urgency","call_summary","call_recording","sdr_rating","atl","team_lead","tl_rating","approved","client_invited","invite_accepted","verdict","event","qt_msop","slack_update","meeting_datetime_ist","meeting_datetime_ct","canonical_status","achievement_date","month_key","week_start","slot_ct","is_approved","is_show","is_no_show","is_cancelled","is_rescheduled","is_confirmed","lead_days","rating_gap","refresh_run_id","updated_at","workflow_submission_id","workflow_submission_key","workflow_source_channel_id","workflow_slack_team_id","workflow_sdr_member_id","workflow_atl_member_id","workflow_tl_member_id","workflow_nonmeeting_events_json","workflow_last_decision_json","workflow_delivery_json","workflow_last_pm_event_json","workflow_last_reschedule_json","workflow_last_identity_json","call_recording_file_id","workflow_qfr_source_schedule_json" FROM __qbo_client_records_before EXCEPT SELECT "record_type","id","email","booked_date","account","prospect_name","prospect_email","job_title","phone_number","company_name","os_update","source","qbo","actual_date","meeting_time","time_zone","material","volume","commodity_offered","specific_part","urgency","call_summary","call_recording","sdr_rating","atl","team_lead","tl_rating","approved","client_invited","invite_accepted","verdict","event","qt_msop","slack_update","meeting_datetime_ist","meeting_datetime_ct","canonical_status","achievement_date","month_key","week_start","slot_ct","is_approved","is_show","is_no_show","is_cancelled","is_rescheduled","is_confirmed","lead_days","rating_gap","refresh_run_id","updated_at","workflow_submission_id","workflow_submission_key","workflow_source_channel_id","workflow_slack_team_id","workflow_sdr_member_id","workflow_atl_member_id","workflow_tl_member_id","workflow_nonmeeting_events_json","workflow_last_decision_json","workflow_delivery_json","workflow_last_pm_event_json","workflow_last_reschedule_json","workflow_last_identity_json","call_recording_file_id","workflow_qfr_source_schedule_json" FROM qbo_records) AND (SELECT count(*) FROM qbo_records)=(SELECT count(*) FROM __qbo_client_records_before) THEN 1 ELSE 0 END;
-- statement-boundary
INSERT INTO __qbo_client_guard_20261201 SELECT CASE WHEN NOT EXISTS(SELECT * FROM qbo_activity EXCEPT SELECT * FROM __qbo_client_activity_before) AND NOT EXISTS(SELECT * FROM __qbo_client_activity_before EXCEPT SELECT * FROM qbo_activity) AND (SELECT count(*) FROM qbo_activity)=(SELECT count(*) FROM __qbo_client_activity_before) THEN 1 ELSE 0 END;
-- statement-boundary
INSERT INTO __qbo_client_guard_20261201 SELECT CASE WHEN NOT EXISTS(SELECT * FROM qbo_admin_archives EXCEPT SELECT * FROM __qbo_client_archives_before) AND NOT EXISTS(SELECT * FROM __qbo_client_archives_before EXCEPT SELECT * FROM qbo_admin_archives) AND (SELECT count(*) FROM qbo_admin_archives)=(SELECT count(*) FROM __qbo_client_archives_before) THEN 1 ELSE 0 END;
-- statement-boundary
INSERT INTO __qbo_client_guard_20261201 SELECT CASE WHEN NOT EXISTS(SELECT * FROM qbo_admin_action_audit EXCEPT SELECT * FROM __qbo_client_audit_before) AND NOT EXISTS(SELECT * FROM __qbo_client_audit_before EXCEPT SELECT * FROM qbo_admin_action_audit) AND (SELECT count(*) FROM qbo_admin_action_audit)=(SELECT count(*) FROM __qbo_client_audit_before) THEN 1 ELSE 0 END;
-- statement-boundary
INSERT INTO __qbo_client_guard_20261201 SELECT CASE WHEN NOT EXISTS(SELECT * FROM v_canonical_qbo_evidence EXCEPT SELECT * FROM __qbo_client_evidence_before) AND NOT EXISTS(SELECT * FROM __qbo_client_evidence_before EXCEPT SELECT * FROM v_canonical_qbo_evidence) AND (SELECT count(*) FROM v_canonical_qbo_evidence)=(SELECT count(*) FROM __qbo_client_evidence_before) THEN 1 ELSE 0 END;
-- statement-boundary
INSERT INTO __qbo_client_guard_20261201 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM qbo_records q JOIN __qbo_client_evidence_before e ON e.response_id=q.id WHERE q.client_id IS NOT e.client_id OR (e.client_id IS NOT NULL AND q.client_identity_evidence IS NOT ('BACKFILL_'||e.client_evidence))) AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check('qbo_records')) THEN 1 ELSE 0 END;
-- statement-boundary
DROP TABLE __qbo_client_records_before;
-- statement-boundary
DROP TABLE __qbo_client_activity_before;
-- statement-boundary
DROP TABLE __qbo_client_archives_before;
-- statement-boundary
DROP TABLE __qbo_client_audit_before;
-- statement-boundary
DROP TABLE __qbo_client_evidence_before;
-- statement-boundary
DROP TABLE __qbo_client_guard_20261201;
