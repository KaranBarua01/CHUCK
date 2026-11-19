-- CHUCK Meeting OPS staging v1 (2026-11-19).
-- Safe, additive, non-Championship. QBO remains canonical; QFR/Excel remains authoritative
-- for numeric meeting records. No source rows are updated or backfilled here.
-- The separate SOD lineup and meeting outcome ledgers remain unchanged.
--
-- The 7-day worklist is queried against live qbo_records; do not copy seven days
-- of QBO data or delete operational history when a meeting leaves that window.
-- No FK from OPS rows to qbo_records: QFR refresh can replace numeric source rows.
CREATE TABLE IF NOT EXISTS chuck_meeting_ops_stage (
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
CREATE INDEX IF NOT EXISTS idx_chuck_meeting_ops_stage_next
  ON chuck_meeting_ops_stage(workflow_status,next_action_due_at_utc);
CREATE INDEX IF NOT EXISTS idx_chuck_meeting_ops_stage_owner
  ON chuck_meeting_ops_stage(ops_owner_member_id,workflow_status);

-- Each follow-up is a separate task. Never add followup_1 / followup_2 columns.
-- Task status is a current projection; every change must also have an OPS event.
CREATE TABLE IF NOT EXISTS chuck_meeting_ops_followups (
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
  updated_at_utc TEXT NOT NULL CHECK(length(updated_at_utc) >= 20),
  CHECK(task_status <> 'COMPLETED' OR
    (completed_at_utc IS NOT NULL AND call_result IS NOT NULL)),
  CHECK(task_status = 'COMPLETED' OR completed_at_utc IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_chuck_meeting_ops_followups_meeting
  ON chuck_meeting_ops_followups(meeting_id,created_at_utc,task_id);
CREATE INDEX IF NOT EXISTS idx_chuck_meeting_ops_followups_due
  ON chuck_meeting_ops_followups(task_status,due_at_utc);
CREATE INDEX IF NOT EXISTS idx_chuck_meeting_ops_followups_assignee
  ON chuck_meeting_ops_followups(assigned_member_id,task_status,due_at_utc);

-- Append-only operational timeline. Event payloads preserve before/after
-- schedules, call notes and meeting-update evidence. A PROPOSED change never
-- implies that authoritative QFR or qbo_records was updated.
CREATE TABLE IF NOT EXISTS chuck_meeting_ops_events (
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
CREATE INDEX IF NOT EXISTS idx_chuck_meeting_ops_events_meeting
  ON chuck_meeting_ops_events(meeting_id,happened_at_utc DESC,event_id DESC);
CREATE INDEX IF NOT EXISTS idx_chuck_meeting_ops_events_task
  ON chuck_meeting_ops_events(related_task_id,happened_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_chuck_meeting_ops_events_type
  ON chuck_meeting_ops_events(event_type,happened_at_utc DESC);
CREATE TRIGGER IF NOT EXISTS trg_chuck_meeting_ops_events_no_update
  BEFORE UPDATE ON chuck_meeting_ops_events
  BEGIN SELECT RAISE(ABORT,'OPS event history is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_chuck_meeting_ops_events_no_delete
  BEFORE DELETE ON chuck_meeting_ops_events
  BEGIN SELECT RAISE(ABORT,'OPS event history cannot be deleted'); END;

-- One read surface for existing canonical meeting records and optional OPS state.
-- The business-date window is supplied by the Worker in America/Chicago time.
CREATE VIEW IF NOT EXISTS chuck_meeting_ops_current AS
SELECT
  q.id AS meeting_id,
  CASE WHEN q.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK' ELSE 'QFR' END AS source_system,
  q.account,q.company_name,q.prospect_name,q.booked_date,q.actual_date,
  q.meeting_datetime_ct,q.meeting_datetime_ist,q.time_zone,
  SUBSTR(COALESCE(NULLIF(q.meeting_datetime_ct,''),q.actual_date),1,10) AS meeting_day_ct,
  q.is_approved,q.verdict,q.event AS qbo_event,q.canonical_status,
  q.is_rescheduled,q.is_cancelled,q.is_show,q.is_no_show,q.updated_at AS qbo_updated_at,
  s.ops_owner_member_id,
  COALESCE(s.workflow_status,'OPEN') AS ops_workflow_status,
  COALESCE(s.confirmation_status,'UNKNOWN') AS ops_confirmation_status,
  COALESCE(s.outcome_review_status,'NOT_SUBMITTED') AS ops_outcome_review_status,
  s.proposed_outcome,s.last_contact_at_utc,s.next_action,
  s.next_action_due_at_utc,s.notes AS ops_notes,s.version AS ops_version
FROM qbo_records q
LEFT JOIN chuck_meeting_ops_stage s ON s.meeting_id=q.id
WHERE q.qbo='Meeting';

-- Unified read-only timeline; the existing canonical A-series intake events and
-- the QFR outcome ledger remain in their original append-only storage.
CREATE VIEW IF NOT EXISTS chuck_meeting_ops_timeline AS
SELECT e.event_id,e.meeting_id,e.event_type,e.event_status,
       e.actor_member_id,e.source_name,e.source_event_id,
       e.related_task_id,e.old_value_json,e.new_value_json,
       e.previous_meeting_date_ct,e.new_meeting_date_ct,
       e.happened_at_utc
FROM chuck_meeting_ops_events e
UNION ALL
SELECT e.event_id,i.response_id AS meeting_id,e.event_type,
       'VERIFIED' AS event_status,e.actor_member_id,
       'CHUCK_INTAKE' AS source_name,e.event_id AS source_event_id,
       NULL AS related_task_id,
       CASE WHEN json_valid(e.details_json)
            THEN COALESCE(json_extract(e.details_json,'$.old'),'{}')
            ELSE '{}' END AS old_value_json,
       CASE WHEN json_valid(e.details_json)
            THEN COALESCE(json_extract(e.details_json,'$.new'),e.details_json,'{}')
            ELSE '{}' END AS new_value_json,
       CASE WHEN json_valid(e.details_json) THEN json_extract(e.details_json,'$.old.ct') END,
       CASE WHEN json_valid(e.details_json) THEN json_extract(e.details_json,'$.new.ct') END,
       e.happened_at AS happened_at_utc
FROM qbo_intake_events e
JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
WHERE i.qbo_type='Meeting' AND e.event_type IN ('RESCHEDULED','OPS_MEETING_OUTCOME')
UNION ALL
SELECT e.event_id,e.response_id AS meeting_id,
       CASE WHEN e.event_kind='CORRECTION' THEN 'OUTCOME_CORRECTED' ELSE 'OUTCOME_RECORDED' END,
       'VERIFIED',e.recorded_by_member_id,'QFR_OUTCOME_LEDGER',
       e.source_event_id,NULL,'{}',
       json_object('verdict',e.verdict,'prospect_showed',e.prospect_showed,
                   'client_showed',e.client_showed,'rating',e.ops_rating),
       NULL,NULL,e.recorded_at_utc
FROM meeting_outcome_ledger e;
