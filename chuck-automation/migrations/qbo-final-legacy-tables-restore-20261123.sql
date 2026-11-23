-- Exact D1 table/index/trigger definitions captured before QBO retirement.
-- Restores only the eight source tables. Uses immutable lossless 654-row D1 audit;
-- private R2 archive is independent recovery copy. Never restore by replacing
-- newer QBO Master/Journey rows or re-running outdated source synchronization.
-- Use only after explicitly inspected recovery plan; do not blindly execute.
CREATE TABLE qbo_intake_submissions (
  submission_id TEXT PRIMARY KEY,
  response_id TEXT NOT NULL UNIQUE,
  submission_key TEXT NOT NULL UNIQUE,
  external_qfr_rid TEXT,
  slack_team_id TEXT,
  source_channel_id TEXT,
  sdr_member_id TEXT NOT NULL,
  atl_member_id TEXT NOT NULL,
  tl_member_id TEXT NOT NULL,
  account TEXT NOT NULL,
  qbo_type TEXT NOT NULL CHECK (qbo_type IN ('Meeting','NDA','RFQ')),
  company_name TEXT NOT NULL,
  prospect_name TEXT NOT NULL,
  prospect_email TEXT NOT NULL,
  job_title TEXT NOT NULL,
  phone_number TEXT,
  booked_date TEXT NOT NULL,
  actual_date TEXT,
  meeting_time TEXT,
  time_zone TEXT,
  material TEXT,
  volume TEXT,
  commodity_offered TEXT,
  specific_part TEXT,
  urgency TEXT,
  call_summary TEXT NOT NULL,
  call_recording_file_id TEXT,
  sdr_rating INTEGER CHECK (sdr_rating IS NULL OR (sdr_rating BETWEEN 1 AND 10)),
  approval_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (approval_status IN ('PENDING','APPROVED','REJECTED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
, source TEXT, os_update TEXT, call_recording_url TEXT);

CREATE TABLE qbo_intake_events (
  event_id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES qbo_intake_submissions(submission_id),
  event_type TEXT NOT NULL,
  actor_member_id TEXT NOT NULL,
  happened_at TEXT NOT NULL,
  details_json TEXT
);

CREATE TABLE qbo_tracker_test(
  record_type TEXT,
  id TEXT,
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
  qbo TEXT,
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
  is_approved INT,
  is_show INT,
  is_no_show INT,
  is_cancelled INT,
  is_rescheduled INT,
  is_confirmed INT,
  lead_days INT,
  rating_gap REAL,
  refresh_run_id TEXT,
  updated_at TEXT
);

CREATE TABLE chuck_meeting_ops_followups (
  task_id TEXT PRIMARY KEY NOT NULL,
  meeting_id TEXT NOT NULL CHECK(length(trim(meeting_id)) BETWEEN 1 AND 64),
  contact_target TEXT NOT NULL DEFAULT 'PROSPECT'
    CHECK(contact_target IN ('PROSPECT','CLIENT','BOTH','OTHER')),
  contact_method TEXT NOT NULL DEFAULT 'CALL'
    CHECK(contact_method IN ('CALL','EMAIL','SLACK','OTHER')),
  assigned_member_id TEXT,
  due_at_utc TEXT NOT NULL CHECK(length(due_at_utc) >= 20),
  task_status TEXT NOT NULL DEFAULT 'PLANNED'
    CHECK(task_status IN ('PLANNED','COMPLETED','CANCELLED','SKIPPED')),
  call_result TEXT CHECK(call_result IS NULL OR
    call_result IN ('CONFIRMED','NO_ANSWER','CALLBACK_REQUESTED',
      'RESCHEDULE_REQUESTED','DECLINED','INFORMATION_SHARED','OTHER')),
  completed_at_utc TEXT,
  completed_by_member_id TEXT,
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 2000),
  created_at_utc TEXT NOT NULL CHECK(length(created_at_utc) >= 20),
  updated_at_utc TEXT NOT NULL CHECK(length(updated_at_utc) >= 20), followup_stage TEXT NOT NULL DEFAULT 'MANUAL', schedule_key TEXT NOT NULL DEFAULT '', reminder_status TEXT NOT NULL DEFAULT 'NONE', reminder_attempts INTEGER NOT NULL DEFAULT 0, reminder_claimed_at_utc TEXT, reminder_sent_at_utc TEXT, team_message_status TEXT NOT NULL DEFAULT 'NONE', team_message_attempts INTEGER NOT NULL DEFAULT 0, team_message_ts TEXT,
  CHECK(task_status <> 'COMPLETED' OR
    (completed_at_utc IS NOT NULL AND call_result IS NOT NULL)),
  CHECK(task_status = 'COMPLETED' OR completed_at_utc IS NULL)
);

CREATE TABLE chuck_meeting_ops_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  meeting_id TEXT NOT NULL CHECK(length(trim(meeting_id)) BETWEEN 1 AND 64),
  source_system TEXT NOT NULL CHECK(source_system IN ('QFR','CHUCK')),
  event_type TEXT NOT NULL CHECK(length(trim(event_type)) BETWEEN 3 AND 80),
  event_status TEXT NOT NULL DEFAULT 'OBSERVED'
    CHECK(event_status IN ('PROPOSED','OBSERVED','VERIFIED','REJECTED')),
  actor_member_id TEXT NOT NULL DEFAULT '',
  source_name TEXT NOT NULL CHECK(length(trim(source_name)) BETWEEN 2 AND 60),
  source_event_id TEXT UNIQUE,
  related_task_id TEXT,
  old_value_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(old_value_json)),
  new_value_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(new_value_json)),
  previous_meeting_date_ct TEXT,
  new_meeting_date_ct TEXT,
  happened_at_utc TEXT NOT NULL CHECK(length(happened_at_utc) >= 20),
  idempotency_key TEXT NOT NULL UNIQUE CHECK(length(trim(idempotency_key)) >= 3),
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 2000)
);

