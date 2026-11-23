-- CHUCK QBO retirement: independent, frozen lossless D1 audit source.
-- Intended as an audit table, NOT a third authoritative QBO business table.
-- Requires exact R2 row+field parity, all eight source tables unchanged and D1 bookmark.
-- No production table is deleted by this migration.
CREATE TABLE IF NOT EXISTS chuck_qbo_retirement_audit_evidence_v1 (
 source_table TEXT NOT NULL,
 source_key TEXT NOT NULL,
 row_json TEXT NOT NULL CHECK(json_valid(row_json)),
 captured_at_utc TEXT NOT NULL,
 capture_policy TEXT NOT NULL DEFAULT 'FROZEN_SOURCE_ROWS_20261123',
 PRIMARY KEY(source_table,source_key)
) WITHOUT ROWID;

INSERT INTO chuck_qbo_retirement_audit_evidence_v1 (source_table,source_key,row_json,captured_at_utc)
 SELECT 'qbo_intake_submissions',CAST("submission_id" AS TEXT),json_patch(json_object('submission_id',"submission_id",'response_id',"response_id",'submission_key',"submission_key",'external_qfr_rid',"external_qfr_rid",'slack_team_id',"slack_team_id",'source_channel_id',"source_channel_id",'sdr_member_id',"sdr_member_id",'atl_member_id',"atl_member_id",'tl_member_id',"tl_member_id",'account',"account",'qbo_type',"qbo_type",'company_name',"company_name",'prospect_name',"prospect_name",'prospect_email',"prospect_email",'job_title',"job_title",'phone_number',"phone_number",'booked_date',"booked_date",'actual_date',"actual_date"),json_object('meeting_time',"meeting_time",'time_zone',"time_zone",'material',"material",'volume',"volume",'commodity_offered',"commodity_offered",'specific_part',"specific_part",'urgency',"urgency",'call_summary',"call_summary",'call_recording_file_id',"call_recording_file_id",'sdr_rating',"sdr_rating",'approval_status',"approval_status",'created_at',"created_at",'updated_at',"updated_at",'source',"source",'os_update',"os_update",'call_recording_url',"call_recording_url")),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM qbo_intake_submissions;

INSERT INTO chuck_qbo_retirement_audit_evidence_v1 (source_table,source_key,row_json,captured_at_utc)
 SELECT 'qbo_intake_events',CAST("event_id" AS TEXT),json_object('event_id',"event_id",'submission_id',"submission_id",'event_type',"event_type",'actor_member_id',"actor_member_id",'happened_at',"happened_at",'details_json',"details_json"),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM qbo_intake_events;

INSERT INTO chuck_qbo_retirement_audit_evidence_v1 (source_table,source_key,row_json,captured_at_utc)
 SELECT 'qbo_tracker_test',CAST("id" AS TEXT),json_patch(json_patch(json_object('record_type',"record_type",'id',"id",'email',"email",'booked_date',"booked_date",'account',"account",'prospect_name',"prospect_name",'prospect_email',"prospect_email",'job_title',"job_title",'phone_number',"phone_number",'company_name',"company_name",'os_update',"os_update",'source',"source",'qbo',"qbo",'actual_date',"actual_date",'meeting_time',"meeting_time",'time_zone',"time_zone",'material',"material",'volume',"volume"),json_object('commodity_offered',"commodity_offered",'specific_part',"specific_part",'urgency',"urgency",'call_summary',"call_summary",'call_recording',"call_recording",'sdr_rating',"sdr_rating",'atl',"atl",'team_lead',"team_lead",'tl_rating',"tl_rating",'approved',"approved",'client_invited',"client_invited",'invite_accepted',"invite_accepted",'verdict',"verdict",'event',"event",'qt_msop',"qt_msop",'slack_update',"slack_update",'meeting_datetime_ist',"meeting_datetime_ist",'meeting_datetime_ct',"meeting_datetime_ct")),json_object('canonical_status',"canonical_status",'achievement_date',"achievement_date",'month_key',"month_key",'week_start',"week_start",'slot_ct',"slot_ct",'is_approved',"is_approved",'is_show',"is_show",'is_no_show',"is_no_show",'is_cancelled',"is_cancelled",'is_rescheduled',"is_rescheduled",'is_confirmed',"is_confirmed",'lead_days',"lead_days",'rating_gap',"rating_gap",'refresh_run_id',"refresh_run_id",'updated_at',"updated_at")),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM qbo_tracker_test;

