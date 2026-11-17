-- CHUCK Championship Step 03: deterministic production points event ledger.
-- Additive only; migrations must be run after a D1 Time Travel bookmark/backup.
-- No historic backfill, employee grants, scoring inserts or re-assignment.
-- All source proof, equivalence, scoring and points rows are immutable.
-- Rollback of awards is performed by compensating REVERSE events (never DELETE).

CREATE TABLE IF NOT EXISTS championship_qbo_verification_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  source_namespace TEXT NOT NULL CHECK(source_namespace IN ('QFR','CHUCK_SLACK')),
  source_response_id TEXT NOT NULL CHECK(length(trim(source_response_id)) BETWEEN 1 AND 120),
  qbo_kind TEXT NOT NULL CHECK(qbo_kind IN ('NDA','RFQ')),
  action TEXT NOT NULL CHECK(action IN ('VERIFY','REVOKE')),
  supersedes_event_id TEXT UNIQUE REFERENCES championship_qbo_verification_events(event_id),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
  verified_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
  recorded_at_utc TEXT NOT NULL,
  CHECK(action='VERIFY' OR supersedes_event_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_qbo_proof_initial
 ON championship_qbo_verification_events(source_namespace,source_response_id,qbo_kind)
 WHERE supersedes_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_qbo_proof_lookup
 ON championship_qbo_verification_events(source_namespace,source_response_id,qbo_kind,recorded_at_utc DESC);

CREATE TABLE IF NOT EXISTS championship_source_equivalence_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  alias_namespace TEXT NOT NULL CHECK(alias_namespace IN ('QFR','CHUCK_SLACK')),
  alias_response_id TEXT NOT NULL CHECK(length(trim(alias_response_id)) BETWEEN 1 AND 120),
  qbo_kind TEXT NOT NULL CHECK(qbo_kind IN ('Meeting','NDA','RFQ')),
  canonical_namespace TEXT CHECK(canonical_namespace IN ('QFR','CHUCK_SLACK')),
  canonical_response_id TEXT,
  action TEXT NOT NULL CHECK(action IN ('LINK','UNLINK')),
  supersedes_event_id TEXT UNIQUE REFERENCES championship_source_equivalence_events(event_id),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
  verified_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
  recorded_at_utc TEXT NOT NULL,
  CHECK(
    (action='LINK' AND canonical_namespace IS NOT NULL AND
     length(trim(canonical_response_id)) BETWEEN 1 AND 120 AND
     (alias_namespace<>canonical_namespace OR alias_response_id<>canonical_response_id))
    OR
    (action='UNLINK' AND canonical_namespace IS NULL AND canonical_response_id IS NULL
     AND supersedes_event_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_source_equiv_initial
 ON championship_source_equivalence_events(alias_namespace,alias_response_id,qbo_kind)
 WHERE supersedes_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_source_equiv_lookup
 ON championship_source_equivalence_events(alias_namespace,alias_response_id,qbo_kind,recorded_at_utc DESC);

CREATE TABLE IF NOT EXISTS championship_scoring_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('AWARD','REVERSE')),
  reverses_event_id TEXT UNIQUE REFERENCES championship_scoring_events(event_id),
  source_namespace TEXT NOT NULL CHECK(source_namespace IN ('QFR','CHUCK_SLACK')),
  source_response_id TEXT NOT NULL CHECK(length(trim(source_response_id)) BETWEEN 1 AND 120),
  canonical_namespace TEXT NOT NULL CHECK(canonical_namespace IN ('QFR','CHUCK_SLACK')),
  canonical_response_id TEXT NOT NULL CHECK(length(trim(canonical_response_id)) BETWEEN 1 AND 120),
  qbo_kind TEXT NOT NULL CHECK(qbo_kind IN ('Meeting','NDA','RFQ')),
  achievement_date TEXT NOT NULL CHECK(length(achievement_date)=10 AND date(achievement_date)=achievement_date),
  season_month TEXT NOT NULL CHECK(season_month=substr(achievement_date,1,7)),
  week_start TEXT NOT NULL CHECK(length(week_start)=10 AND date(week_start)=week_start),
  sdr_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  atl_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  tl_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  membership_event_id TEXT NOT NULL REFERENCES championship_membership_events(event_id),
  verification_event_id TEXT REFERENCES championship_qbo_verification_events(event_id),
  approval_evidence_ref TEXT NOT NULL CHECK(length(trim(approval_evidence_ref))>=8),
  source_fingerprint TEXT NOT NULL CHECK(length(source_fingerprint)=64),
  rules_version TEXT NOT NULL CHECK(length(trim(rules_version)) BETWEEN 5 AND 48),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
  actor_member_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
  created_at_utc TEXT NOT NULL,
  CHECK((action='AWARD' AND reverses_event_id IS NULL)
     OR(action='REVERSE' AND reverses_event_id IS NOT NULL)),
  CHECK((qbo_kind='Meeting' AND verification_event_id IS NULL)
     OR(qbo_kind IN ('NDA','RFQ') AND verification_event_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_award_material
 ON championship_scoring_events(canonical_namespace,canonical_response_id,qbo_kind,source_fingerprint)
 WHERE action='AWARD';
CREATE INDEX IF NOT EXISTS ix_champ_scoring_source
 ON championship_scoring_events(canonical_namespace,canonical_response_id,qbo_kind,action);
CREATE INDEX IF NOT EXISTS ix_champ_scoring_period
 ON championship_scoring_events(season_month,week_start,action);

CREATE TABLE IF NOT EXISTS championship_point_entries (
  entry_id TEXT PRIMARY KEY NOT NULL,
  scoring_event_id TEXT NOT NULL REFERENCES championship_scoring_events(event_id),
  bucket TEXT NOT NULL CHECK(bucket IN ('DRIVER_PRODUCTION','CONSTRUCTOR_PRODUCTION')),
  member_id TEXT NOT NULL REFERENCES org_people(member_id),
  points INTEGER NOT NULL CHECK(points IN (-10,10)),
  achievement_date TEXT NOT NULL,
  season_month TEXT NOT NULL,
  week_start TEXT NOT NULL,
  created_at_utc TEXT NOT NULL,
  UNIQUE(scoring_event_id,bucket)
);
CREATE INDEX IF NOT EXISTS ix_champ_points_period
 ON championship_point_entries(season_month,week_start,bucket,member_id);

-- Proof and equivalence corrections may only supersede prior events for the
-- exact same (source namespace, Response ID, achievement type). No branching.
CREATE TRIGGER IF NOT EXISTS trg_champ_proof_replace_scope
BEFORE INSERT ON championship_qbo_verification_events
WHEN NEW.supersedes_event_id IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'Verification correction must supersede same source and QBO type')
 WHERE NOT EXISTS(
   SELECT 1 FROM championship_qbo_verification_events x
   WHERE x.event_id=NEW.supersedes_event_id
   AND x.source_namespace=NEW.source_namespace
   AND x.source_response_id=NEW.source_response_id
   AND x.qbo_kind=NEW.qbo_kind
   AND NOT EXISTS(SELECT 1 FROM championship_qbo_verification_events child
                  WHERE child.supersedes_event_id=x.event_id)
 );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_equiv_replace_scope
BEFORE INSERT ON championship_source_equivalence_events
WHEN NEW.supersedes_event_id IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'Equivalence correction must supersede current event for same alias')
 WHERE NOT EXISTS(
   SELECT 1 FROM championship_source_equivalence_events x
   WHERE x.event_id=NEW.supersedes_event_id
   AND x.alias_namespace=NEW.alias_namespace
   AND x.alias_response_id=NEW.alias_response_id
   AND x.qbo_kind=NEW.qbo_kind
   AND NOT EXISTS(SELECT 1 FROM championship_source_equivalence_events child
                  WHERE child.supersedes_event_id=x.event_id)
 );
END;
-- A source already holding positive points cannot be relabelled as a duplicate
-- without FIRST appending a compensating reversal for that source.
CREATE TRIGGER IF NOT EXISTS trg_champ_equiv_no_live_alias
BEFORE INSERT ON championship_source_equivalence_events
WHEN NEW.action='LINK'
BEGIN
 SELECT RAISE(ABORT,'Reverse prior independently awarded alias before linking')
 WHERE EXISTS(
   SELECT 1 FROM championship_scoring_events a
   WHERE a.action='AWARD'
     AND a.canonical_namespace=NEW.alias_namespace
     AND a.canonical_response_id=NEW.alias_response_id
     AND a.qbo_kind=NEW.qbo_kind
     AND NOT EXISTS(
       SELECT 1 FROM championship_scoring_events r
       WHERE r.action='REVERSE' AND r.reverses_event_id=a.event_id
     )
 );
END;

-- Exactly one live AWARD per canonical achievement, even when two sources
-- race with different snapshots or fingerprint values.
CREATE TRIGGER IF NOT EXISTS trg_champ_single_live_award
BEFORE INSERT ON championship_scoring_events
WHEN NEW.action='AWARD'
BEGIN
 SELECT RAISE(ABORT,'Canonical QBO already has a live scoring award')
 WHERE EXISTS(
   SELECT 1 FROM championship_scoring_events a
   WHERE a.action='AWARD'
     AND a.canonical_namespace=NEW.canonical_namespace
     AND a.canonical_response_id=NEW.canonical_response_id
     AND a.qbo_kind=NEW.qbo_kind
     AND NOT EXISTS(
       SELECT 1 FROM championship_scoring_events r
       WHERE r.action='REVERSE' AND r.reverses_event_id=a.event_id
     )
 );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_reverse_matches_award
BEFORE INSERT ON championship_scoring_events
WHEN NEW.action='REVERSE'
BEGIN
 SELECT RAISE(ABORT,'Reversal must preserve original attribution and source material')
 WHERE NOT EXISTS(
   SELECT 1 FROM championship_scoring_events a
   WHERE a.event_id=NEW.reverses_event_id AND a.action='AWARD'
   AND a.source_namespace=NEW.source_namespace
   AND a.source_response_id=NEW.source_response_id
   AND a.canonical_namespace=NEW.canonical_namespace
   AND a.canonical_response_id=NEW.canonical_response_id
   AND a.qbo_kind=NEW.qbo_kind
   AND a.achievement_date=NEW.achievement_date
   AND a.season_month=NEW.season_month
   AND a.week_start=NEW.week_start
   AND a.sdr_member_id=NEW.sdr_member_id
   AND a.atl_member_id=NEW.atl_member_id
   AND a.tl_member_id=NEW.tl_member_id
   AND a.membership_event_id=NEW.membership_event_id
   AND a.source_fingerprint=NEW.source_fingerprint
   AND a.rules_version=NEW.rules_version
   AND a.approval_evidence_ref=NEW.approval_evidence_ref
   AND a.verification_event_id IS NEW.verification_event_id
 );
END;
CREATE TRIGGER IF NOT EXISTS trg_champ_entry_matches_scoring
BEFORE INSERT ON championship_point_entries
BEGIN
 SELECT RAISE(ABORT,'Points entry must match its immutable scoring event')
 WHERE NOT EXISTS(
   SELECT 1 FROM championship_scoring_events s
   WHERE s.event_id=NEW.scoring_event_id
     AND NEW.points=CASE WHEN s.action='AWARD' THEN 10 ELSE -10 END
     AND NEW.member_id=CASE WHEN NEW.bucket='DRIVER_PRODUCTION' THEN s.sdr_member_id ELSE s.atl_member_id END
     AND NEW.achievement_date=s.achievement_date
     AND NEW.season_month=s.season_month
     AND NEW.week_start=s.week_start
     AND NEW.created_at_utc=s.created_at_utc
 );
END;

-- These five tables are immutable; correction is exclusively append-only.
CREATE TRIGGER IF NOT EXISTS trg_champ_proof_no_update BEFORE UPDATE ON championship_qbo_verification_events
BEGIN SELECT RAISE(ABORT,'Championship proof is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_proof_no_delete BEFORE DELETE ON championship_qbo_verification_events
BEGIN SELECT RAISE(ABORT,'Championship proof is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_equiv_no_update BEFORE UPDATE ON championship_source_equivalence_events
BEGIN SELECT RAISE(ABORT,'Championship equivalence is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_equiv_no_delete BEFORE DELETE ON championship_source_equivalence_events
BEGIN SELECT RAISE(ABORT,'Championship equivalence is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_score_no_update BEFORE UPDATE ON championship_scoring_events
BEGIN SELECT RAISE(ABORT,'Championship scoring is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_score_no_delete BEFORE DELETE ON championship_scoring_events
BEGIN SELECT RAISE(ABORT,'Championship scoring is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_points_no_update BEFORE UPDATE ON championship_point_entries
BEGIN SELECT RAISE(ABORT,'Championship points are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_points_no_delete BEFORE DELETE ON championship_point_entries
BEGIN SELECT RAISE(ABORT,'Championship points are append-only'); END;