CREATE TABLE chuck_meeting_ops_stage (
  meeting_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(meeting_id)) BETWEEN 1 AND 64),
  source_system TEXT NOT NULL CHECK(source_system IN ('QFR','CHUCK')),
  ops_owner_member_id TEXT,
  workflow_status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK(workflow_status IN ('OPEN','IN_PROGRESS','WAITING_ON_CLIENT','READY','AWAITING_OUTCOME','CLOSED')),
  confirmation_status TEXT NOT NULL DEFAULT 'UNKNOWN'
    CHECK(confirmation_status IN ('UNKNOWN','PENDING','CONFIRMED','DECLINED')),
  outcome_review_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED'
    CHECK(outcome_review_status IN ('NOT_SUBMITTED','PENDING_REVIEW','VERIFIED','REJECTED')),
  proposed_outcome TEXT CHECK(proposed_outcome IS NULL OR
    proposed_outcome IN ('Show','No Show','Rescheduled','Cancelled','Pending')),
  last_contact_at_utc TEXT,
  next_action TEXT NOT NULL DEFAULT '' CHECK(length(next_action) <= 500),
  next_action_due_at_utc TEXT,
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 4000),
  source_seen_updated_at_utc TEXT,
  created_at_utc TEXT NOT NULL CHECK(length(created_at_utc) >= 20),
  updated_at_utc TEXT NOT NULL CHECK(length(updated_at_utc) >= 20),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1)
);

CREATE TABLE meeting_outcome_ledger (
  event_id TEXT PRIMARY KEY NOT NULL,
  response_id TEXT NOT NULL REFERENCES qbo_records(id),
  source_system TEXT NOT NULL CHECK(source_system IN ('QFR','CHUCK')),
  attempt_key TEXT NOT NULL CHECK(length(trim(attempt_key)) BETWEEN 1 AND 180),
  source_event_id TEXT NOT NULL UNIQUE,
  event_kind TEXT NOT NULL DEFAULT 'RECORD' CHECK(event_kind IN ('RECORD','CORRECTION')),
  prospect_showed INTEGER NOT NULL CHECK(prospect_showed IN (0,1)),
  client_showed INTEGER NOT NULL CHECK(client_showed IN (0,1)),
  verdict TEXT NOT NULL CHECK(verdict IN ('Show','No Show')),
  ops_rating INTEGER CHECK(ops_rating BETWEEN 1 AND 10),
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 2000),
  recorded_by_member_id TEXT NOT NULL CHECK(length(trim(recorded_by_member_id)) >= 3),
  recorded_at_utc TEXT NOT NULL CHECK(length(recorded_at_utc) >= 20),
  previous_event_id TEXT REFERENCES meeting_outcome_ledger(event_id),
  meeting_date_snapshot TEXT,
  meeting_time_snapshot TEXT,
  time_zone_snapshot TEXT,
  evidence_ref TEXT,
  CHECK(verdict=CASE WHEN prospect_showed=1 AND client_showed=1 THEN 'Show' ELSE 'No Show' END),
  CHECK(prospect_showed=0 OR ops_rating IS NOT NULL),
  CHECK((event_kind='CORRECTION' AND previous_event_id IS NOT NULL)
     OR (event_kind='RECORD' AND previous_event_id IS NULL)),
  CHECK(previous_event_id IS NULL OR previous_event_id<>event_id)
);

