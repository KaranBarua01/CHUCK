-- Live injcoedb DDL (schema only), read 27 Dec 2026. Test fixture; never run against D1.
CREATE TABLE chuck_report_pilot_runs (report_key TEXT PRIMARY KEY, report_type TEXT NOT NULL CHECK(report_type IN ('qbo','meetings','outcomes')), business_date TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('claim','posting','posted','failed')), created_at_utc TEXT NOT NULL, posted_at_utc TEXT, slack_ts TEXT, error_message TEXT);
--;;
CREATE TABLE "chuck_report_sod_meetings" (
  business_date TEXT NOT NULL,
  meeting_id INTEGER CHECK(typeof("meeting_id")='integer' AND "meeting_id" BETWEEN 1 AND 9007199254740991) NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  meeting_datetime_ct TEXT NOT NULL DEFAULT '',
  meeting_datetime_ist TEXT NOT NULL DEFAULT '',
  sdr_name TEXT NOT NULL DEFAULT '',
  captured_at_utc TEXT NOT NULL,
  PRIMARY KEY (business_date, meeting_id)
);
--;;
CREATE TABLE client_registry (
  client_id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_key TEXT NOT NULL UNIQUE
    CHECK (length(trim(account_key)) > 0 AND account_key = trim(account_key)),
  registration_source TEXT NOT NULL
    CHECK (registration_source IN ('account_team_mapping','verified_onboarding')),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, display_name TEXT, operational_active INTEGER
  CHECK(operational_active IS NULL OR operational_active IN (0,1)), profile_source TEXT, profile_observed_at_utc TEXT, source_updated_at TEXT, source_updated_by_member_id TEXT);
--;;
CREATE TABLE "pm_assignment_dm_outbox" (request_id TEXT PRIMARY KEY,response_id INTEGER CHECK(typeof("response_id")='integer' AND "response_id" BETWEEN 1 AND 9007199254740991) NOT NULL,assigned_pm_member_id TEXT NOT NULL,actor_member_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','SENDING','SENT','FAILED')),attempts INTEGER NOT NULL DEFAULT 0,slack_channel_id TEXT,slack_message_ts TEXT,last_error TEXT,created_at_utc TEXT NOT NULL,updated_at_utc TEXT NOT NULL,sent_at_utc TEXT,CHECK(length(request_id) >= 32),CHECK(length(assigned_pm_member_id) BETWEEN 10 AND 18));
--;;
CREATE TABLE "qbo_activity" (
  response_id INTEGER CHECK(typeof("response_id")='integer' AND "response_id" BETWEEN 1 AND 9007199254740991) PRIMARY KEY NOT NULL,
  qbo_type TEXT NOT NULL CHECK(qbo_type IN ('Meeting','NDA','RFQ')),
  approval_status TEXT NOT NULL DEFAULT 'UNVERIFIED'
    CHECK(approval_status IN ('UNVERIFIED','PENDING','APPROVED','REJECTED')),
  stage1_sdr_booking TEXT,
  stage1_atl_approval TEXT,
  stage1_tl_review TEXT,
  stage1_sdr_scheduling TEXT,
  stage1_reporting TEXT,
  approval_event_id TEXT,
  sdr_followup_1 TEXT,
  sdr_followup_2 TEXT,
  sdr_followup_3 TEXT,
  sdr_followup_4 TEXT,
  sdr_followup_5 TEXT,
  sdr_followup_count INTEGER NOT NULL DEFAULT 0 CHECK(sdr_followup_count BETWEEN 0 AND 5),
  sdr_reschedule_1 TEXT,
  sdr_reschedule_2 TEXT,
  sdr_reschedule_3 TEXT,
  reschedule_count INTEGER NOT NULL DEFAULT 0 CHECK(reschedule_count>=0),
  pm_prospect_showed INTEGER CHECK(pm_prospect_showed IN (0,1) OR pm_prospect_showed IS NULL),
  pm_client_showed INTEGER CHECK(pm_client_showed IN (0,1) OR pm_client_showed IS NULL),
  pm_rating INTEGER CHECK(pm_rating BETWEEN 1 AND 10 OR pm_rating IS NULL),
  pm_notes TEXT,
  pm_update_date_utc TEXT,
  pm_outcome_history TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(pm_outcome_history)),
  pm_attempt_key TEXT,
  pm_actor_member_id TEXT,
  pm_latest_event_id TEXT,
  source_system TEXT NOT NULL DEFAULT 'QBO_RECORDS',
  evidence_status TEXT NOT NULL DEFAULT 'SOURCE_SNAPSHOT',
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
, stage1_sdr_next_followup_due_at_utc TEXT, stage1_sdr_next_followup_owner_member_id TEXT, stage1_sdr_next_followup_approval_event_id TEXT, next_sdr_followup_task_id TEXT, next_sdr_followup_due_at_utc TEXT, next_sdr_followup_status TEXT, next_sdr_followup_owner_member_id TEXT, journey_events_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(journey_events_json)), scheduled_actions_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(scheduled_actions_json)), next_scheduled_action_due_at_utc TEXT, ops_stage_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(ops_stage_json)), assigned_pm_member_id TEXT, invitation_state_json TEXT
  CHECK (invitation_state_json IS NULL OR CASE WHEN json_valid(invitation_state_json) THEN json_type(invitation_state_json)='object' ELSE 0 END), calendar_state_json TEXT
  CHECK (calendar_state_json IS NULL OR CASE WHEN json_valid(calendar_state_json) THEN json_type(calendar_state_json)='object' ELSE 0 END), communication_state_json TEXT
  CHECK (communication_state_json IS NULL OR CASE WHEN json_valid(communication_state_json) THEN json_type(communication_state_json)='object' ELSE 0 END), external_sync_at_utc TEXT);
