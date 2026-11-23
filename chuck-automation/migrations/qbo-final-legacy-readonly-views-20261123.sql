-- LEGACY QBO NAMES: READ-ONLY AUDIT VIEWS, NOT PHYSICAL BUSINESS TABLES.
-- Execute directly after 8 DROP TABLE statements within one D1 transaction.
-- No INSTEAD OF triggers: all INSERT, UPDATE and DELETE attempts MUST fail.
-- The sole source is the immutable 654-row forensic audit snapshot.
-- For new QBO actions, qbo_records and qbo_activity are authoritative.
-- This preserves historical SELECT compatibility while banning legacy writes.
CREATE VIEW "qbo_intake_submissions" AS
SELECT json_extract(row_json,'$.submission_id') AS "submission_id",
  json_extract(row_json,'$.response_id') AS "response_id",
  json_extract(row_json,'$.submission_key') AS "submission_key",
  json_extract(row_json,'$.external_qfr_rid') AS "external_qfr_rid",
  json_extract(row_json,'$.slack_team_id') AS "slack_team_id",
  json_extract(row_json,'$.source_channel_id') AS "source_channel_id",
  json_extract(row_json,'$.sdr_member_id') AS "sdr_member_id",
  json_extract(row_json,'$.atl_member_id') AS "atl_member_id",
  json_extract(row_json,'$.tl_member_id') AS "tl_member_id",
  json_extract(row_json,'$.account') AS "account",
  json_extract(row_json,'$.qbo_type') AS "qbo_type",
  json_extract(row_json,'$.company_name') AS "company_name",
  json_extract(row_json,'$.prospect_name') AS "prospect_name",
  json_extract(row_json,'$.prospect_email') AS "prospect_email",
  json_extract(row_json,'$.job_title') AS "job_title",
  json_extract(row_json,'$.phone_number') AS "phone_number",
  json_extract(row_json,'$.booked_date') AS "booked_date",
  json_extract(row_json,'$.actual_date') AS "actual_date",
  json_extract(row_json,'$.meeting_time') AS "meeting_time",
  json_extract(row_json,'$.time_zone') AS "time_zone",
  json_extract(row_json,'$.material') AS "material",
  json_extract(row_json,'$.volume') AS "volume",
  json_extract(row_json,'$.commodity_offered') AS "commodity_offered",
  json_extract(row_json,'$.specific_part') AS "specific_part",
  json_extract(row_json,'$.urgency') AS "urgency",
  json_extract(row_json,'$.call_summary') AS "call_summary",
  json_extract(row_json,'$.call_recording_file_id') AS "call_recording_file_id",
  json_extract(row_json,'$.sdr_rating') AS "sdr_rating",
  json_extract(row_json,'$.approval_status') AS "approval_status",
  json_extract(row_json,'$.created_at') AS "created_at",
  json_extract(row_json,'$.updated_at') AS "updated_at",
  json_extract(row_json,'$.source') AS "source",
  json_extract(row_json,'$.os_update') AS "os_update",
  json_extract(row_json,'$.call_recording_url') AS "call_recording_url"
FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='qbo_intake_submissions';

CREATE VIEW "qbo_intake_events" AS
SELECT json_extract(row_json,'$.event_id') AS "event_id",
  json_extract(row_json,'$.submission_id') AS "submission_id",
  json_extract(row_json,'$.event_type') AS "event_type",
  json_extract(row_json,'$.actor_member_id') AS "actor_member_id",
  json_extract(row_json,'$.happened_at') AS "happened_at",
  json_extract(row_json,'$.details_json') AS "details_json"
FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='qbo_intake_events';

