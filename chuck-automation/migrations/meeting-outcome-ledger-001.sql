-- CHUCK Meeting Outcome Ledger v1.
-- QFR and CHUCK keep their original booking/achievement ownership.
-- All PM-confirmed outcomes are append-only and keyed to the original QBO Response ID.
CREATE TABLE IF NOT EXISTS meeting_outcome_ledger (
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
CREATE INDEX IF NOT EXISTS idx_meeting_outcome_ledger_response
 ON meeting_outcome_ledger(response_id,attempt_key,recorded_at_utc DESC,event_id DESC);
CREATE INDEX IF NOT EXISTS idx_meeting_outcome_ledger_actor
 ON meeting_outcome_ledger(recorded_by_member_id,recorded_at_utc DESC);
CREATE TRIGGER IF NOT EXISTS trg_meeting_outcome_no_update
BEFORE UPDATE ON meeting_outcome_ledger
BEGIN SELECT RAISE(ABORT,'Meeting outcome ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_meeting_outcome_no_delete
BEFORE DELETE ON meeting_outcome_ledger
BEGIN SELECT RAISE(ABORT,'Meeting outcome ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_meeting_outcome_correct_prior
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
CREATE TRIGGER IF NOT EXISTS trg_meeting_outcome_one_root
BEFORE INSERT ON meeting_outcome_ledger
WHEN NEW.previous_event_id IS NULL
BEGIN
  SELECT CASE WHEN EXISTS(
    SELECT 1 FROM meeting_outcome_ledger e
    WHERE e.response_id=NEW.response_id AND e.attempt_key=NEW.attempt_key
  ) THEN RAISE(ABORT,'Outcome attempt exists; submit audited correction') END;
END;
CREATE VIEW IF NOT EXISTS meeting_outcome_current AS
 SELECT e.* FROM meeting_outcome_ledger e
 WHERE NOT EXISTS (
  SELECT 1 FROM meeting_outcome_ledger newer
  WHERE newer.response_id=e.response_id AND newer.attempt_key=e.attempt_key
    AND newer.previous_event_id=e.event_id
 );
-- Consumer policy: this view returns the latest recorded outcome PER ATTEMPT.
-- For current meeting status, resolve the most recent authoritative attempt
-- using reschedule history before selecting a ledger row.

-- Single read surface for QFR ledger rows and existing A-series CHUCK audit events.
-- Existing A-series source events are not copied or modified.
CREATE VIEW IF NOT EXISTS meeting_outcome_unified_history AS
 SELECT event_id,response_id,source_system,attempt_key,event_kind,
        prospect_showed,client_showed,verdict,ops_rating,notes,
        recorded_by_member_id,recorded_at_utc,previous_event_id
 FROM meeting_outcome_ledger
 UNION ALL
 SELECT e.event_id,
        json_extract(e.details_json,'$.response_id') AS response_id,
        'CHUCK' AS source_system,
        COALESCE(json_extract(e.details_json,'$.attempt_key'),'original') AS attempt_key,
        CASE WHEN json_extract(e.details_json,'$.previous.event_id') IS NULL THEN 'RECORD'
             ELSE 'CORRECTION' END AS event_kind,
        CAST(json_extract(e.details_json,'$.prospect_showed') AS INTEGER) AS prospect_showed,
        CAST(json_extract(e.details_json,'$.client_showed') AS INTEGER) AS client_showed,
        CASE WHEN CAST(json_extract(e.details_json,'$.prospect_showed') AS INTEGER)=1
               AND CAST(json_extract(e.details_json,'$.client_showed') AS INTEGER)=1
             THEN 'Show' ELSE 'No Show' END AS verdict,
        CAST(json_extract(e.details_json,'$.rating') AS INTEGER) AS ops_rating,
        COALESCE(json_extract(e.details_json,'$.notes'),'') AS notes,
        e.actor_member_id AS recorded_by_member_id,
        e.happened_at AS recorded_at_utc,
        json_extract(e.details_json,'$.previous.event_id') AS previous_event_id
 FROM qbo_intake_events e
 WHERE e.event_type='OPS_MEETING_OUTCOME'
   AND json_valid(e.details_json)=1
   AND json_extract(e.details_json,'$.response_id') GLOB 'A[1-9]*';

-- This view exposes already-recorded outcomes. It does not infer attendance
-- from the source QFR verdict or manufacture ratings for old meetings.
-- Endpoints reading it MUST enforce active PM/APM/Admin role and record scope.