--;;
CREATE TABLE "qbo_admin_action_audit" (
 event_id TEXT PRIMARY KEY,
 request_id TEXT NOT NULL UNIQUE,
 record_id INTEGER CHECK(typeof("record_id")='integer' AND "record_id" BETWEEN 1 AND 9007199254740991) NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('edit','archive','restore')),
 actor_member_id TEXT NOT NULL,
 reason TEXT NOT NULL,
 before_json TEXT,
 after_json TEXT,
 recorded_at TEXT NOT NULL,
 -- A write is valid only when the immediately preceding canonical DML
 -- changed exactly one row. A CHECK failure aborts the whole D1 batch.
 guard INTEGER NOT NULL CHECK(guard=1)
);
--;;
CREATE TABLE "qbo_admin_archives" (
 record_id INTEGER CHECK(typeof("record_id")='integer' AND "record_id" BETWEEN 1 AND 9007199254740991) PRIMARY KEY,
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)=1),
 archived_at TEXT NOT NULL,
 archived_by TEXT NOT NULL,
 reason TEXT NOT NULL,
 restored_at TEXT,
 restored_by TEXT
);
--;;
CREATE TABLE "qbo_admin_field_overrides" (
 record_id INTEGER CHECK(typeof("record_id")='integer' AND "record_id" BETWEEN 1 AND 9007199254740991) NOT NULL,
 field_name TEXT NOT NULL CHECK(field_name IN ('record_type','email','booked_date','account','prospect_name','prospect_email','job_title','phone_number','company_name','os_update','source','qbo','actual_date','meeting_time','time_zone','material','volume','commodity_offered','specific_part','urgency','call_summary','call_recording','sdr_rating','atl','team_lead','tl_rating','approved','client_invited','invite_accepted','verdict','event','qt_msop','slack_update','meeting_datetime_ist','meeting_datetime_ct','canonical_status','achievement_date','month_key','week_start','slot_ct','is_approved','is_show','is_no_show','is_cancelled','is_rescheduled','is_confirmed','lead_days','rating_gap')),
 value_json TEXT NOT NULL CHECK(json_valid(value_json)=1),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 actor_member_id TEXT NOT NULL,
 reason TEXT NOT NULL,
 modified_at TEXT NOT NULL,
 PRIMARY KEY(record_id,field_name)
);
--;;
CREATE TABLE "qbo_records" (
    record_type TEXT NOT NULL
        CHECK (record_type IN ('Meeting', 'NonMeeting')),

    id INTEGER CHECK(typeof("id")='integer' AND "id" BETWEEN 1 AND 9007199254740991) PRIMARY KEY NOT NULL,

    email TEXT,
    booked_date TEXT,
    account TEXT,
    prospect_name TEXT,
    prospect_email TEXT,
    job_title TEXT,
    phone_number TEXT,
    company_name TEXT,
    os_update TEXT,
    source TEXT,

    qbo TEXT NOT NULL
        CHECK (qbo IN ('Meeting', 'NDA', 'RFQ')),

    actual_date TEXT,
    meeting_time TEXT,
    time_zone TEXT,
    material TEXT,
    volume TEXT,
    commodity_offered TEXT,
    specific_part TEXT,
    urgency TEXT,
    call_summary TEXT,
    call_recording TEXT,

    sdr_rating REAL,
    atl TEXT,
    team_lead TEXT,
    tl_rating REAL,

    approved TEXT,
    client_invited TEXT,
    invite_accepted TEXT,
    verdict TEXT,
    event TEXT,
    qt_msop TEXT,
    slack_update TEXT,

    meeting_datetime_ist TEXT,
    meeting_datetime_ct TEXT,
    canonical_status TEXT,
    achievement_date TEXT,
    month_key TEXT,
    week_start TEXT,
    slot_ct TEXT,

    is_approved INTEGER NOT NULL DEFAULT 0
        CHECK (is_approved IN (0,1)),

    is_show INTEGER NOT NULL DEFAULT 0
        CHECK (is_show IN (0,1)),

    is_no_show INTEGER NOT NULL DEFAULT 0
        CHECK (is_no_show IN (0,1)),

    is_cancelled INTEGER NOT NULL DEFAULT 0
        CHECK (is_cancelled IN (0,1)),

    is_rescheduled INTEGER NOT NULL DEFAULT 0
        CHECK (is_rescheduled IN (0,1)),

    is_confirmed INTEGER NOT NULL DEFAULT 0
        CHECK (is_confirmed IN (0,1)),

    lead_days INTEGER,
    rating_gap REAL,
    refresh_run_id TEXT,
    updated_at TEXT NOT NULL, workflow_submission_id TEXT, workflow_submission_key TEXT, workflow_source_channel_id TEXT, workflow_slack_team_id TEXT, workflow_sdr_member_id TEXT, workflow_atl_member_id TEXT, workflow_tl_member_id TEXT, workflow_nonmeeting_events_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(workflow_nonmeeting_events_json)), workflow_last_decision_json TEXT CHECK(workflow_last_decision_json IS NULL OR json_valid(workflow_last_decision_json)), workflow_delivery_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(workflow_delivery_json)), workflow_last_pm_event_json TEXT CHECK(workflow_last_pm_event_json IS NULL OR json_valid(workflow_last_pm_event_json)), workflow_last_reschedule_json TEXT CHECK(workflow_last_reschedule_json IS NULL OR json_valid(workflow_last_reschedule_json)), workflow_last_identity_json TEXT CHECK(workflow_last_identity_json IS NULL OR json_valid(workflow_last_identity_json)), call_recording_file_id TEXT
 CHECK(call_recording_file_id IS NULL OR (
  length(call_recording_file_id) BETWEEN 7 AND 128
  AND call_recording_file_id GLOB 'F[A-Z0-9]*'
  AND call_recording_file_id NOT GLOB '*[^A-Z0-9]*'
 )), workflow_qfr_source_schedule_json TEXT
 CHECK(workflow_qfr_source_schedule_json IS NULL OR json_valid(workflow_qfr_source_schedule_json)), client_id INTEGER REFERENCES client_registry(client_id) ON DELETE RESTRICT CHECK(client_id IS NULL OR (typeof(client_id)='integer' AND client_id BETWEEN 1 AND 9007199254740991)), client_identity_account_key TEXT CHECK(client_identity_account_key IS NULL OR (length(client_identity_account_key)>0 AND client_identity_account_key=lower(trim(client_identity_account_key)))), client_identity_evidence TEXT CHECK((client_id IS NULL AND client_identity_account_key IS NULL AND client_identity_evidence IS NULL) OR (client_id IS NOT NULL AND client_identity_account_key IS NOT NULL AND client_identity_evidence IS NOT NULL AND client_identity_evidence IN ('BACKFILL_CURRENT_ACCOUNT_KEY_ONLY','BACKFILL_HUMAN_APPROVED_ALIAS','BACKFILL_INTAKE_RECORDED_CLIENT','CAPTURE_CURRENT_ACCOUNT_KEY_ONLY','CAPTURE_HUMAN_APPROVED_ALIAS','CAPTURE_INTAKE_RECORDED_CLIENT','RESTORE_CURRENT_ACCOUNT_KEY_ONLY','RESTORE_HUMAN_APPROVED_ALIAS','RESTORE_INTAKE_RECORDED_CLIENT','CORRECTION_CURRENT_ACCOUNT_KEY_ONLY','CORRECTION_HUMAN_APPROVED_ALIAS','CORRECTION_INTAKE_RECORDED_CLIENT','ALIAS_CURRENT_ACCOUNT_KEY_ONLY','ALIAS_HUMAN_APPROVED_ALIAS','ALIAS_INTAKE_RECORDED_CLIENT'))),

    CHECK (
        (record_type = 'Meeting' AND qbo = 'Meeting')
        OR
        (record_type = 'NonMeeting' AND qbo IN ('NDA', 'RFQ'))
    )
);
--;;
CREATE TABLE user_registry (
  user_id INTEGER PRIMARY KEY AUTOINCREMENT,
  slack_member_id TEXT NOT NULL UNIQUE
    CHECK (length(trim(slack_member_id)) > 0 AND slack_member_id = trim(slack_member_id)),
  registration_source TEXT NOT NULL
    CHECK (registration_source IN ('org_people','lynx_otp_identities','verified_onboarding')),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, display_name TEXT, employee_email TEXT, operational_team TEXT
  CHECK(operational_team IS NULL OR operational_team IN ('SDR','COE','APM')), operational_active INTEGER
  CHECK(operational_active IS NULL OR operational_active IN (0,1)), profile_source TEXT, profile_observed_at_utc TEXT, primary_role_code TEXT, source_updated_at TEXT, source_updated_by_member_id TEXT, joining_date TEXT
  CHECK (joining_date IS NULL OR
   (joining_date GLOB '[12][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'
    AND date(joining_date)=joining_date)), joining_date_source TEXT
  CHECK (joining_date_source IS NULL OR length(joining_date_source) BETWEEN 4 AND 160), leave_dates TEXT NOT NULL DEFAULT '{}'
 CHECK(json_valid(leave_dates) AND json_type(leave_dates)='object' AND length(leave_dates)<=4096), sagi_caller_name TEXT
 CHECK(sagi_caller_name IS NULL OR (length(sagi_caller_name) BETWEEN 1 AND 120 AND sagi_caller_name=trim(sagi_caller_name))));
