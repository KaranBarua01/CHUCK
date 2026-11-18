-- CHUCK Championship Step 09: COO Operations Control / Team Principal.
-- Additive, unseeded, append-only: production D1 Time Travel bookmark required.
-- No automatic employee judgments, role changes, QBO awards or issue creation.
-- Each case must follow Detected -> Reviewed -> Assigned -> Actioned -> Resolved.
CREATE TABLE IF NOT EXISTS championship_ops_events (
 event_id TEXT PRIMARY KEY NOT NULL CHECK(length(event_id) BETWEEN 20 AND 100),
 case_id TEXT NOT NULL CHECK(length(case_id) BETWEEN 20 AND 100),
 request_id TEXT NOT NULL UNIQUE CHECK(length(request_id)=36),
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 previous_event_id TEXT UNIQUE REFERENCES championship_ops_events(event_id),
 stage TEXT NOT NULL CHECK(stage IN ('DETECTED','REVIEWED','ASSIGNED','ACTIONED','RESOLVED')),
 scope_kind TEXT NOT NULL CHECK(scope_kind IN ('ATL','TL','CLIENT')),
 scope_ref TEXT NOT NULL CHECK(length(trim(scope_ref)) BETWEEN 2 AND 160),
 category TEXT NOT NULL CHECK(category IN
  ('TARGET_PACE','SAGI_EVIDENCE','CLIENT_COVERAGE','MEETING_EXECUTION','DATA_RECONCILIATION','COACHING_PLAN','OTHER')),
 priority TEXT NOT NULL CHECK(priority IN ('LOW','MEDIUM','HIGH','CRITICAL')),
 observation TEXT NOT NULL CHECK(length(trim(observation)) BETWEEN 20 AND 1000),
 source_evidence_ref TEXT NOT NULL CHECK(length(trim(source_evidence_ref)) BETWEEN 12 AND 250),
 step_evidence_ref TEXT NOT NULL CHECK(length(trim(step_evidence_ref)) BETWEEN 12 AND 250),
 after_evidence_ref TEXT CHECK(after_evidence_ref IS NULL OR length(trim(after_evidence_ref)) BETWEEN 12 AND 250),
 owner_member_id TEXT REFERENCES org_people(member_id),
 due_on TEXT CHECK(due_on IS NULL OR
  (length(due_on)=10 AND date(due_on)=due_on)),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 recorded_at_utc TEXT NOT NULL,
 CHECK((stage='DETECTED' AND previous_event_id IS NULL) OR
       (stage<>'DETECTED' AND previous_event_id IS NOT NULL)),
 CHECK(
  (stage IN ('DETECTED','REVIEWED') AND owner_member_id IS NULL
   AND due_on IS NULL AND after_evidence_ref IS NULL)
  OR (stage='ASSIGNED' AND owner_member_id IS NOT NULL
   AND due_on IS NOT NULL AND after_evidence_ref IS NULL)
  OR (stage IN ('ACTIONED','RESOLVED') AND owner_member_id IS NOT NULL
   AND due_on IS NOT NULL AND after_evidence_ref IS NOT NULL)
 )
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_ops_case_origin
 ON championship_ops_events(case_id) WHERE previous_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_ops_scope
 ON championship_ops_events(scope_kind,scope_ref,recorded_at_utc);
CREATE INDEX IF NOT EXISTS ix_champ_ops_owner
 ON championship_ops_events(owner_member_id,recorded_at_utc);
CREATE INDEX IF NOT EXISTS ix_champ_ops_stage
 ON championship_ops_events(stage,recorded_at_utc);

CREATE TRIGGER IF NOT EXISTS trg_champ_ops_order
BEFORE INSERT ON championship_ops_events
WHEN NEW.previous_event_id IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'Step09 invalid transition, scope change or stale predecessor')
 WHERE NOT EXISTS(
  SELECT 1 FROM championship_ops_events old
  WHERE old.event_id=NEW.previous_event_id
  AND old.case_id=NEW.case_id
  AND old.scope_kind=NEW.scope_kind AND old.scope_ref=NEW.scope_ref
  AND old.category=NEW.category
  AND old.source_evidence_ref=NEW.source_evidence_ref
  AND (
   (old.stage='DETECTED' AND NEW.stage='REVIEWED') OR
   (old.stage='REVIEWED' AND NEW.stage='ASSIGNED') OR
   (old.stage='ASSIGNED' AND NEW.stage='ACTIONED') OR
   (old.stage='ACTIONED' AND NEW.stage='RESOLVED')
  )
  AND (old.stage IN ('DETECTED','REVIEWED') OR
    (NEW.owner_member_id=old.owner_member_id AND NEW.due_on=old.due_on))
  AND NOT EXISTS(
   SELECT 1 FROM championship_ops_events next
   WHERE next.previous_event_id=old.event_id
  )
 );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_ops_no_update
BEFORE UPDATE ON championship_ops_events
BEGIN SELECT RAISE(ABORT,'Operations Control case history is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_ops_no_delete
BEFORE DELETE ON championship_ops_events
BEGIN SELECT RAISE(ABORT,'Operations Control case history is immutable'); END;