CREATE TABLE qbo_rid_sequence (   series TEXT PRIMARY KEY CHECK (series='A'),   next_number INTEGER NOT NULL CHECK (next_number >= 1 AND next_number < 9007199254740991),   updated_at TEXT NOT NULL );

INSERT INTO "qbo_intake_submissions" ("submission_id","response_id","submission_key","external_qfr_rid","slack_team_id","source_channel_id","sdr_member_id","atl_member_id","tl_member_id","account","qbo_type","company_name","prospect_name","prospect_email","job_title","phone_number","booked_date","actual_date","meeting_time","time_zone","material","volume","commodity_offered","specific_part","urgency","call_summary","call_recording_file_id","sdr_rating","approval_status","created_at","updated_at","source","os_update","call_recording_url")
SELECT json_extract(row_json,'$.submission_id'),json_extract(row_json,'$.response_id'),json_extract(row_json,'$.submission_key'),json_extract(row_json,'$.external_qfr_rid'),json_extract(row_json,'$.slack_team_id'),json_extract(row_json,'$.source_channel_id'),json_extract(row_json,'$.sdr_member_id'),json_extract(row_json,'$.atl_member_id'),json_extract(row_json,'$.tl_member_id'),json_extract(row_json,'$.account'),json_extract(row_json,'$.qbo_type'),json_extract(row_json,'$.company_name'),json_extract(row_json,'$.prospect_name'),json_extract(row_json,'$.prospect_email'),json_extract(row_json,'$.job_title'),json_extract(row_json,'$.phone_number'),json_extract(row_json,'$.booked_date'),json_extract(row_json,'$.actual_date'),json_extract(row_json,'$.meeting_time'),json_extract(row_json,'$.time_zone'),json_extract(row_json,'$.material'),json_extract(row_json,'$.volume'),json_extract(row_json,'$.commodity_offered'),json_extract(row_json,'$.specific_part'),json_extract(row_json,'$.urgency'),json_extract(row_json,'$.call_summary'),json_extract(row_json,'$.call_recording_file_id'),json_extract(row_json,'$.sdr_rating'),json_extract(row_json,'$.approval_status'),json_extract(row_json,'$.created_at'),json_extract(row_json,'$.updated_at'),json_extract(row_json,'$.source'),json_extract(row_json,'$.os_update'),json_extract(row_json,'$.call_recording_url') FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='qbo_intake_submissions';

INSERT INTO "qbo_intake_events" ("event_id","submission_id","event_type","actor_member_id","happened_at","details_json")
SELECT json_extract(row_json,'$.event_id'),json_extract(row_json,'$.submission_id'),json_extract(row_json,'$.event_type'),json_extract(row_json,'$.actor_member_id'),json_extract(row_json,'$.happened_at'),json_extract(row_json,'$.details_json') FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='qbo_intake_events';

