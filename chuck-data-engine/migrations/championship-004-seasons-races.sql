-- Championship Step 04: immutable month season lifecycle and reviewed exclusions.
-- Additive extension to existing injcoedb; no points, identities or rosters seeded.
-- IMPORTANT: also installs an SQL-level season gate on Step 03 scoring events.
-- New awards and reversals cannot be inserted until a verified season OPEN
-- event exists, and are rejected while the latest season event is FINALIZE.

CREATE TABLE IF NOT EXISTS championship_season_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  season_month TEXT NOT NULL CHECK(length(season_month)=7 AND
    date(season_month || '-01')=season_month || '-01'),
  action TEXT NOT NULL CHECK(action IN ('OPEN','FINALIZE','REOPEN')),
  previous_event_id TEXT UNIQUE REFERENCES championship_season_events(event_id),
  rule_version TEXT NOT NULL CHECK(length(trim(rule_version))>=5),
  ledger_event_count INTEGER CHECK(ledger_event_count>=0),
  point_entry_count INTEGER CHECK(point_entry_count>=0),
  signed_points_total INTEGER,
  source_candidate_count INTEGER CHECK(source_candidate_count>=0),
  source_exclusion_count INTEGER CHECK(source_exclusion_count>=0),
  snapshot_json TEXT,
  snapshot_sha256 TEXT,
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
  actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
  created_at_utc TEXT NOT NULL,
  CHECK(
    (action='OPEN' AND previous_event_id IS NULL AND
      snapshot_json IS NULL AND snapshot_sha256 IS NULL AND ledger_event_count IS NULL
      AND point_entry_count IS NULL AND signed_points_total IS NULL
      AND source_candidate_count IS NULL AND source_exclusion_count IS NULL)
    OR
    (action='REOPEN' AND previous_event_id IS NOT NULL AND
      snapshot_json IS NULL AND snapshot_sha256 IS NULL AND ledger_event_count IS NULL
      AND point_entry_count IS NULL AND signed_points_total IS NULL
      AND source_candidate_count IS NULL AND source_exclusion_count IS NULL)
    OR
    (action='FINALIZE' AND previous_event_id IS NOT NULL AND
      length(snapshot_sha256)=64 AND json_valid(snapshot_json)=1 AND
      ledger_event_count IS NOT NULL AND point_entry_count IS NOT NULL AND
      signed_points_total IS NOT NULL AND source_candidate_count IS NOT NULL
      AND source_exclusion_count IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_season_root
  ON championship_season_events(season_month) WHERE previous_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_season_history
  ON championship_season_events(season_month,created_at_utc DESC);

CREATE TABLE IF NOT EXISTS championship_season_exclusion_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  season_month TEXT NOT NULL CHECK(length(season_month)=7 AND
    date(season_month || '-01')=season_month || '-01'),
  source_namespace TEXT NOT NULL CHECK(source_namespace IN ('QFR','CHUCK_SLACK')),
  source_response_id TEXT NOT NULL CHECK(length(trim(source_response_id)) BETWEEN 1 AND 120),
  action TEXT NOT NULL CHECK(action IN ('EXCLUDE','REINSTATE')),
  previous_event_id TEXT UNIQUE REFERENCES championship_season_exclusion_events(event_id),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
  actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
  created_at_utc TEXT NOT NULL,
  CHECK((action='EXCLUDE' AND previous_event_id IS NULL)
     OR previous_event_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_exclusion_root
  ON championship_season_exclusion_events(season_month,source_namespace,source_response_id)
  WHERE previous_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_exclusion_lookup
  ON championship_season_exclusion_events(season_month,source_namespace,source_response_id);

-- Each season has one sequential append-only event chain. Transitions:
-- (none) -> OPEN -> FINALIZE -> REOPEN -> FINALIZE ... .
CREATE TRIGGER IF NOT EXISTS trg_champ_season_chain
BEFORE INSERT ON championship_season_events
WHEN NEW.previous_event_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'Incorrect season lifecycle transition')
  WHERE NOT EXISTS(
    SELECT 1 FROM championship_season_events old
    WHERE old.event_id=NEW.previous_event_id
      AND old.season_month=NEW.season_month
      AND (
        (NEW.action='FINALIZE' AND old.action IN ('OPEN','REOPEN'))
        OR (NEW.action='REOPEN' AND old.action='FINALIZE')
      )
      AND NOT EXISTS(
        SELECT 1 FROM championship_season_events child
        WHERE child.previous_event_id=old.event_id
      )
  );
END;

-- Concurrent scoring between preflight and finalization must not be silently
-- omitted. SQL checks the actual event/entry counts and signed totals atomically
-- at insertion time; stale certified snapshots are refused.
CREATE TRIGGER IF NOT EXISTS trg_champ_season_final_snapshot_integrity
BEFORE INSERT ON championship_season_events
WHEN NEW.action='FINALIZE'
BEGIN
  SELECT RAISE(ABORT,'Season snapshot no longer matches scoring ledger')
  WHERE NEW.ledger_event_count != (
    SELECT COUNT(*) FROM championship_scoring_events WHERE season_month=NEW.season_month)
  OR NEW.point_entry_count != (
    SELECT COUNT(*) FROM championship_point_entries WHERE season_month=NEW.season_month)
  OR NEW.signed_points_total != (
    SELECT COALESCE(SUM(points),0) FROM championship_point_entries WHERE season_month=NEW.season_month);
END;

-- New scoring, including compensating reversals, is impossible unless the
-- latest verified lifecycle event is OPEN or REOPEN.
CREATE TRIGGER IF NOT EXISTS trg_champ_scoring_requires_open_season
BEFORE INSERT ON championship_scoring_events
BEGIN
  SELECT RAISE(ABORT,'Championship season is not open for scoring')
  WHERE NOT EXISTS(
    SELECT 1 FROM championship_season_events latest
    WHERE latest.season_month=NEW.season_month
      AND latest.action IN ('OPEN','REOPEN')
      AND NOT EXISTS(
        SELECT 1 FROM championship_season_events child
        WHERE child.previous_event_id=latest.event_id
      )
  );
END;

-- A reviewed exclusion cannot coexist with a new positive scoring award.
-- This guard protects old callers as well as the new Step 04 service.
CREATE TRIGGER IF NOT EXISTS trg_champ_scoring_honors_reviewed_exclusions
BEFORE INSERT ON championship_scoring_events
WHEN NEW.action='AWARD'
BEGIN
  SELECT RAISE(ABORT,'Scoring source has an active reviewed exclusion')
  WHERE EXISTS(
    SELECT 1 FROM championship_season_exclusion_events ex
    WHERE ex.season_month=NEW.season_month
      AND ex.source_namespace=NEW.source_namespace
      AND ex.source_response_id=NEW.source_response_id
      AND ex.action='EXCLUDE'
      AND NOT EXISTS(
        SELECT 1 FROM championship_season_exclusion_events newer
        WHERE newer.previous_event_id=ex.event_id
      )
  );
END;

-- An additional source QBO inserted concurrently with finalization must not
-- be missing from the signed candidate inventory. QBO source updates remain
-- independently checked by the source-alignment audit.
CREATE TRIGGER IF NOT EXISTS trg_champ_season_final_source_inventory
BEFORE INSERT ON championship_season_events
WHEN NEW.action='FINALIZE'
BEGIN
  SELECT RAISE(ABORT,'Source candidate count changed during finalization')
  WHERE NEW.source_candidate_count!=(
    SELECT COUNT(*) FROM qbo_records r
    WHERE COALESCE(NULLIF(r.achievement_date,''),NULLIF(r.booked_date,'')) >= NEW.season_month||'-01'
      AND COALESCE(NULLIF(r.achievement_date,''),NULLIF(r.booked_date,'')) <
        date(NEW.season_month||'-01','+1 month')
  );
END;

-- Exclusions require an open season, signed evidence, and no live independent
-- scoring award for the excluded canonical source.
CREATE TRIGGER IF NOT EXISTS trg_champ_exclusion_requires_open
BEFORE INSERT ON championship_season_exclusion_events
BEGIN
  SELECT RAISE(ABORT,'Cannot revise exclusions while season is locked')
  WHERE NOT EXISTS(
    SELECT 1 FROM championship_season_events latest
    WHERE latest.season_month=NEW.season_month
      AND latest.action IN ('OPEN','REOPEN')
      AND NOT EXISTS(
        SELECT 1 FROM championship_season_events child
        WHERE child.previous_event_id=latest.event_id
      )
  );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_exclusion_chain
BEFORE INSERT ON championship_season_exclusion_events
WHEN NEW.previous_event_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'Exclusion correction must follow same source and alternate action')
  WHERE NOT EXISTS(
    SELECT 1 FROM championship_season_exclusion_events old
    WHERE old.event_id=NEW.previous_event_id
      AND old.season_month=NEW.season_month
      AND old.source_namespace=NEW.source_namespace
      AND old.source_response_id=NEW.source_response_id
      AND old.action!=NEW.action
      AND NOT EXISTS(
        SELECT 1 FROM championship_season_exclusion_events child
        WHERE child.previous_event_id=old.event_id
      )
  );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_exclusion_no_live_award
BEFORE INSERT ON championship_season_exclusion_events
WHEN NEW.action='EXCLUDE'
BEGIN
  SELECT RAISE(ABORT,'Reverse live source award before excluding QBO')
  WHERE EXISTS(
    SELECT 1 FROM championship_scoring_events a
    WHERE a.action='AWARD' AND a.season_month=NEW.season_month
      AND a.canonical_namespace=NEW.source_namespace
      AND a.canonical_response_id=NEW.source_response_id
      AND NOT EXISTS(SELECT 1 FROM championship_scoring_events r
        WHERE r.action='REVERSE' AND r.reverses_event_id=a.event_id)
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_champ_season_no_update
BEFORE UPDATE ON championship_season_events
BEGIN SELECT RAISE(ABORT,'Season lifecycle events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_season_no_delete
BEFORE DELETE ON championship_season_events
BEGIN SELECT RAISE(ABORT,'Season lifecycle events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_exclusion_no_update
BEFORE UPDATE ON championship_season_exclusion_events
BEGIN SELECT RAISE(ABORT,'Season exclusions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_exclusion_no_delete
BEFORE DELETE ON championship_season_exclusion_events
BEGIN SELECT RAISE(ABORT,'Season exclusions are append-only'); END;
