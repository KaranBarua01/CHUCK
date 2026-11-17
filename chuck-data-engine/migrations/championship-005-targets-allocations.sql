-- CHUCK Championship Step 05: targets, TL-to-ATL allocations and approved workdays.
-- Additive, deliberately empty. No employee targets or holidays are invented.
-- Never touches Step 03 scoring/points or Step 04 standings.
CREATE TABLE IF NOT EXISTS championship_target_events (
 event_id TEXT PRIMARY KEY NOT NULL,
 season_month TEXT NOT NULL CHECK(length(season_month)=7 AND date(season_month||'-01')=season_month||'-01'),
 target_kind TEXT NOT NULL CHECK(target_kind IN ('SDR','ATL')),
 target_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 action TEXT NOT NULL CHECK(action IN ('SET','CLEAR')),
 target_qbos INTEGER CHECK(target_qbos BETWEEN 1 AND 500),
 previous_event_id TEXT UNIQUE REFERENCES championship_target_events(event_id),
 authority_membership_event_id TEXT REFERENCES championship_membership_events(event_id),
 rules_version TEXT NOT NULL CHECK(length(trim(rules_version))>=8),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
 created_at_utc TEXT NOT NULL,
 CHECK((action='SET' AND target_qbos IS NOT NULL) OR
       (action='CLEAR' AND target_qbos IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_target_root
 ON championship_target_events(season_month,target_kind,target_member_id)
 WHERE previous_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_target_lookup
 ON championship_target_events(season_month,target_kind,target_member_id,created_at_utc DESC);

CREATE TABLE IF NOT EXISTS championship_workday_calendar_events (
 event_id TEXT PRIMARY KEY NOT NULL,
 season_month TEXT NOT NULL CHECK(length(season_month)=7 AND date(season_month||'-01')=season_month||'-01'),
 action TEXT NOT NULL CHECK(action IN ('APPROVE','WITHDRAW')),
 workdays_json TEXT,
 previous_event_id TEXT UNIQUE REFERENCES championship_workday_calendar_events(event_id),
 rules_version TEXT NOT NULL CHECK(length(trim(rules_version))>=8),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
 created_at_utc TEXT NOT NULL,
 CHECK(
  (action='APPROVE' AND workdays_json IS NOT NULL AND
   json_valid(workdays_json)=1 AND json_type(workdays_json)='array')
  OR (action='WITHDRAW' AND workdays_json IS NULL)
 )
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_calendar_root
 ON championship_workday_calendar_events(season_month)
 WHERE previous_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_calendar_lookup
 ON championship_workday_calendar_events(season_month,created_at_utc DESC);

CREATE TABLE IF NOT EXISTS championship_workday_exception_events (
 event_id TEXT PRIMARY KEY NOT NULL,
 season_month TEXT NOT NULL CHECK(length(season_month)=7 AND date(season_month||'-01')=season_month||'-01'),
 subject_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 work_date TEXT NOT NULL CHECK(length(work_date)=10 AND date(work_date)=work_date AND substr(work_date,1,7)=season_month),
 action TEXT NOT NULL CHECK(action IN ('NON_WORKING','RESTORE')),
 previous_event_id TEXT UNIQUE REFERENCES championship_workday_exception_events(event_id),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
 created_at_utc TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_exception_root
 ON championship_workday_exception_events(season_month,subject_member_id,work_date)
 WHERE previous_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_exception_lookup
 ON championship_workday_exception_events(season_month,subject_member_id,work_date);

-- All corrections are appended to the single matching chain.
CREATE TRIGGER IF NOT EXISTS trg_champ_target_chain
BEFORE INSERT ON championship_target_events WHEN NEW.previous_event_id IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'Target revision must follow the same month, kind and member')
 WHERE NOT EXISTS(
  SELECT 1 FROM championship_target_events old
  WHERE old.event_id=NEW.previous_event_id AND old.season_month=NEW.season_month
   AND old.target_kind=NEW.target_kind AND old.target_member_id=NEW.target_member_id
   AND NOT EXISTS(SELECT 1 FROM championship_target_events nxt WHERE nxt.previous_event_id=old.event_id)
 );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_calendar_chain
BEFORE INSERT ON championship_workday_calendar_events WHEN NEW.previous_event_id IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'Calendar revision must follow the same month')
 WHERE NOT EXISTS(
  SELECT 1 FROM championship_workday_calendar_events old
  WHERE old.event_id=NEW.previous_event_id AND old.season_month=NEW.season_month
   AND NOT EXISTS(SELECT 1 FROM championship_workday_calendar_events nxt WHERE nxt.previous_event_id=old.event_id)
 );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_exception_chain
BEFORE INSERT ON championship_workday_exception_events WHEN NEW.previous_event_id IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'Workday exception revision must follow the same member and date')
 WHERE NOT EXISTS(
  SELECT 1 FROM championship_workday_exception_events old
  WHERE old.event_id=NEW.previous_event_id AND old.season_month=NEW.season_month
   AND old.subject_member_id=NEW.subject_member_id
   AND old.work_date=NEW.work_date AND old.action<>NEW.action
   AND NOT EXISTS(SELECT 1 FROM championship_workday_exception_events nxt WHERE nxt.previous_event_id=old.event_id)
 );
END;

-- Validate EVERY date in approved calendars at the database boundary,
-- even if an internal caller bypasses the Worker-side validator.
CREATE TRIGGER IF NOT EXISTS trg_champ_calendar_day_integrity
BEFORE INSERT ON championship_workday_calendar_events WHEN NEW.action='APPROVE'
BEGIN
 SELECT RAISE(ABORT,'Workday calendar must contain valid unique dates in the selected month')
 WHERE json_array_length(NEW.workdays_json)>31 OR json_array_length(NEW.workdays_json)=0
    OR json_array_length(NEW.workdays_json)!=(
     SELECT COUNT(DISTINCT value) FROM json_each(NEW.workdays_json))
    OR EXISTS(
     SELECT 1 FROM json_each(NEW.workdays_json) day
     WHERE day.type!='text' OR length(day.value)!=10
       OR date(day.value)!=day.value OR substr(day.value,1,7)!=NEW.season_month
    );
END;

-- Season finalization freezes target/working-day changes until an audited REOPEN.
CREATE TRIGGER IF NOT EXISTS trg_champ_target_no_final_change
BEFORE INSERT ON championship_target_events
BEGIN
 SELECT RAISE(ABORT,'Target cannot change during a finalized season')
 WHERE EXISTS(
  SELECT 1 FROM championship_season_events s
  WHERE s.season_month=NEW.season_month AND s.action='FINALIZE'
   AND NOT EXISTS(SELECT 1 FROM championship_season_events next WHERE next.previous_event_id=s.event_id)
 );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_calendar_no_final_change
BEFORE INSERT ON championship_workday_calendar_events
BEGIN
 SELECT RAISE(ABORT,'Calendar cannot change during a finalized season')
 WHERE EXISTS(
  SELECT 1 FROM championship_season_events s
  WHERE s.season_month=NEW.season_month AND s.action='FINALIZE'
   AND NOT EXISTS(SELECT 1 FROM championship_season_events next WHERE next.previous_event_id=s.event_id)
 );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_exception_no_final_change
BEFORE INSERT ON championship_workday_exception_events
BEGIN
 SELECT RAISE(ABORT,'Exception cannot change during a finalized season')
 WHERE EXISTS(
  SELECT 1 FROM championship_season_events s
  WHERE s.season_month=NEW.season_month AND s.action='FINALIZE'
   AND NOT EXISTS(SELECT 1 FROM championship_season_events next WHERE next.previous_event_id=s.event_id)
 );
END;

CREATE TRIGGER IF NOT EXISTS trg_champ_target_no_update
BEFORE UPDATE ON championship_target_events
BEGIN SELECT RAISE(ABORT,'Championship targets are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_target_no_delete
BEFORE DELETE ON championship_target_events
BEGIN SELECT RAISE(ABORT,'Championship targets are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_calendar_no_update
BEFORE UPDATE ON championship_workday_calendar_events
BEGIN SELECT RAISE(ABORT,'Championship calendars are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_calendar_no_delete
BEFORE DELETE ON championship_workday_calendar_events
BEGIN SELECT RAISE(ABORT,'Championship calendars are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_exception_no_update
BEFORE UPDATE ON championship_workday_exception_events
BEGIN SELECT RAISE(ABORT,'Championship exceptions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_exception_no_delete
BEFORE DELETE ON championship_workday_exception_events
BEGIN SELECT RAISE(ABORT,'Championship exceptions are append-only'); END;