INSERT INTO "qbo_tracker_test" ("record_type","id","email","booked_date","account","prospect_name","prospect_email","job_title","phone_number","company_name","os_update","source","qbo","actual_date","meeting_time","time_zone","material","volume","commodity_offered","specific_part","urgency","call_summary","call_recording","sdr_rating","atl","team_lead","tl_rating","approved","client_invited","invite_accepted","verdict","event","qt_msop","slack_update","meeting_datetime_ist","meeting_datetime_ct","canonical_status","achievement_date","month_key","week_start","slot_ct","is_approved","is_show","is_no_show","is_cancelled","is_rescheduled","is_confirmed","lead_days","rating_gap","refresh_run_id","updated_at")
SELECT json_extract(row_json,'$.record_type'),json_extract(row_json,'$.id'),json_extract(row_json,'$.email'),json_extract(row_json,'$.booked_date'),json_extract(row_json,'$.account'),json_extract(row_json,'$.prospect_name'),json_extract(row_json,'$.prospect_email'),json_extract(row_json,'$.job_title'),json_extract(row_json,'$.phone_number'),json_extract(row_json,'$.company_name'),json_extract(row_json,'$.os_update'),json_extract(row_json,'$.source'),json_extract(row_json,'$.qbo'),json_extract(row_json,'$.actual_date'),json_extract(row_json,'$.meeting_time'),json_extract(row_json,'$.time_zone'),json_extract(row_json,'$.material'),json_extract(row_json,'$.volume'),json_extract(row_json,'$.commodity_offered'),json_extract(row_json,'$.specific_part'),json_extract(row_json,'$.urgency'),json_extract(row_json,'$.call_summary'),json_extract(row_json,'$.call_recording'),json_extract(row_json,'$.sdr_rating'),json_extract(row_json,'$.atl'),json_extract(row_json,'$.team_lead'),json_extract(row_json,'$.tl_rating'),json_extract(row_json,'$.approved'),json_extract(row_json,'$.client_invited'),json_extract(row_json,'$.invite_accepted'),json_extract(row_json,'$.verdict'),json_extract(row_json,'$.event'),json_extract(row_json,'$.qt_msop'),json_extract(row_json,'$.slack_update'),json_extract(row_json,'$.meeting_datetime_ist'),json_extract(row_json,'$.meeting_datetime_ct'),json_extract(row_json,'$.canonical_status'),json_extract(row_json,'$.achievement_date'),json_extract(row_json,'$.month_key'),json_extract(row_json,'$.week_start'),json_extract(row_json,'$.slot_ct'),json_extract(row_json,'$.is_approved'),json_extract(row_json,'$.is_show'),json_extract(row_json,'$.is_no_show'),json_extract(row_json,'$.is_cancelled'),json_extract(row_json,'$.is_rescheduled'),json_extract(row_json,'$.is_confirmed'),json_extract(row_json,'$.lead_days'),json_extract(row_json,'$.rating_gap'),json_extract(row_json,'$.refresh_run_id'),json_extract(row_json,'$.updated_at') FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='qbo_tracker_test';

INSERT INTO "chuck_meeting_ops_followups" ("task_id","meeting_id","contact_target","contact_method","assigned_member_id","due_at_utc","task_status","call_result","completed_at_utc","completed_by_member_id","notes","created_at_utc","updated_at_utc","followup_stage","schedule_key","reminder_status","reminder_attempts","reminder_claimed_at_utc","reminder_sent_at_utc","team_message_status","team_message_attempts","team_message_ts")
SELECT json_extract(row_json,'$.task_id'),json_extract(row_json,'$.meeting_id'),json_extract(row_json,'$.contact_target'),json_extract(row_json,'$.contact_method'),json_extract(row_json,'$.assigned_member_id'),json_extract(row_json,'$.due_at_utc'),json_extract(row_json,'$.task_status'),json_extract(row_json,'$.call_result'),json_extract(row_json,'$.completed_at_utc'),json_extract(row_json,'$.completed_by_member_id'),json_extract(row_json,'$.notes'),json_extract(row_json,'$.created_at_utc'),json_extract(row_json,'$.updated_at_utc'),json_extract(row_json,'$.followup_stage'),json_extract(row_json,'$.schedule_key'),json_extract(row_json,'$.reminder_status'),json_extract(row_json,'$.reminder_attempts'),json_extract(row_json,'$.reminder_claimed_at_utc'),json_extract(row_json,'$.reminder_sent_at_utc'),json_extract(row_json,'$.team_message_status'),json_extract(row_json,'$.team_message_attempts'),json_extract(row_json,'$.team_message_ts') FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='chuck_meeting_ops_followups';

INSERT INTO "chuck_meeting_ops_events" ("event_id","meeting_id","source_system","event_type","event_status","actor_member_id","source_name","source_event_id","related_task_id","old_value_json","new_value_json","previous_meeting_date_ct","new_meeting_date_ct","happened_at_utc","idempotency_key","notes")
SELECT json_extract(row_json,'$.event_id'),json_extract(row_json,'$.meeting_id'),json_extract(row_json,'$.source_system'),json_extract(row_json,'$.event_type'),json_extract(row_json,'$.event_status'),json_extract(row_json,'$.actor_member_id'),json_extract(row_json,'$.source_name'),json_extract(row_json,'$.source_event_id'),json_extract(row_json,'$.related_task_id'),json_extract(row_json,'$.old_value_json'),json_extract(row_json,'$.new_value_json'),json_extract(row_json,'$.previous_meeting_date_ct'),json_extract(row_json,'$.new_meeting_date_ct'),json_extract(row_json,'$.happened_at_utc'),json_extract(row_json,'$.idempotency_key'),json_extract(row_json,'$.notes') FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='chuck_meeting_ops_events';