--;;
CREATE INDEX idx_chuck_report_pilot_runs_date ON chuck_report_pilot_runs(business_date,report_type);
--;;
CREATE INDEX idx_pm_assignment_dm_outbox_pending ON pm_assignment_dm_outbox(status, updated_at_utc);
--;;
CREATE INDEX idx_qbo_activity_assigned_pm ON qbo_activity(assigned_pm_member_id, qbo_type);
--;;
CREATE INDEX idx_qbo_actual_date_status
ON qbo_records(
    actual_date,
    canonical_status
);
--;;
CREATE TRIGGER trg_qbo_activity_master_insert
AFTER INSERT ON qbo_records
WHEN NEW.qbo='Meeting'
BEGIN
  INSERT OR IGNORE INTO qbo_activity
  (response_id,qbo_type,approval_status,stage1_sdr_booking,stage1_sdr_scheduling,
   stage1_atl_approval,approval_event_id,stage1_reporting,source_system,evidence_status)
  VALUES (
   NEW.id,NEW.qbo,
   CASE WHEN NEW.is_approved=1 OR NEW.approved='Yes' THEN 'APPROVED'
        WHEN NEW.approved='No' OR NEW.canonical_status='Rejected' THEN 'REJECTED'
        WHEN NEW.canonical_status='Pending' THEN 'PENDING'
        ELSE 'UNVERIFIED' END,
   CASE WHEN NEW.refresh_run_id='CHUCK_SLACK' AND NEW.workflow_submission_id IS NOT NULL
     THEN json_object('date',NEW.updated_at,'outcome','SUBMITTED',
       'notes',NEW.call_summary,'actor_member_id',NEW.workflow_sdr_member_id,
       'booked_date',NEW.booked_date)
     ELSE NULL END,
   CASE WHEN NEW.actual_date IS NOT NULL
     THEN json_object('date',NEW.actual_date,'time',NEW.meeting_time,
       'timezone',NEW.time_zone,'outcome','INITIAL_SCHEDULE')
     ELSE NULL END,
   CASE WHEN NEW.workflow_last_decision_json IS NOT NULL
      AND json_valid(NEW.workflow_last_decision_json)
     THEN json_object('date',json_extract(NEW.workflow_last_decision_json,'$.happened_at_utc'),
       'outcome',json_extract(NEW.workflow_last_decision_json,'$.event_type'),
       'notes',json_extract(NEW.workflow_last_decision_json,'$.reason'),
       'actor_member_id',json_extract(NEW.workflow_last_decision_json,'$.actor_member_id'),
       'reviewer_role',json_extract(NEW.workflow_last_decision_json,'$.reviewer_role'),
       'rating',json_extract(NEW.workflow_last_decision_json,'$.rating'))
     ELSE NULL END,
   CASE WHEN NEW.workflow_last_decision_json IS NOT NULL
      AND json_valid(NEW.workflow_last_decision_json)
     THEN json_extract(NEW.workflow_last_decision_json,'$.event_id')
     ELSE NULL END,
   json_object('source',COALESCE(NEW.refresh_run_id,'QBO_RECORDS'),
     'record_status',NEW.canonical_status),
   CASE WHEN NEW.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK_SLACK' ELSE 'QFR' END,
   'SOURCE_SNAPSHOT'
  );
