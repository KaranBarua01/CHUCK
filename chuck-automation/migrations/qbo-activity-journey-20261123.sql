-- QBO Activity v1. ADDITIVE ONLY. No old tables or source history removed.
-- One materialized operational row per QBO. Existing immutable event tables remain evidence.
-- All fields containing compound activities use JSON text; LYNX can show Date | Outcome | Notes.
CREATE TABLE IF NOT EXISTS qbo_activity (
  response_id TEXT PRIMARY KEY NOT NULL,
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
);
CREATE INDEX IF NOT EXISTS idx_qbo_activity_status ON qbo_activity(approval_status,qbo_type);
CREATE INDEX IF NOT EXISTS idx_qbo_activity_pm_date ON qbo_activity(pm_update_date_utc);
CREATE INDEX IF NOT EXISTS idx_qbo_activity_source ON qbo_activity(source_system);

-- For any newly inserted source QBO (QFR or CHUCK), seed the operational row.
-- This is an INSERT-only trigger: QFR's regular bulk updates do not rewrite activity history.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_master_insert
AFTER INSERT ON qbo_records
WHEN NEW.qbo IN ('Meeting','NDA','RFQ')
BEGIN
 INSERT OR IGNORE INTO qbo_activity
   (response_id,qbo_type,approval_status,stage1_sdr_booking,stage1_sdr_scheduling,
    stage1_atl_approval,approval_event_id,stage1_reporting,source_system,evidence_status)
 VALUES (
   NEW.id,NEW.qbo,
   COALESCE((SELECT i.approval_status FROM qbo_intake_submissions i
     WHERE i.response_id=NEW.id LIMIT 1),
     CASE WHEN NEW.is_approved=1 OR NEW.approved='Yes' THEN 'APPROVED'
          WHEN NEW.approved='No' THEN 'REJECTED'
          WHEN NEW.canonical_status='Pending' THEN 'PENDING'
          ELSE 'UNVERIFIED' END),
   (SELECT json_object('date',i.created_at,'outcome','SUBMITTED',
      'notes',i.call_summary,'actor_member_id',i.sdr_member_id,'booked_date',i.booked_date)
    FROM qbo_intake_submissions i WHERE i.response_id=NEW.id LIMIT 1),
   CASE WHEN NEW.qbo='Meeting' AND NEW.actual_date IS NOT NULL
     THEN json_object('date',NEW.actual_date,'time',NEW.meeting_time,
      'timezone',NEW.time_zone,'outcome','INITIAL_SCHEDULE')
     ELSE NULL END,
   (SELECT json_object('date',e.happened_at,'outcome',e.event_type,
      'notes',json_extract(e.details_json,'$.reason'),
      'actor_member_id',e.actor_member_id,
      'reviewer_role',json_extract(e.details_json,'$.reviewer_role'),
      'rating',json_extract(e.details_json,'$.rating'))
      FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
      WHERE i.response_id=NEW.id AND e.event_type IN('APPROVED','REJECTED')
        AND json_extract(e.details_json,'$.reviewer_role')='ATL'
      ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1),
   (SELECT e.event_id
      FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
      WHERE i.response_id=NEW.id AND e.event_type IN('APPROVED','REJECTED','AUTO_ACCEPTED')
      ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1),
   json_object('source',COALESCE(NEW.refresh_run_id,'QBO_RECORDS'),
      'record_status',NEW.canonical_status),
   CASE WHEN NEW.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK_SLACK' ELSE 'QFR' END,
   'SOURCE_SNAPSHOT'
 );
END;

-- Existing intake status is authoritative; only update an already-seeded activity.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_intake_status
AFTER UPDATE OF approval_status ON qbo_intake_submissions
WHEN NEW.approval_status IS NOT OLD.approval_status
BEGIN
 UPDATE qbo_activity SET
  approval_status=NEW.approval_status,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=NEW.response_id;
END;

-- Preserve the approving manager's identity and decision in the visible Stage 1 projection.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_decision_insert
AFTER INSERT ON qbo_intake_events
WHEN NEW.event_type IN ('APPROVED','REJECTED','AUTO_ACCEPTED')
BEGIN
 UPDATE qbo_activity SET
  stage1_atl_approval=CASE
    WHEN json_extract(NEW.details_json,'$.reviewer_role')='ATL'
     THEN json_object('date',NEW.happened_at,'outcome',NEW.event_type,
      'notes',json_extract(NEW.details_json,'$.reason'),
      'actor_member_id',NEW.actor_member_id,'rating',json_extract(NEW.details_json,'$.rating'))
    ELSE stage1_atl_approval END,
  stage1_tl_review=CASE
    WHEN json_extract(NEW.details_json,'$.reviewer_role')='TL'
     THEN json_object('date',NEW.happened_at,'outcome',NEW.event_type,
      'notes',json_extract(NEW.details_json,'$.reason'),
      'actor_member_id',NEW.actor_member_id,'rating',json_extract(NEW.details_json,'$.rating'))
    ELSE stage1_tl_review END,
  approval_event_id=NEW.event_id,
  approval_status=CASE WHEN NEW.event_type='AUTO_ACCEPTED' THEN 'APPROVED' ELSE NEW.event_type END,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=(SELECT response_id FROM qbo_intake_submissions WHERE submission_id=NEW.submission_id);
END;