INSERT INTO "chuck_meeting_ops_stage" ("meeting_id","source_system","ops_owner_member_id","workflow_status","confirmation_status","outcome_review_status","proposed_outcome","last_contact_at_utc","next_action","next_action_due_at_utc","notes","source_seen_updated_at_utc","created_at_utc","updated_at_utc","version")
SELECT json_extract(row_json,'$.meeting_id'),json_extract(row_json,'$.source_system'),json_extract(row_json,'$.ops_owner_member_id'),json_extract(row_json,'$.workflow_status'),json_extract(row_json,'$.confirmation_status'),json_extract(row_json,'$.outcome_review_status'),json_extract(row_json,'$.proposed_outcome'),json_extract(row_json,'$.last_contact_at_utc'),json_extract(row_json,'$.next_action'),json_extract(row_json,'$.next_action_due_at_utc'),json_extract(row_json,'$.notes'),json_extract(row_json,'$.source_seen_updated_at_utc'),json_extract(row_json,'$.created_at_utc'),json_extract(row_json,'$.updated_at_utc'),json_extract(row_json,'$.version') FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='chuck_meeting_ops_stage';

INSERT INTO "meeting_outcome_ledger" ("event_id","response_id","source_system","attempt_key","source_event_id","event_kind","prospect_showed","client_showed","verdict","ops_rating","notes","recorded_by_member_id","recorded_at_utc","previous_event_id","meeting_date_snapshot","meeting_time_snapshot","time_zone_snapshot","evidence_ref")
SELECT json_extract(row_json,'$.event_id'),json_extract(row_json,'$.response_id'),json_extract(row_json,'$.source_system'),json_extract(row_json,'$.attempt_key'),json_extract(row_json,'$.source_event_id'),json_extract(row_json,'$.event_kind'),json_extract(row_json,'$.prospect_showed'),json_extract(row_json,'$.client_showed'),json_extract(row_json,'$.verdict'),json_extract(row_json,'$.ops_rating'),json_extract(row_json,'$.notes'),json_extract(row_json,'$.recorded_by_member_id'),json_extract(row_json,'$.recorded_at_utc'),json_extract(row_json,'$.previous_event_id'),json_extract(row_json,'$.meeting_date_snapshot'),json_extract(row_json,'$.meeting_time_snapshot'),json_extract(row_json,'$.time_zone_snapshot'),json_extract(row_json,'$.evidence_ref') FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='meeting_outcome_ledger';

INSERT INTO "qbo_rid_sequence" ("series","next_number","updated_at")
SELECT json_extract(row_json,'$.series'),json_extract(row_json,'$.next_number'),json_extract(row_json,'$.updated_at') FROM chuck_qbo_retirement_audit_evidence_v1
WHERE source_table='qbo_rid_sequence';

CREATE INDEX idx_qbo_intake_status_created
 ON qbo_intake_submissions(approval_status, created_at DESC);

CREATE INDEX idx_qbo_intake_atl_status
 ON qbo_intake_submissions(atl_member_id, approval_status, created_at DESC);

CREATE INDEX idx_qbo_intake_sdr_created
 ON qbo_intake_submissions(sdr_member_id, created_at DESC);

CREATE INDEX idx_qbo_intake_account_created
 ON qbo_intake_submissions(account, created_at DESC);

CREATE INDEX idx_qbo_intake_events_submission
 ON qbo_intake_events(submission_id, happened_at);

CREATE UNIQUE INDEX idx_qbo_tracker_test_id
ON qbo_tracker_test(id);

CREATE INDEX idx_qbo_tracker_test_account_date
ON qbo_tracker_test(
    account,
    achievement_date,
    qbo,
    canonical_status
);

CREATE INDEX idx_qbo_tracker_test_achievement_date
ON qbo_tracker_test(achievement_date);

CREATE INDEX idx_qbo_tracker_test_actual_date_status
ON qbo_tracker_test(
    actual_date,
    canonical_status
);

CREATE INDEX idx_qbo_tracker_test_booked_date_type
ON qbo_tracker_test(
    booked_date,
    qbo
);

CREATE INDEX idx_qbo_tracker_test_date_commodity
ON qbo_tracker_test(
    achievement_date,
    commodity_offered,
    qbo
);