END;
--;;
CREATE TRIGGER trg_qbo_activity_meeting_only_insert
BEFORE INSERT ON qbo_activity WHEN NEW.qbo_type<>'Meeting'
BEGIN SELECT RAISE(ABORT,'qbo_activity is reserved for Meeting QBOs'); END;
--;;
CREATE TRIGGER trg_qbo_activity_meeting_only_update
BEFORE UPDATE OF qbo_type ON qbo_activity WHEN NEW.qbo_type<>'Meeting'
BEGIN SELECT RAISE(ABORT,'qbo_activity is reserved for Meeting QBOs'); END;
--;;
CREATE TRIGGER trg_qbo_activity_qfr_approval_observed
AFTER UPDATE OF approved,is_approved,refresh_run_id ON qbo_records
WHEN OLD.record_type='Meeting' AND OLD.qbo='Meeting'
 AND NEW.record_type='Meeting' AND NEW.qbo='Meeting'
 AND COALESCE(OLD.refresh_run_id,'')<>'CHUCK_SLACK'
 AND COALESCE(NEW.refresh_run_id,'')<>'CHUCK_SLACK'
 AND NEW.refresh_run_id IS NOT OLD.refresh_run_id
 AND NEW.updated_at IS NOT NULL
 AND (OLD.approved IS NOT NEW.approved OR OLD.is_approved IS NOT NEW.is_approved)
 AND ((LOWER(TRIM(NEW.approved))='yes' AND NEW.is_approved=1 AND COALESCE(NEW.canonical_status,'')<>'Rejected')
   OR (LOWER(TRIM(NEW.approved))='no' AND NEW.is_approved=0))
 AND LOWER(TRIM(COALESCE(NEW.account,'')))<>'test manufacturing'
 AND LOWER(TRIM(COALESCE(NEW.company_name,'')))<>'test'
 AND COALESCE(NEW.workflow_source_channel_id,'')<>'C0CGFMA9E4E'
 AND EXISTS (SELECT 1 FROM qfr_refresh_runs r WHERE r.run_id=NEW.refresh_run_id AND r.status IN ('Running','Success'))
 AND NOT EXISTS (SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.active=1
   AND o.field_name IN ('approved','is_approved','canonical_status','record_type','qbo','account','company_name'))
BEGIN
 UPDATE qbo_activity SET
  approval_status=CASE WHEN NEW.is_approved=1 THEN 'APPROVED' ELSE 'REJECTED' END,
  journey_events_json=json_insert(journey_events_json,'$[#]',json_object('origin','QFR_SOURCE_SNAPSHOT','data',json_object(
   'event_id','qfr-approval-sync:'||NEW.refresh_run_id||':'||NEW.id||':'||version,
   'event_type','QFR_APPROVAL_SYNC','happened_at_utc',NEW.updated_at,
   'source_refresh_run_id',NEW.refresh_run_id,'previous_status',approval_status,
   'approval_status',CASE WHEN NEW.is_approved=1 THEN 'APPROVED' ELSE 'REJECTED' END,
   'reason','Synchronized verified QFR approval snapshot; no new human decision'))),
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting'
  AND source_system='QFR' AND evidence_status='SOURCE_SNAPSHOT'
  AND approval_event_id IS NULL AND stage1_atl_approval IS NULL AND stage1_tl_review IS NULL
  AND approval_status<>CASE WHEN NEW.is_approved=1 THEN 'APPROVED' ELSE 'REJECTED' END;