INSERT INTO chuck_qbo_retirement_audit_evidence_v1 (source_table,source_key,row_json,captured_at_utc)
 SELECT 'chuck_meeting_ops_stage',CAST("meeting_id" AS TEXT),json_object('meeting_id',"meeting_id",'source_system',"source_system",'ops_owner_member_id',"ops_owner_member_id",'workflow_status',"workflow_status",'confirmation_status',"confirmation_status",'outcome_review_status',"outcome_review_status",'proposed_outcome',"proposed_outcome",'last_contact_at_utc',"last_contact_at_utc",'next_action',"next_action",'next_action_due_at_utc',"next_action_due_at_utc",'notes',"notes",'source_seen_updated_at_utc',"source_seen_updated_at_utc",'created_at_utc',"created_at_utc",'updated_at_utc',"updated_at_utc",'version',"version"),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM chuck_meeting_ops_stage;

INSERT INTO chuck_qbo_retirement_audit_evidence_v1 (source_table,source_key,row_json,captured_at_utc)
 SELECT 'chuck_meeting_ops_events',CAST("event_id" AS TEXT),json_object('event_id',"event_id",'meeting_id',"meeting_id",'source_system',"source_system",'event_type',"event_type",'event_status',"event_status",'actor_member_id',"actor_member_id",'source_name',"source_name",'source_event_id',"source_event_id",'related_task_id',"related_task_id",'old_value_json',"old_value_json",'new_value_json',"new_value_json",'previous_meeting_date_ct',"previous_meeting_date_ct",'new_meeting_date_ct',"new_meeting_date_ct",'happened_at_utc',"happened_at_utc",'idempotency_key',"idempotency_key",'notes',"notes"),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM chuck_meeting_ops_events;

INSERT INTO chuck_qbo_retirement_audit_evidence_v1 (source_table,source_key,row_json,captured_at_utc)
 SELECT 'chuck_meeting_ops_followups',CAST("task_id" AS TEXT),json_patch(json_object('task_id',"task_id",'meeting_id',"meeting_id",'contact_target',"contact_target",'contact_method',"contact_method",'assigned_member_id',"assigned_member_id",'due_at_utc',"due_at_utc",'task_status',"task_status",'call_result',"call_result",'completed_at_utc',"completed_at_utc",'completed_by_member_id',"completed_by_member_id",'notes',"notes",'created_at_utc',"created_at_utc",'updated_at_utc',"updated_at_utc",'followup_stage',"followup_stage",'schedule_key',"schedule_key",'reminder_status',"reminder_status",'reminder_attempts',"reminder_attempts",'reminder_claimed_at_utc',"reminder_claimed_at_utc"),json_object('reminder_sent_at_utc',"reminder_sent_at_utc",'team_message_status',"team_message_status",'team_message_attempts',"team_message_attempts",'team_message_ts',"team_message_ts")),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM chuck_meeting_ops_followups;

INSERT INTO chuck_qbo_retirement_audit_evidence_v1 (source_table,source_key,row_json,captured_at_utc)
 SELECT 'meeting_outcome_ledger',CAST("event_id" AS TEXT),json_object('event_id',"event_id",'response_id',"response_id",'source_system',"source_system",'attempt_key',"attempt_key",'source_event_id',"source_event_id",'event_kind',"event_kind",'prospect_showed',"prospect_showed",'client_showed',"client_showed",'verdict',"verdict",'ops_rating',"ops_rating",'notes',"notes",'recorded_by_member_id',"recorded_by_member_id",'recorded_at_utc',"recorded_at_utc",'previous_event_id',"previous_event_id",'meeting_date_snapshot',"meeting_date_snapshot",'meeting_time_snapshot',"meeting_time_snapshot",'time_zone_snapshot',"time_zone_snapshot",'evidence_ref',"evidence_ref"),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM meeting_outcome_ledger;

INSERT INTO chuck_qbo_retirement_audit_evidence_v1 (source_table,source_key,row_json,captured_at_utc)
 SELECT 'qbo_rid_sequence',CAST("series" AS TEXT),json_object('series',"series",'next_number',"next_number",'updated_at',"updated_at"),strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM qbo_rid_sequence;

CREATE TRIGGER IF NOT EXISTS trg_chuck_qbo_retirement_audit_no_update
 BEFORE UPDATE ON chuck_qbo_retirement_audit_evidence_v1
 BEGIN SELECT RAISE(ABORT,'frozen_qbo_retirement_evidence'); END;

CREATE TRIGGER IF NOT EXISTS trg_chuck_qbo_retirement_audit_no_delete
 BEFORE DELETE ON chuck_qbo_retirement_audit_evidence_v1
 BEGIN SELECT RAISE(ABORT,'frozen_qbo_retirement_evidence'); END;

CREATE TRIGGER IF NOT EXISTS trg_chuck_qbo_retirement_audit_no_insert
 BEFORE INSERT ON chuck_qbo_retirement_audit_evidence_v1
 BEGIN SELECT RAISE(ABORT,'frozen_qbo_retirement_evidence'); END;