CREATE VIEW "qbo_tracker_test" AS
SELECT json_extract(row_json,'$.record_type') AS "record_type",
  json_extract(row_json,'$.id') AS "id",
  json_extract(row_json,'$.email') AS "email",
  json_extract(row_json,'$.booked_date') AS "booked_date",
  json_extract(row_json,'$.account') AS "account",
  json_extract(row_json,'$.prospect_name') AS "prospect_name",
  json_extract(row_json,'$.prospect_email') AS "prospect_email",
  json_extract(row_json,'$.job_title') AS "job_title",
  json_extract(row_json,'$.phone_number') AS "phone_number",
  json_extract(row_json,'$.company_name') AS "company_name",
  json_extract(row_json,'$.os_update') AS "os_update",
  json_extract(row_json,'$.source') AS "source",
  json_extract(row_json,'$.qbo') AS "qbo",
  json_extract(row_json,'$.actual_date') AS "actual_date",
  json_extract(row_json,'$.meeting_time') AS "meeting_time",
  json_extract(row_json,'$.time_zone') AS "time_zone",
  json_extract(row_json,'$.material') AS "material",
  json_extract(row_json,'$.volume') AS "volume",
  json_extract(row_json,'$.commodity_offered') AS "commodity_offered",
  json_extract(row_json,'$.specific_part') AS "specific_part",
  json_extract(row_json,'$.urgency') AS "urgency",
  json_extract(row_json,'$.call_summary') AS "call_summary",
  json_extract(row_json,'$.call_recording') AS "call_recording",
  json_extract(row_json,'$.sdr_rating') AS "sdr_rating",
  json_extract(row_json,'$.atl') AS "atl",
  json_extract(row_json,'$.team_lead') AS "team_lead",
  json_extract(row_json,'$.tl_rating') AS "tl_rating",
  json_extract(row_json,'$.approved') AS "approved",
  json_extract(row_json,'$.client_invited') AS "client_invited",
  json_extract(row_json,'$.invite_accepted') AS "invite_accepted",
  json_extract(row_json,'$.verdict') AS "verdict",
  json_extract(row_json,'$.event') AS "event",
  json_extract(row_json,'$.qt_msop') AS "qt_msop",
  json_extract(row_json,'$.slack_update') AS "slack_update",
  json_extract(row_json,'$.meeting_datetime_ist') AS "meeting_datetime_ist",
  json_extract(row_json,'$.meeting_datetime_ct') AS "meeting_datetime_ct",
  json_extract(row_json,'$.canonical_status') AS "canonical_status",
  json_extract(row_json,'$.achievement_date') AS "achievement_date",
  json_extract(row_json,'$.month_key') AS "month_key",
  json_extract(row_json,'$.week_start') AS "week_start",
  json_extract(row_json,'$.slot_ct') AS "slot_ct",
  json_extract(row_json,'$.is_approved') AS "is_approved",
  json_extract(row_json,'$.is_show') AS "is_show",
  json_extract(row_json,'$.is_no_show') AS "is_no_show",
  json_extract(row_json,'$.is_cancelled') AS "is_cancelled",
  json_extract(row_json,'$.is_rescheduled') AS "is_rescheduled",
  json_extract(row_json,'$.is_confirmed') AS "is_confirmed",
  json_extract(row_json,'$.lead_days') AS "lead_days",
  json_extract(row_json,'$.rating_gap') AS "rating_gap",
  json_extract(row_json,'$.refresh_run_id') AS "refresh_run_id",
  json_extract(row_json,'$.updated_at') AS "updated_at"
FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='qbo_tracker_test';

CREATE VIEW "chuck_meeting_ops_stage" AS
SELECT json_extract(row_json,'$.meeting_id') AS "meeting_id",
  json_extract(row_json,'$.source_system') AS "source_system",
  json_extract(row_json,'$.ops_owner_member_id') AS "ops_owner_member_id",
  json_extract(row_json,'$.workflow_status') AS "workflow_status",
  json_extract(row_json,'$.confirmation_status') AS "confirmation_status",
  json_extract(row_json,'$.outcome_review_status') AS "outcome_review_status",
  json_extract(row_json,'$.proposed_outcome') AS "proposed_outcome",
  json_extract(row_json,'$.last_contact_at_utc') AS "last_contact_at_utc",
  json_extract(row_json,'$.next_action') AS "next_action",
  json_extract(row_json,'$.next_action_due_at_utc') AS "next_action_due_at_utc",
  json_extract(row_json,'$.notes') AS "notes",
  json_extract(row_json,'$.source_seen_updated_at_utc') AS "source_seen_updated_at_utc",
  json_extract(row_json,'$.created_at_utc') AS "created_at_utc",
  json_extract(row_json,'$.updated_at_utc') AS "updated_at_utc",
  json_extract(row_json,'$.version') AS "version"
FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='chuck_meeting_ops_stage';