END;
--;;
CREATE TRIGGER trg_qbo_activity_qfr_schedule_observed
AFTER UPDATE OF actual_date,meeting_time,time_zone,meeting_datetime_ct ON qbo_records
WHEN OLD.qbo='Meeting' AND NEW.qbo='Meeting'
 AND COALESCE(OLD.refresh_run_id,'')<>'CHUCK_SLACK'
 AND COALESCE(NEW.refresh_run_id,'')<>'CHUCK_SLACK'
 AND NEW.updated_at IS NOT NULL
 AND NEW.workflow_last_reschedule_json IS OLD.workflow_last_reschedule_json
 AND OLD.actual_date IS NOT NULL AND NEW.actual_date IS NOT NULL
 AND (
   (NULLIF(OLD.meeting_datetime_ct,'') IS NOT NULL
    AND NULLIF(NEW.meeting_datetime_ct,'') IS NOT NULL
    AND OLD.meeting_datetime_ct IS NOT NEW.meeting_datetime_ct)
   OR
   ((NULLIF(OLD.meeting_datetime_ct,'') IS NULL OR NULLIF(NEW.meeting_datetime_ct,'') IS NULL)
    AND (OLD.actual_date IS NOT NEW.actual_date
         OR OLD.meeting_time IS NOT NEW.meeting_time
         OR OLD.time_zone IS NOT NEW.time_zone))
 )
BEGIN
 UPDATE qbo_activity SET
  journey_events_json=json_insert(journey_events_json,'$[#]',json_object(
   'origin','QFR_REFRESH','data',json_object(
    'event_id','qfr-schedule-observed:'||NEW.id||':'||NEW.updated_at,
    'event_type','QFR_SCHEDULE_OBSERVED',
    'observed_at_utc',NEW.updated_at,
    'refresh_run_id',NEW.refresh_run_id,
    'old',json_object('date',OLD.actual_date,'time',OLD.meeting_time,
      'timezone',OLD.time_zone,'ct',OLD.meeting_datetime_ct,'ist',OLD.meeting_datetime_ist,
      'verdict',OLD.verdict,'event',OLD.event,'canonical_status',OLD.canonical_status,
      'is_show',OLD.is_show,'is_no_show',OLD.is_no_show,'is_cancelled',OLD.is_cancelled),
    'new',json_object('date',NEW.actual_date,'time',NEW.meeting_time,
      'timezone',NEW.time_zone,'ct',NEW.meeting_datetime_ct,'ist',NEW.meeting_datetime_ist)))),
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting';
END;
--;;
CREATE TRIGGER trg_qbo_client_identity_account_correction AFTER UPDATE OF account ON qbo_records WHEN lower(trim(coalesce(NEW.account,''))) IS NOT lower(trim(coalesce(OLD.account,''))) BEGIN UPDATE qbo_records SET (client_id,client_identity_account_key,client_identity_evidence)=(SELECT e.client_id,lower(trim(qbo_records.account)),('CORRECTION')||'_'||e.client_evidence FROM v_canonical_qbo_evidence e JOIN client_registry c ON c.client_id=e.client_id WHERE e.response_id=qbo_records.id AND e.client_id IS NOT NULL AND length(trim(coalesce(qbo_records.account,'')))>0 AND e.client_evidence IN ('CURRENT_ACCOUNT_KEY_ONLY','HUMAN_APPROVED_ALIAS','INTAKE_RECORDED_CLIENT')) WHERE id=NEW.id; END;
--;;
CREATE TRIGGER trg_qbo_client_identity_capture AFTER INSERT ON qbo_records WHEN NEW.client_id IS NULL BEGIN UPDATE qbo_records SET (client_id,client_identity_account_key,client_identity_evidence)=(SELECT e.client_id,lower(trim(qbo_records.account)),(CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_archives WHERE record_id=NEW.id) THEN 'RESTORE' ELSE 'CAPTURE' END)||'_'||e.client_evidence FROM v_canonical_qbo_evidence e JOIN client_registry c ON c.client_id=e.client_id WHERE e.response_id=qbo_records.id AND e.client_id IS NOT NULL AND length(trim(coalesce(qbo_records.account,'')))>0 AND e.client_evidence IN ('CURRENT_ACCOUNT_KEY_ONLY','HUMAN_APPROVED_ALIAS','INTAKE_RECORDED_CLIENT')) WHERE id=NEW.id AND client_id IS NULL AND EXISTS(SELECT 1 FROM v_canonical_qbo_evidence e WHERE e.response_id=qbo_records.id AND e.client_id IS NOT NULL AND length(trim(coalesce(qbo_records.account,'')))>0 AND e.client_evidence IN ('CURRENT_ACCOUNT_KEY_ONLY','HUMAN_APPROVED_ALIAS','INTAKE_RECORDED_CLIENT')); END;
--;;
CREATE TRIGGER trg_qbo_client_identity_stable BEFORE UPDATE OF client_id,client_identity_account_key,client_identity_evidence ON qbo_records WHEN OLD.client_id IS NOT NULL AND OLD.client_identity_account_key=lower(trim(coalesce(NEW.account,''))) AND (NEW.client_id IS NOT OLD.client_id OR NEW.client_identity_account_key IS NOT OLD.client_identity_account_key OR NEW.client_identity_evidence IS NOT OLD.client_identity_evidence) BEGIN SELECT RAISE(ABORT,'QBO client identity is stable until an authorized source-account correction'); END;
--;;
CREATE TRIGGER trg_qbo_twotable_chuck_identity
AFTER UPDATE OF workflow_last_identity_json ON qbo_records
WHEN NEW.qbo='Meeting' AND NEW.refresh_run_id='CHUCK_SLACK'
 AND NEW.is_approved=1 AND NEW.workflow_last_identity_json IS NOT NULL
 AND NEW.workflow_last_identity_json IS NOT OLD.workflow_last_identity_json
 AND json_valid(NEW.workflow_last_identity_json)
 AND json_extract(NEW.workflow_last_identity_json,'$.event_id') IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  journey_events_json=json_insert(journey_events_json,'$[#]',
    json_object('origin','CHUCK_RUNTIME','data',json(NEW.workflow_last_identity_json))),
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting' AND approval_status='APPROVED';
END;
--;;
CREATE TRIGGER trg_qbo_twotable_chuck_pm
AFTER UPDATE OF workflow_last_pm_event_json ON qbo_records
WHEN NEW.qbo='Meeting' AND NEW.refresh_run_id='CHUCK_SLACK'
 AND NEW.is_approved=1
 AND NEW.workflow_last_pm_event_json IS NOT NULL
 AND NEW.workflow_last_pm_event_json IS NOT OLD.workflow_last_pm_event_json
 AND json_valid(NEW.workflow_last_pm_event_json)
 AND json_extract(NEW.workflow_last_pm_event_json,'$.event_id') IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  pm_outcome_history=CASE WHEN pm_latest_event_id IS NOT NULL
   THEN json_insert(COALESCE(pm_outcome_history,'[]'),'$[#]',json_object(
    'event_id',pm_latest_event_id,'attempt_key',pm_attempt_key,
    'date',pm_update_date_utc,'prospect_showed',pm_prospect_showed,
    'client_showed',pm_client_showed,'rating',pm_rating,
    'notes',pm_notes,'actor_member_id',pm_actor_member_id))
   ELSE pm_outcome_history END,
  pm_prospect_showed=CAST(json_extract(NEW.workflow_last_pm_event_json,'$.prospect_showed') AS INTEGER),
  pm_client_showed=CAST(json_extract(NEW.workflow_last_pm_event_json,'$.client_showed') AS INTEGER),
  pm_rating=CAST(json_extract(NEW.workflow_last_pm_event_json,'$.rating') AS INTEGER),
  pm_notes=COALESCE(json_extract(NEW.workflow_last_pm_event_json,'$.notes'),''),
  pm_update_date_utc=json_extract(NEW.workflow_last_pm_event_json,'$.happened_at_utc'),
  pm_attempt_key=json_extract(NEW.workflow_last_pm_event_json,'$.attempt_key'),
  pm_actor_member_id=json_extract(NEW.workflow_last_pm_event_json,'$.actor_member_id'),
  pm_latest_event_id=json_extract(NEW.workflow_last_pm_event_json,'$.event_id'),
  journey_events_json=json_insert(journey_events_json,'$[#]',
    json_object('origin','CHUCK_RUNTIME','data',json(NEW.workflow_last_pm_event_json))),
  updated_at_utc=NEW.updated_at,
  version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting' AND approval_status='APPROVED'
 AND pm_latest_event_id IS NOT json_extract(NEW.workflow_last_pm_event_json,'$.event_id');