CREATE INDEX idx_qbo_tracker_test_date_slot_status
ON qbo_tracker_test(
    achievement_date,
    slot_ct,
    canonical_status
);

CREATE INDEX idx_qbo_tracker_test_date_source
ON qbo_tracker_test(
    achievement_date,
    source,
    qbo
);

CREATE INDEX idx_qbo_tracker_test_date_type_status
ON qbo_tracker_test(
    achievement_date,
    qbo,
    canonical_status
);

CREATE INDEX idx_chuck_meeting_ops_followups_meeting
  ON chuck_meeting_ops_followups(meeting_id,created_at_utc,task_id);

CREATE INDEX idx_chuck_meeting_ops_followups_due
  ON chuck_meeting_ops_followups(task_status,due_at_utc);

CREATE INDEX idx_chuck_meeting_ops_followups_assignee
  ON chuck_meeting_ops_followups(assigned_member_id,task_status,due_at_utc);

CREATE INDEX idx_sdr_followups_schedule ON chuck_meeting_ops_followups(meeting_id,schedule_key,task_status,call_result);

CREATE INDEX idx_sdr_followups_due ON chuck_meeting_ops_followups(task_status,reminder_status,due_at_utc);

CREATE INDEX idx_chuck_meeting_ops_events_meeting
  ON chuck_meeting_ops_events(meeting_id,happened_at_utc DESC,event_id DESC);

CREATE INDEX idx_chuck_meeting_ops_events_task
  ON chuck_meeting_ops_events(related_task_id,happened_at_utc DESC);

CREATE INDEX idx_chuck_meeting_ops_events_type
  ON chuck_meeting_ops_events(event_type,happened_at_utc DESC);

CREATE INDEX idx_chuck_meeting_ops_stage_next
  ON chuck_meeting_ops_stage(workflow_status,next_action_due_at_utc);

CREATE INDEX idx_chuck_meeting_ops_stage_owner
  ON chuck_meeting_ops_stage(ops_owner_member_id,workflow_status);

CREATE INDEX idx_meeting_outcome_ledger_response
 ON meeting_outcome_ledger(response_id,attempt_key,recorded_at_utc DESC,event_id DESC);

CREATE INDEX idx_meeting_outcome_ledger_actor
 ON meeting_outcome_ledger(recorded_by_member_id,recorded_at_utc DESC);

CREATE TRIGGER trg_chuck_meeting_ops_events_no_update
  BEFORE UPDATE ON chuck_meeting_ops_events
  BEGIN SELECT RAISE(ABORT,'OPS event history is immutable'); END;

CREATE TRIGGER trg_chuck_meeting_ops_events_no_delete
  BEFORE DELETE ON chuck_meeting_ops_events
  BEGIN SELECT RAISE(ABORT,'OPS event history cannot be deleted'); END;

CREATE TRIGGER trg_meeting_outcome_no_update
BEFORE UPDATE ON meeting_outcome_ledger
BEGIN SELECT RAISE(ABORT,'Meeting outcome ledger is append-only'); END;

CREATE TRIGGER trg_meeting_outcome_no_delete
BEFORE DELETE ON meeting_outcome_ledger
BEGIN SELECT RAISE(ABORT,'Meeting outcome ledger is append-only'); END;

CREATE TRIGGER trg_meeting_outcome_correct_prior
BEFORE INSERT ON meeting_outcome_ledger
WHEN NEW.previous_event_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM meeting_outcome_ledger p
    WHERE p.event_id=NEW.previous_event_id
      AND p.response_id=NEW.response_id
      AND p.attempt_key=NEW.attempt_key
      AND p.source_system=NEW.source_system
      AND NOT EXISTS (
        SELECT 1 FROM meeting_outcome_ledger newer
        WHERE newer.previous_event_id=p.event_id
      )
  ) THEN RAISE(ABORT,'Correction must reference latest event in same meeting attempt') END;
END;

CREATE TRIGGER trg_meeting_outcome_one_root
BEFORE INSERT ON meeting_outcome_ledger
WHEN NEW.previous_event_id IS NULL
BEGIN
  SELECT CASE WHEN EXISTS(
    SELECT 1 FROM meeting_outcome_ledger e
    WHERE e.response_id=NEW.response_id AND e.attempt_key=NEW.attempt_key
  ) THEN RAISE(ABORT,'Outcome attempt exists; submit audited correction') END;
END;

-- Validate full 654-row parity and PRAGMA foreign_key_check before serving traffic.