-- Only real RESCHEDULED events rotate the three visible slots.
-- RESCHEDULE_IDENTITY_REQUEST/APPROVED are NOT actual date reschedules.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_rescheduled_insert
AFTER INSERT ON qbo_intake_events
WHEN NEW.event_type='RESCHEDULED'
BEGIN
 UPDATE qbo_activity SET
  sdr_reschedule_1=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_2
   WHEN reschedule_count=0 THEN json_object('date',NEW.happened_at,'outcome','RESCHEDULED',
       'details',json(NEW.details_json),'actor_member_id',NEW.actor_member_id)
   ELSE sdr_reschedule_1 END,
  sdr_reschedule_2=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_3
   WHEN reschedule_count=1 THEN json_object('date',NEW.happened_at,'outcome','RESCHEDULED',
       'details',json(NEW.details_json),'actor_member_id',NEW.actor_member_id)
   ELSE sdr_reschedule_2 END,
  sdr_reschedule_3=CASE WHEN reschedule_count>=2 THEN json_object('date',NEW.happened_at,
      'outcome','RESCHEDULED','details',json(NEW.details_json),'actor_member_id',NEW.actor_member_id)
   ELSE sdr_reschedule_3 END,
  reschedule_count=reschedule_count+1,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=(SELECT response_id FROM qbo_intake_submissions WHERE submission_id=NEW.submission_id);
END;

-- Current PM outcome is five fields + all previous outcomes as one JSON history cell.
-- This trigger covers CHUCK's Slack Ops Meeting Outcome records.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_chuck_pm_outcome_insert
AFTER INSERT ON qbo_intake_events
WHEN NEW.event_type='OPS_MEETING_OUTCOME' AND json_valid(NEW.details_json)
BEGIN
 UPDATE qbo_activity SET
  pm_outcome_history=CASE WHEN pm_latest_event_id IS NOT NULL
    THEN json_insert(pm_outcome_history,'$[#]',json_object(
      'event_id',pm_latest_event_id,'attempt_key',pm_attempt_key,
      'date',pm_update_date_utc,'prospect_showed',pm_prospect_showed,
      'client_showed',pm_client_showed,'rating',pm_rating,'notes',pm_notes,
      'actor_member_id',pm_actor_member_id))
    ELSE pm_outcome_history END,
  pm_prospect_showed=CAST(json_extract(NEW.details_json,'$.prospect_showed') AS INTEGER),
  pm_client_showed=CAST(json_extract(NEW.details_json,'$.client_showed') AS INTEGER),
  pm_rating=CAST(json_extract(NEW.details_json,'$.rating') AS INTEGER),
  pm_notes=COALESCE(json_extract(NEW.details_json,'$.notes'),''),
  pm_update_date_utc=NEW.happened_at,
  pm_attempt_key=json_extract(NEW.details_json,'$.attempt_key'),
  pm_actor_member_id=NEW.actor_member_id,
  pm_latest_event_id=NEW.event_id,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=(SELECT response_id FROM qbo_intake_submissions WHERE submission_id=NEW.submission_id)
  AND pm_latest_event_id IS NOT NEW.event_id;
END;

-- This trigger covers the existing QFR PM outcome ledger.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_qfr_pm_outcome_insert
AFTER INSERT ON meeting_outcome_ledger
BEGIN
 UPDATE qbo_activity SET
  pm_outcome_history=CASE WHEN pm_latest_event_id IS NOT NULL
    THEN json_insert(pm_outcome_history,'$[#]',json_object(
      'event_id',pm_latest_event_id,'attempt_key',pm_attempt_key,
      'date',pm_update_date_utc,'prospect_showed',pm_prospect_showed,
      'client_showed',pm_client_showed,'rating',pm_rating,'notes',pm_notes,
      'actor_member_id',pm_actor_member_id))
    ELSE pm_outcome_history END,
  pm_prospect_showed=NEW.prospect_showed,
  pm_client_showed=NEW.client_showed,
  pm_rating=NEW.ops_rating,
  pm_notes=NEW.notes,
  pm_update_date_utc=NEW.recorded_at_utc,
  pm_attempt_key=NEW.attempt_key,
  pm_actor_member_id=NEW.recorded_by_member_id,
  pm_latest_event_id=NEW.event_id,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=NEW.response_id AND pm_latest_event_id IS NOT NEW.event_id;
END;

-- Follow-up tasks already carry due dates and notes. Count only COMPLETED actuals,
-- never planned attempts; do not create a sixth visible SDR follow-up.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_followup_complete
AFTER UPDATE OF task_status ON chuck_meeting_ops_followups
WHEN NEW.task_status='COMPLETED' AND OLD.task_status IS NOT 'COMPLETED'
BEGIN
 UPDATE qbo_activity SET
  sdr_followup_1=CASE WHEN sdr_followup_count=0 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_1 END,
  sdr_followup_2=CASE WHEN sdr_followup_count=1 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_2 END,
  sdr_followup_3=CASE WHEN sdr_followup_count=2 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_3 END,
  sdr_followup_4=CASE WHEN sdr_followup_count=3 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_4 END,
  sdr_followup_5=CASE WHEN sdr_followup_count=4 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_5 END,
  sdr_followup_count=sdr_followup_count+1,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=NEW.meeting_id AND sdr_followup_count<5;
END;