END;
--;;
CREATE TRIGGER trg_qbo_twotable_chuck_reschedule
AFTER UPDATE OF workflow_last_reschedule_json ON qbo_records
WHEN NEW.qbo='Meeting' AND NEW.refresh_run_id='CHUCK_SLACK'
 AND NEW.is_approved=1
 AND NEW.workflow_last_reschedule_json IS NOT NULL
 AND NEW.workflow_last_reschedule_json IS NOT OLD.workflow_last_reschedule_json
 AND json_valid(NEW.workflow_last_reschedule_json)
 AND json_extract(NEW.workflow_last_reschedule_json,'$.event_id') IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  sdr_reschedule_1=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_2
   WHEN reschedule_count=0 THEN json_object(
    'date',json_extract(NEW.workflow_last_reschedule_json,'$.happened_at_utc'),
    'outcome','RESCHEDULED','details',json(NEW.workflow_last_reschedule_json),
    'actor_member_id',json_extract(NEW.workflow_last_reschedule_json,'$.actor_member_id'))
   ELSE sdr_reschedule_1 END,
  sdr_reschedule_2=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_3
   WHEN reschedule_count=1 THEN json_object(
    'date',json_extract(NEW.workflow_last_reschedule_json,'$.happened_at_utc'),
    'outcome','RESCHEDULED','details',json(NEW.workflow_last_reschedule_json),
    'actor_member_id',json_extract(NEW.workflow_last_reschedule_json,'$.actor_member_id'))
   ELSE sdr_reschedule_2 END,
  sdr_reschedule_3=CASE WHEN reschedule_count>=2 THEN json_object(
    'date',json_extract(NEW.workflow_last_reschedule_json,'$.happened_at_utc'),
    'outcome','RESCHEDULED','details',json(NEW.workflow_last_reschedule_json),
    'actor_member_id',json_extract(NEW.workflow_last_reschedule_json,'$.actor_member_id'))
   ELSE sdr_reschedule_3 END,
  reschedule_count=reschedule_count+1,
  stage1_sdr_scheduling=json_object(
    'date',NEW.actual_date,'time',NEW.meeting_time,'timezone',NEW.time_zone,
    'meeting_datetime_ct',NEW.meeting_datetime_ct,
    'meeting_datetime_ist',NEW.meeting_datetime_ist,
    'outcome','RESCHEDULED'),
  journey_events_json=json_insert(journey_events_json,'$[#]',
    json_object('origin','CHUCK_RUNTIME','data',json(NEW.workflow_last_reschedule_json))),
  pm_outcome_history=CASE WHEN pm_latest_event_id IS NOT NULL
    THEN json_insert(COALESCE(pm_outcome_history,'[]'),'$[#]',
      json_object('event_id',pm_latest_event_id,'attempt_key',pm_attempt_key,
        'date',pm_update_date_utc,'prospect_showed',pm_prospect_showed,
        'client_showed',pm_client_showed,'rating',pm_rating,'notes',pm_notes,
        'actor_member_id',pm_actor_member_id))
    ELSE pm_outcome_history END,
  pm_prospect_showed=NULL,pm_client_showed=NULL,pm_rating=NULL,
  pm_notes=NULL,pm_update_date_utc=NULL,pm_attempt_key=NULL,
  pm_actor_member_id=NULL,pm_latest_event_id=NULL,
  scheduled_actions_json=COALESCE((
    SELECT json_group_array(json(node))
    FROM (SELECT CASE
      WHEN json_extract(j.value,'$.data.task_status')='PLANNED'
       AND json_extract(j.value,'$.data.schedule_key')=
         json_extract(NEW.workflow_last_reschedule_json,'$.old_meeting_utc')
      THEN json_set(j.value,'$.data.task_status','SKIPPED',
        '$.data.updated_at_utc',NEW.updated_at)
      ELSE j.value END AS node
      FROM json_each(qbo_activity.scheduled_actions_json) j
      ORDER BY CAST(j.key AS INTEGER))
  ),'[]'),
  next_sdr_followup_status=CASE WHEN next_sdr_followup_status='PENDING'
    THEN 'SKIPPED' ELSE next_sdr_followup_status END,
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting' AND approval_status='APPROVED';
 UPDATE qbo_activity SET
  next_scheduled_action_due_at_utc=(
    SELECT MIN(json_extract(j.value,'$.data.due_at_utc'))
    FROM json_each(qbo_activity.scheduled_actions_json) j
    WHERE json_extract(j.value,'$.data.task_status')='PLANNED'
      AND json_extract(j.value,'$.data.reminder_status') IN
        ('NONE','QUEUED','FAILED','CLAIMED'))
 WHERE response_id=NEW.id AND qbo_type='Meeting';