CREATE VIEW "chuck_meeting_ops_events" AS
SELECT json_extract(row_json,'$.event_id') AS "event_id",
  json_extract(row_json,'$.meeting_id') AS "meeting_id",
  json_extract(row_json,'$.source_system') AS "source_system",
  json_extract(row_json,'$.event_type') AS "event_type",
  json_extract(row_json,'$.event_status') AS "event_status",
  json_extract(row_json,'$.actor_member_id') AS "actor_member_id",
  json_extract(row_json,'$.source_name') AS "source_name",
  json_extract(row_json,'$.source_event_id') AS "source_event_id",
  json_extract(row_json,'$.related_task_id') AS "related_task_id",
  json_extract(row_json,'$.old_value_json') AS "old_value_json",
  json_extract(row_json,'$.new_value_json') AS "new_value_json",
  json_extract(row_json,'$.previous_meeting_date_ct') AS "previous_meeting_date_ct",
  json_extract(row_json,'$.new_meeting_date_ct') AS "new_meeting_date_ct",
  json_extract(row_json,'$.happened_at_utc') AS "happened_at_utc",
  json_extract(row_json,'$.idempotency_key') AS "idempotency_key",
  json_extract(row_json,'$.notes') AS "notes"
FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='chuck_meeting_ops_events';

CREATE VIEW "chuck_meeting_ops_followups" AS
SELECT json_extract(row_json,'$.task_id') AS "task_id",
  json_extract(row_json,'$.meeting_id') AS "meeting_id",
  json_extract(row_json,'$.contact_target') AS "contact_target",
  json_extract(row_json,'$.contact_method') AS "contact_method",
  json_extract(row_json,'$.assigned_member_id') AS "assigned_member_id",
  json_extract(row_json,'$.due_at_utc') AS "due_at_utc",
  json_extract(row_json,'$.task_status') AS "task_status",
  json_extract(row_json,'$.call_result') AS "call_result",
  json_extract(row_json,'$.completed_at_utc') AS "completed_at_utc",
  json_extract(row_json,'$.completed_by_member_id') AS "completed_by_member_id",
  json_extract(row_json,'$.notes') AS "notes",
  json_extract(row_json,'$.created_at_utc') AS "created_at_utc",
  json_extract(row_json,'$.updated_at_utc') AS "updated_at_utc",
  json_extract(row_json,'$.followup_stage') AS "followup_stage",
  json_extract(row_json,'$.schedule_key') AS "schedule_key",
  json_extract(row_json,'$.reminder_status') AS "reminder_status",
  json_extract(row_json,'$.reminder_attempts') AS "reminder_attempts",
  json_extract(row_json,'$.reminder_claimed_at_utc') AS "reminder_claimed_at_utc",
  json_extract(row_json,'$.reminder_sent_at_utc') AS "reminder_sent_at_utc",
  json_extract(row_json,'$.team_message_status') AS "team_message_status",
  json_extract(row_json,'$.team_message_attempts') AS "team_message_attempts",
  json_extract(row_json,'$.team_message_ts') AS "team_message_ts"
FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='chuck_meeting_ops_followups';

CREATE VIEW "meeting_outcome_ledger" AS
SELECT json_extract(row_json,'$.event_id') AS "event_id",
  json_extract(row_json,'$.response_id') AS "response_id",
  json_extract(row_json,'$.source_system') AS "source_system",
  json_extract(row_json,'$.attempt_key') AS "attempt_key",
  json_extract(row_json,'$.source_event_id') AS "source_event_id",
  json_extract(row_json,'$.event_kind') AS "event_kind",
  json_extract(row_json,'$.prospect_showed') AS "prospect_showed",
  json_extract(row_json,'$.client_showed') AS "client_showed",
  json_extract(row_json,'$.verdict') AS "verdict",
  json_extract(row_json,'$.ops_rating') AS "ops_rating",
  json_extract(row_json,'$.notes') AS "notes",
  json_extract(row_json,'$.recorded_by_member_id') AS "recorded_by_member_id",
  json_extract(row_json,'$.recorded_at_utc') AS "recorded_at_utc",
  json_extract(row_json,'$.previous_event_id') AS "previous_event_id",
  json_extract(row_json,'$.meeting_date_snapshot') AS "meeting_date_snapshot",
  json_extract(row_json,'$.meeting_time_snapshot') AS "meeting_time_snapshot",
  json_extract(row_json,'$.time_zone_snapshot') AS "time_zone_snapshot",
  json_extract(row_json,'$.evidence_ref') AS "evidence_ref"
FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='meeting_outcome_ledger';

CREATE VIEW "qbo_rid_sequence" AS
SELECT json_extract(row_json,'$.series') AS "series",
  json_extract(row_json,'$.next_number') AS "next_number",
  json_extract(row_json,'$.updated_at') AS "updated_at"
FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='qbo_rid_sequence';