END;
--;;
CREATE TRIGGER trg_qbo_twotable_master_decision
AFTER UPDATE OF approved,workflow_last_decision_json ON qbo_records
WHEN NEW.qbo='Meeting' AND NEW.refresh_run_id='CHUCK_SLACK'
 AND OLD.approved IS NULL AND NEW.approved IN ('Yes','No')
 AND NEW.workflow_last_decision_json IS NOT NULL
 AND json_valid(NEW.workflow_last_decision_json)
 AND json_extract(NEW.workflow_last_decision_json,'$.event_id') IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  approval_status=CASE WHEN NEW.approved='Yes' THEN 'APPROVED' ELSE 'REJECTED' END,
  approval_event_id=json_extract(NEW.workflow_last_decision_json,'$.event_id'),
  stage1_atl_approval=CASE WHEN json_extract(NEW.workflow_last_decision_json,'$.reviewer_role')='ATL'
   THEN json_object('date',json_extract(NEW.workflow_last_decision_json,'$.happened_at_utc'),
    'outcome',json_extract(NEW.workflow_last_decision_json,'$.event_type'),
    'notes',json_extract(NEW.workflow_last_decision_json,'$.reason'),
    'actor_member_id',json_extract(NEW.workflow_last_decision_json,'$.actor_member_id'),
    'rating',json_extract(NEW.workflow_last_decision_json,'$.rating'))
   ELSE stage1_atl_approval END,
  stage1_tl_review=CASE WHEN json_extract(NEW.workflow_last_decision_json,'$.reviewer_role')='TL'
   THEN json_object('date',json_extract(NEW.workflow_last_decision_json,'$.happened_at_utc'),
    'outcome',json_extract(NEW.workflow_last_decision_json,'$.event_type'),
    'notes',json_extract(NEW.workflow_last_decision_json,'$.reason'),
    'actor_member_id',json_extract(NEW.workflow_last_decision_json,'$.actor_member_id'),
    'rating',json_extract(NEW.workflow_last_decision_json,'$.rating'))
   ELSE stage1_tl_review END,
  journey_events_json=json_insert(journey_events_json,'$[#]',
   json_object('origin','CHUCK_RUNTIME','data',json(NEW.workflow_last_decision_json))),
  stage1_sdr_next_followup_due_at_utc=CASE WHEN NEW.approved='Yes'
   THEN COALESCE(json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc'),
     stage1_sdr_next_followup_due_at_utc)
   ELSE stage1_sdr_next_followup_due_at_utc END,
  stage1_sdr_next_followup_owner_member_id=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN NEW.workflow_sdr_member_id ELSE stage1_sdr_next_followup_owner_member_id END,
  stage1_sdr_next_followup_approval_event_id=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN json_extract(NEW.workflow_last_decision_json,'$.event_id')
   ELSE stage1_sdr_next_followup_approval_event_id END,
  scheduled_actions_json=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN json_insert(scheduled_actions_json,'$[#]',json_object('origin','CHUCK_RUNTIME',
     'data',json_object('task_id','qbo-atl-followup-v1:'||NEW.workflow_submission_id,
      'meeting_id',NEW.id,'contact_target','PROSPECT','contact_method','OTHER',
      'assigned_member_id',NEW.workflow_sdr_member_id,
      'due_at_utc',json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc'),
      'task_status','PLANNED','notes','Assigned during Meeting approval',
      'created_at_utc',NEW.updated_at,'updated_at_utc',NEW.updated_at,
      'followup_stage','ATL_APPROVAL',
      'schedule_key',COALESCE(NEW.meeting_datetime_ist,''),
      'reminder_status','NONE','reminder_attempts',0,
      'team_message_status','NONE','team_message_attempts',0)))
   ELSE scheduled_actions_json END,
  next_sdr_followup_task_id=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN 'qbo-atl-followup-v1:'||NEW.workflow_submission_id ELSE next_sdr_followup_task_id END,
  next_sdr_followup_due_at_utc=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc')
   ELSE next_sdr_followup_due_at_utc END,
  next_sdr_followup_owner_member_id=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN NEW.workflow_sdr_member_id ELSE next_sdr_followup_owner_member_id END,
  next_sdr_followup_status=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN 'PENDING' ELSE next_sdr_followup_status END,
  next_scheduled_action_due_at_utc=CASE
   WHEN NEW.approved='Yes'
    AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
    AND (next_scheduled_action_due_at_utc IS NULL OR
     json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc')<next_scheduled_action_due_at_utc)
   THEN json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc')
   ELSE next_scheduled_action_due_at_utc END,
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting' AND approval_status='PENDING';
END;
--;;
CREATE TRIGGER trg_qbo_twotable_qfr_reschedule
AFTER UPDATE OF workflow_last_reschedule_json ON qbo_records
WHEN NEW.qbo='Meeting' AND COALESCE(NEW.refresh_run_id,'')<>'CHUCK_SLACK'
 AND NEW.is_approved=1
 AND NEW.workflow_last_reschedule_json IS NOT NULL
 AND NEW.workflow_last_reschedule_json IS NOT OLD.workflow_last_reschedule_json
 AND json_valid(NEW.workflow_last_reschedule_json)
 AND json_extract(NEW.workflow_last_reschedule_json,'$.event_id') IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  sdr_reschedule_1=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_2
   WHEN reschedule_count=0 THEN json_object(
    'date',json_extract(NEW.workflow_last_reschedule_json,'$.happened_at_utc'),
    'outcome','RESCHEDULED','details',json(NEW.workflow_last_reschedule_json),
    'actor_member_id',json_extract(NEW.workflow_last_reschedule_json,'$.actor_member_id'))
   ELSE sdr_reschedule_1 END,
  sdr_reschedule_2=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_3
   WHEN reschedule_count=1 THEN json_object(
    'date',json_extract(NEW.workflow_last_reschedule_json,'$.happened_at_utc'),
    'outcome','RESCHEDULED','details',json(NEW.workflow_last_reschedule_json),
    'actor_member_id',json_extract(NEW.workflow_last_reschedule_json,'$.actor_member_id'))
   ELSE sdr_reschedule_2 END,
  sdr_reschedule_3=CASE WHEN reschedule_count>=2 THEN json_object(
    'date',json_extract(NEW.workflow_last_reschedule_json,'$.happened_at_utc'),
    'outcome','RESCHEDULED','details',json(NEW.workflow_last_reschedule_json),
    'actor_member_id',json_extract(NEW.workflow_last_reschedule_json,'$.actor_member_id'))
   ELSE sdr_reschedule_3 END,
  reschedule_count=reschedule_count+1,
  stage1_sdr_scheduling=json_object(
    'date',NEW.actual_date,'time',NEW.meeting_time,'timezone',NEW.time_zone,
    'meeting_datetime_ct',NEW.meeting_datetime_ct,
    'meeting_datetime_ist',NEW.meeting_datetime_ist,
    'outcome','RESCHEDULED'),
  journey_events_json=json_insert(journey_events_json,'$[#]',
    json_object('origin','CHUCK_RUNTIME','data',json(NEW.workflow_last_reschedule_json))),
  pm_outcome_history=CASE WHEN pm_latest_event_id IS NOT NULL
    THEN json_insert(COALESCE(pm_outcome_history,'[]'),'$[#]',
      json_object('event_id',pm_latest_event_id,'attempt_key',pm_attempt_key,
        'date',pm_update_date_utc,'prospect_showed',pm_prospect_showed,
        'client_showed',pm_client_showed,'rating',pm_rating,'notes',pm_notes,
        'actor_member_id',pm_actor_member_id))
    ELSE pm_outcome_history END,
  pm_prospect_showed=NULL,pm_client_showed=NULL,pm_rating=NULL,
  pm_notes=NULL,pm_update_date_utc=NULL,pm_attempt_key=NULL,
  pm_actor_member_id=NULL,pm_latest_event_id=NULL,
  scheduled_actions_json=COALESCE((
    SELECT json_group_array(json(node))
    FROM (SELECT CASE
      WHEN json_extract(j.value,'$.data.task_status')='PLANNED'
       AND json_extract(j.value,'$.data.schedule_key')=
         json_extract(NEW.workflow_last_reschedule_json,'$.old_meeting_utc')
      THEN json_set(j.value,'$.data.task_status','SKIPPED',
        '$.data.updated_at_utc',NEW.updated_at)
      ELSE j.value END AS node
      FROM json_each(qbo_activity.scheduled_actions_json) j
      ORDER BY CAST(j.key AS INTEGER))
  ),'[]'),
  next_sdr_followup_status=CASE WHEN next_sdr_followup_status='PENDING'
    THEN 'SKIPPED' ELSE next_sdr_followup_status END,
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting' AND approval_status='APPROVED';
 UPDATE qbo_activity SET
  next_scheduled_action_due_at_utc=(
    SELECT MIN(json_extract(j.value,'$.data.due_at_utc'))
    FROM json_each(qbo_activity.scheduled_actions_json) j
    WHERE json_extract(j.value,'$.data.task_status')='PLANNED'
      AND json_extract(j.value,'$.data.reminder_status') IN
        ('NONE','QUEUED','FAILED','CLAIMED'))
 WHERE response_id=NEW.id AND qbo_type='Meeting';
END;
