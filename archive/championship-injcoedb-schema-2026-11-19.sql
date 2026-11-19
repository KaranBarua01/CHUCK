-- CHUCK Championship rollback schema archive (inactive)
-- Archived before production removal on 2026-11-19
-- Source D1 injcoedb / 25 EMPTY tables, 83 triggers, 36 explicit indexes.
-- Original 14 pre-2026-10-07 tables intentionally excluded.
-- Rollback requires explicit controlled review; do not run automatically in production.

-- table championship_challenge_caps
CREATE TABLE championship_challenge_caps (
 season_month TEXT PRIMARY KEY CHECK(season_month GLOB '????-??'),
 cap_points_per_atl INTEGER NOT NULL CHECK(cap_points_per_atl BETWEEN 2 AND 100 AND cap_points_per_atl%2=0),
 approved_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 approved_at_utc TEXT NOT NULL,
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 rules_version TEXT NOT NULL CHECK(rules_version='CHAMPIONSHIP-CHALLENGE-1.0')
);

-- table championship_challenge_decisions
CREATE TABLE championship_challenge_decisions (
 event_id TEXT PRIMARY KEY,
 challenge_id TEXT NOT NULL UNIQUE REFERENCES championship_challenges(challenge_id),
 action TEXT NOT NULL CHECK(action IN ('ACCEPT','DECLINE','CANCEL')),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 recorded_at_utc TEXT NOT NULL
);

-- table championship_challenge_disputes
CREATE TABLE championship_challenge_disputes (
 event_id TEXT PRIMARY KEY,
 challenge_id TEXT NOT NULL REFERENCES championship_challenges(challenge_id),
 action TEXT NOT NULL CHECK(action IN ('OPEN','RESOLVE')),
 previous_event_id TEXT UNIQUE REFERENCES championship_challenge_disputes(event_id),
 outcome TEXT CHECK(outcome IN ('CONFIRMED','CORRECTED')),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 16 AND 500),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 recorded_at_utc TEXT NOT NULL,
 CHECK((action='OPEN' AND outcome IS NULL) OR
  (action='RESOLVE' AND outcome IS NOT NULL AND previous_event_id IS NOT NULL))
);

-- table championship_challenge_participants
CREATE TABLE championship_challenge_participants (
 challenge_id TEXT NOT NULL REFERENCES championship_challenges(challenge_id),
 season_month TEXT NOT NULL,
 week_start TEXT NOT NULL,
 sdr_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 position TEXT NOT NULL CHECK(position IN ('CHALLENGER','OPPONENT')),
 PRIMARY KEY(challenge_id,position),
 UNIQUE(challenge_id,sdr_member_id),
 UNIQUE(season_month,week_start,sdr_member_id)
);

-- table championship_challenge_requests
CREATE TABLE championship_challenge_requests (
 request_id TEXT PRIMARY KEY CHECK(length(request_id)=36),
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 action TEXT NOT NULL CHECK(length(action) BETWEEN 5 AND 30),
 target_ref TEXT NOT NULL CHECK(length(target_ref) BETWEEN 7 AND 110),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 recorded_at_utc TEXT NOT NULL
);

-- table championship_challenge_results
CREATE TABLE championship_challenge_results (
 event_id TEXT PRIMARY KEY,
 challenge_id TEXT NOT NULL REFERENCES championship_challenges(challenge_id),
 action TEXT NOT NULL CHECK(action IN ('SETTLE','REVERSE')),
 previous_event_id TEXT UNIQUE REFERENCES championship_challenge_results(event_id),
 winner_sdr_id TEXT REFERENCES org_people(member_id),
 beneficiary_atl_id TEXT REFERENCES org_people(member_id),
 constructor_bonus_points INTEGER NOT NULL CHECK(constructor_bonus_points IN (-2,0,2)),
 challenger_verified_qbos INTEGER NOT NULL CHECK(challenger_verified_qbos>=0),
 opponent_verified_qbos INTEGER NOT NULL CHECK(opponent_verified_qbos>=0),
 production_snapshot_sha256 TEXT NOT NULL CHECK(length(production_snapshot_sha256)=64),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 16 AND 500),
 recorded_at_utc TEXT NOT NULL,
 CHECK((winner_sdr_id IS NULL AND beneficiary_atl_id IS NULL AND challenger_verified_qbos=opponent_verified_qbos)
    OR (winner_sdr_id IS NOT NULL AND beneficiary_atl_id IS NOT NULL
      AND challenger_verified_qbos<>opponent_verified_qbos)),
 CHECK((action='SETTLE' AND constructor_bonus_points IN (0,2))
    OR (action='REVERSE' AND constructor_bonus_points IN (0,-2)))
);

-- table championship_challenges
CREATE TABLE championship_challenges (
 challenge_id TEXT PRIMARY KEY CHECK(length(challenge_id) BETWEEN 20 AND 100),
 season_month TEXT NOT NULL CHECK(season_month GLOB '????-??'),
 week_start TEXT NOT NULL CHECK(date(week_start)=week_start),
 race_from TEXT NOT NULL CHECK(date(race_from)=race_from),
 race_to TEXT NOT NULL CHECK(date(race_to)=race_to AND race_to>=race_from),
 challenger_sdr_id TEXT NOT NULL REFERENCES org_people(member_id),
 opponent_sdr_id TEXT NOT NULL REFERENCES org_people(member_id),
 challenger_atl_id TEXT NOT NULL REFERENCES org_people(member_id),
 opponent_atl_id TEXT NOT NULL REFERENCES org_people(member_id),
 tl_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 challenger_membership_event TEXT NOT NULL REFERENCES championship_membership_events(event_id),
 opponent_membership_event TEXT NOT NULL REFERENCES championship_membership_events(event_id),
 invited_at_utc TEXT NOT NULL,
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 CHECK(challenger_sdr_id<>opponent_sdr_id AND challenger_atl_id<>opponent_atl_id),
 CHECK(substr(race_from,1,7)=season_month AND substr(race_to,1,7)=season_month)
);

-- table championship_client_alias_events
CREATE TABLE championship_client_alias_events (
  event_id TEXT PRIMARY KEY CHECK(length(event_id)>=16),
  alias_norm TEXT NOT NULL CHECK(length(alias_norm) BETWEEN 2 AND 160
    AND alias_norm=lower(trim(alias_norm))),
  canonical_account TEXT NOT NULL CHECK(length(trim(canonical_account)) BETWEEN 2 AND 160),
  action TEXT NOT NULL CHECK(action IN ('VERIFY','REVOKE')),
  effective_on TEXT NOT NULL CHECK(effective_on GLOB '????-??-??' AND length(effective_on)=10),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
  reviewed_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  recorded_at_utc TEXT NOT NULL,
  UNIQUE(alias_norm,effective_on)
);

-- table championship_client_opportunity_events
CREATE TABLE championship_client_opportunity_events (
  event_id TEXT PRIMARY KEY CHECK(length(event_id)>=16),
  opportunity_key TEXT NOT NULL CHECK(length(opportunity_key) BETWEEN 12 AND 120),
  scoring_event_id TEXT NOT NULL REFERENCES championship_scoring_events(event_id),
  canonical_account TEXT NOT NULL CHECK(length(trim(canonical_account)) BETWEEN 2 AND 160),
  action TEXT NOT NULL CHECK(action IN ('LINK','REVOKE')),
  effective_on TEXT NOT NULL CHECK(effective_on GLOB '????-??-??' AND length(effective_on)=10),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
  reviewed_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  recorded_at_utc TEXT NOT NULL,
  UNIQUE(opportunity_key,scoring_event_id,effective_on)
);

-- table championship_client_threshold_events
CREATE TABLE championship_client_threshold_events (
  event_id TEXT PRIMARY KEY CHECK(length(event_id)>=16),
  canonical_account TEXT NOT NULL CHECK(length(trim(canonical_account)) BETWEEN 2 AND 160),
  metric TEXT NOT NULL CHECK(metric='INACTIVITY_CALENDAR_DAYS'),
  action TEXT NOT NULL CHECK(action IN ('APPROVE','REVOKE')),
  threshold_days INTEGER CHECK(threshold_days BETWEEN 7 AND 120),
  effective_on TEXT NOT NULL CHECK(effective_on GLOB '????-??-??' AND length(effective_on)=10),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
  approved_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  recorded_at_utc TEXT NOT NULL,
  UNIQUE(canonical_account,metric,effective_on),
  CHECK(action='REVOKE' OR threshold_days IS NOT NULL)
);

-- table championship_hall_of_fame
CREATE TABLE championship_hall_of_fame (
 event_id TEXT PRIMARY KEY,
 season_month TEXT NOT NULL,
 finalization_event_id TEXT NOT NULL UNIQUE REFERENCES championship_season_events(event_id),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)=1),
 snapshot_sha256 TEXT NOT NULL CHECK(length(snapshot_sha256)=64),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 recorded_at_utc TEXT NOT NULL
);

-- table championship_identity_events
CREATE TABLE championship_identity_events (
  event_id TEXT PRIMARY KEY NOT NULL CHECK(length(event_id) BETWEEN 16 AND 128),
  alias_kind TEXT NOT NULL DEFAULT 'EMAIL' CHECK(alias_kind='EMAIL'),
  alias_norm TEXT NOT NULL CHECK(alias_norm=lower(trim(alias_norm)) AND instr(alias_norm,'@')>1),
  member_id TEXT REFERENCES org_people(member_id),
  action TEXT NOT NULL CHECK(action IN ('VERIFY','REVOKE')),
  effective_on TEXT NOT NULL CHECK(length(effective_on)=10 AND date(effective_on)=effective_on),
  supersedes_event_id TEXT UNIQUE REFERENCES championship_identity_events(event_id),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
  verified_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
  recorded_at_utc TEXT NOT NULL,
  CHECK ((action='VERIFY' AND member_id IS NOT NULL) OR
         (action='REVOKE' AND member_id IS NULL))
);

-- table championship_membership_events
CREATE TABLE championship_membership_events (
  event_id TEXT PRIMARY KEY NOT NULL CHECK(length(event_id) BETWEEN 16 AND 128),
  sdr_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  atl_member_id TEXT REFERENCES org_people(member_id),
  tl_member_id TEXT REFERENCES org_people(member_id),
  action TEXT NOT NULL CHECK(action IN ('ASSIGN','UNASSIGN')),
  effective_on TEXT NOT NULL CHECK(length(effective_on)=10 AND date(effective_on)=effective_on),
  supersedes_event_id TEXT UNIQUE REFERENCES championship_membership_events(event_id),
  evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>=8),
  verified_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
  reason TEXT NOT NULL CHECK(length(trim(reason))>=12),
  recorded_at_utc TEXT NOT NULL,
  CHECK ((action='ASSIGN' AND atl_member_id IS NOT NULL
          AND tl_member_id IS NOT NULL AND sdr_member_id<>atl_member_id
          AND sdr_member_id<>tl_member_id AND atl_member_id<>tl_member_id)
      OR (action='UNASSIGN' AND atl_member_id IS NULL AND tl_member_id IS NULL))
);

-- table championship_ops_events
CREATE TABLE championship_ops_events (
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

-- table championship_point_entries
CREATE TABLE championship_point_entries (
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

-- table championship_qbo_verification_events
CREATE TABLE championship_qbo_verification_events (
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

-- table championship_race_locks
CREATE TABLE championship_race_locks (
 event_id TEXT PRIMARY KEY,
 season_month TEXT NOT NULL,
 week_start TEXT NOT NULL CHECK(date(week_start)=week_start),
 race_to TEXT NOT NULL CHECK(date(race_to)=race_to),
 action TEXT NOT NULL CHECK(action IN ('LOCK','UNLOCK')),
 previous_event_id TEXT UNIQUE REFERENCES championship_race_locks(event_id),
 snapshot_sha256 TEXT NOT NULL CHECK(length(snapshot_sha256)=64),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 16 AND 500),
 recorded_at_utc TEXT NOT NULL
);

-- table championship_sagi_identity_events
CREATE TABLE championship_sagi_identity_events (
 event_id TEXT PRIMARY KEY NOT NULL,
 workspace_label TEXT NOT NULL CHECK(length(trim(workspace_label)) BETWEEN 2 AND 100),
 source_sdr_name TEXT NOT NULL CHECK(length(trim(source_sdr_name)) BETWEEN 2 AND 120
   AND lower(trim(source_sdr_name)) NOT IN ('unassigned','unknown','unmarked','n/a','na')),
 sdr_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 action TEXT NOT NULL CHECK(action IN ('LINK','REVOKE')),
 effective_on TEXT NOT NULL CHECK(length(effective_on)=10 AND effective_on GLOB '????-??-??'),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 reviewed_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 recorded_at_utc TEXT NOT NULL,
 UNIQUE(workspace_label,source_sdr_name,effective_on)
);

-- table championship_scoring_events
CREATE TABLE championship_scoring_events (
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

-- table championship_season_events
CREATE TABLE championship_season_events (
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

-- table championship_season_exclusion_events
CREATE TABLE championship_season_exclusion_events (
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

-- table championship_source_equivalence_events
CREATE TABLE championship_source_equivalence_events (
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

-- table championship_target_events
CREATE TABLE championship_target_events (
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

-- table championship_workday_calendar_events
CREATE TABLE championship_workday_calendar_events (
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

-- table championship_workday_exception_events
CREATE TABLE championship_workday_exception_events (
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

-- index idx_champ_client_alias_asof
CREATE INDEX idx_champ_client_alias_asof
  ON championship_client_alias_events(alias_norm,effective_on);

-- index idx_champ_client_opp_account
CREATE INDEX idx_champ_client_opp_account
  ON championship_client_opportunity_events(canonical_account,opportunity_key,effective_on);

-- index idx_champ_client_threshold_account
CREATE INDEX idx_champ_client_threshold_account
  ON championship_client_threshold_events(canonical_account,effective_on);

-- index idx_champ_sagi_identity_lookup
CREATE INDEX idx_champ_sagi_identity_lookup ON championship_sagi_identity_events(workspace_label,source_sdr_name,effective_on);

-- index idx_champ_sagi_identity_person
CREATE INDEX idx_champ_sagi_identity_person ON championship_sagi_identity_events(sdr_member_id,effective_on);

-- index ix_champ_bonus_by_atl
CREATE INDEX ix_champ_bonus_by_atl
 ON championship_challenge_results(beneficiary_atl_id,action);

-- index ix_champ_calendar_lookup
CREATE INDEX ix_champ_calendar_lookup
 ON championship_workday_calendar_events(season_month,created_at_utc DESC);

-- index ix_champ_challenge_race
CREATE INDEX ix_champ_challenge_race
 ON championship_challenges(season_month,week_start);

-- index ix_champ_exception_lookup
CREATE INDEX ix_champ_exception_lookup
 ON championship_workday_exception_events(season_month,subject_member_id,work_date);

-- index ix_champ_exclusion_lookup
CREATE INDEX ix_champ_exclusion_lookup
  ON championship_season_exclusion_events(season_month,source_namespace,source_response_id);

-- index ix_champ_identity_time
CREATE INDEX ix_champ_identity_time
  ON championship_identity_events(alias_norm,effective_on DESC);

-- index ix_champ_membership_time
CREATE INDEX ix_champ_membership_time
  ON championship_membership_events(sdr_member_id,effective_on DESC);

-- index ix_champ_ops_owner
CREATE INDEX ix_champ_ops_owner
 ON championship_ops_events(owner_member_id,recorded_at_utc);

-- index ix_champ_ops_scope
CREATE INDEX ix_champ_ops_scope
 ON championship_ops_events(scope_kind,scope_ref,recorded_at_utc);

-- index ix_champ_ops_stage
CREATE INDEX ix_champ_ops_stage
 ON championship_ops_events(stage,recorded_at_utc);

-- index ix_champ_points_period
CREATE INDEX ix_champ_points_period
 ON championship_point_entries(season_month,week_start,bucket,member_id);

-- index ix_champ_qbo_proof_lookup
CREATE INDEX ix_champ_qbo_proof_lookup
 ON championship_qbo_verification_events(source_namespace,source_response_id,qbo_kind,recorded_at_utc DESC);

-- index ix_champ_scoring_period
CREATE INDEX ix_champ_scoring_period
 ON championship_scoring_events(season_month,week_start,action);

-- index ix_champ_scoring_source
CREATE INDEX ix_champ_scoring_source
 ON championship_scoring_events(canonical_namespace,canonical_response_id,qbo_kind,action);

-- index ix_champ_season_history
CREATE INDEX ix_champ_season_history
  ON championship_season_events(season_month,created_at_utc DESC);

-- index ix_champ_source_equiv_lookup
CREATE INDEX ix_champ_source_equiv_lookup
 ON championship_source_equivalence_events(alias_namespace,alias_response_id,qbo_kind,recorded_at_utc DESC);

-- index ix_champ_target_lookup
CREATE INDEX ix_champ_target_lookup
 ON championship_target_events(season_month,target_kind,target_member_id,created_at_utc DESC);

-- index ux_champ_award_material
CREATE UNIQUE INDEX ux_champ_award_material
 ON championship_scoring_events(canonical_namespace,canonical_response_id,qbo_kind,source_fingerprint)
 WHERE action='AWARD';

-- index ux_champ_calendar_root
CREATE UNIQUE INDEX ux_champ_calendar_root
 ON championship_workday_calendar_events(season_month)
 WHERE previous_event_id IS NULL;

-- index ux_champ_dispute_origin
CREATE UNIQUE INDEX ux_champ_dispute_origin
 ON championship_challenge_disputes(challenge_id) WHERE previous_event_id IS NULL;

-- index ux_champ_exception_root
CREATE UNIQUE INDEX ux_champ_exception_root
 ON championship_workday_exception_events(season_month,subject_member_id,work_date)
 WHERE previous_event_id IS NULL;

-- index ux_champ_exclusion_root
CREATE UNIQUE INDEX ux_champ_exclusion_root
  ON championship_season_exclusion_events(season_month,source_namespace,source_response_id)
  WHERE previous_event_id IS NULL;

-- index ux_champ_identity_initial
CREATE UNIQUE INDEX ux_champ_identity_initial
  ON championship_identity_events(alias_norm,effective_on)
  WHERE supersedes_event_id IS NULL;

-- index ux_champ_membership_initial
CREATE UNIQUE INDEX ux_champ_membership_initial
  ON championship_membership_events(sdr_member_id,effective_on)
  WHERE supersedes_event_id IS NULL;

-- index ux_champ_ops_case_origin
CREATE UNIQUE INDEX ux_champ_ops_case_origin
 ON championship_ops_events(case_id) WHERE previous_event_id IS NULL;

-- index ux_champ_qbo_proof_initial
CREATE UNIQUE INDEX ux_champ_qbo_proof_initial
 ON championship_qbo_verification_events(source_namespace,source_response_id,qbo_kind)
 WHERE supersedes_event_id IS NULL;

-- index ux_champ_race_lock_origin
CREATE UNIQUE INDEX ux_champ_race_lock_origin
 ON championship_race_locks(season_month,week_start) WHERE previous_event_id IS NULL;

-- index ux_champ_result_initial
CREATE UNIQUE INDEX ux_champ_result_initial
 ON championship_challenge_results(challenge_id) WHERE previous_event_id IS NULL;

-- index ux_champ_season_root
CREATE UNIQUE INDEX ux_champ_season_root
  ON championship_season_events(season_month) WHERE previous_event_id IS NULL;

-- index ux_champ_source_equiv_initial
CREATE UNIQUE INDEX ux_champ_source_equiv_initial
 ON championship_source_equivalence_events(alias_namespace,alias_response_id)
 WHERE supersedes_event_id IS NULL;

-- index ux_champ_target_root
CREATE UNIQUE INDEX ux_champ_target_root
 ON championship_target_events(season_month,target_kind,target_member_id)
 WHERE previous_event_id IS NULL;

-- trigger trg_champ_calendar_chain
CREATE TRIGGER trg_champ_calendar_chain
BEFORE INSERT ON championship_workday_calendar_events WHEN NEW.previous_event_id IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'Calendar revision must follow the same month')
 WHERE NOT EXISTS(
  SELECT 1 FROM championship_workday_calendar_events old
  WHERE old.event_id=NEW.previous_event_id AND old.season_month=NEW.season_month
   AND NOT EXISTS(SELECT 1 FROM championship_workday_calendar_events nxt WHERE nxt.previous_event_id=old.event_id)
 );
END;

-- trigger trg_champ_calendar_day_integrity
CREATE TRIGGER trg_champ_calendar_day_integrity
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

-- trigger trg_champ_calendar_no_delete
CREATE TRIGGER trg_champ_calendar_no_delete
BEFORE DELETE ON championship_workday_calendar_events
BEGIN SELECT RAISE(ABORT,'Championship calendars are append-only'); END;

-- trigger trg_champ_calendar_no_final_change
CREATE TRIGGER trg_champ_calendar_no_final_change
BEFORE INSERT ON championship_workday_calendar_events
BEGIN
 SELECT RAISE(ABORT,'Calendar cannot change during a finalized season')
 WHERE EXISTS(
  SELECT 1 FROM championship_season_events s
  WHERE s.season_month=NEW.season_month AND s.action='FINALIZE'
   AND NOT EXISTS(SELECT 1 FROM championship_season_events next WHERE next.previous_event_id=s.event_id)
 );
END;

-- trigger trg_champ_calendar_no_update
CREATE TRIGGER trg_champ_calendar_no_update
BEFORE UPDATE ON championship_workday_calendar_events
BEGIN SELECT RAISE(ABORT,'Championship calendars are append-only'); END;

-- trigger trg_champ_challenge_decision
CREATE TRIGGER trg_champ_challenge_decision
 BEFORE INSERT ON championship_challenge_decisions BEGIN
 SELECT RAISE(ABORT,'Decision must precede the weekly race and come from the invitee or inviter')
 WHERE NOT EXISTS(SELECT 1 FROM championship_challenges c
  WHERE c.challenge_id=NEW.challenge_id
  AND substr(NEW.recorded_at_utc,1,10)<c.race_from
  AND NEW.actor_member_id=CASE WHEN NEW.action='CANCEL' THEN c.challenger_sdr_id ELSE c.opponent_sdr_id END);
 END;

-- trigger trg_champ_challenge_dispute_chain
CREATE TRIGGER trg_champ_challenge_dispute_chain BEFORE INSERT
 ON championship_challenge_disputes BEGIN
 SELECT RAISE(ABORT,'Invalid dispute state or missing corrected result evidence')
 WHERE (NEW.action='OPEN' AND (NEW.previous_event_id IS NOT NULL OR EXISTS(
  SELECT 1 FROM championship_challenge_disputes d WHERE d.challenge_id=NEW.challenge_id)))
 OR (NEW.action='RESOLVE' AND NOT EXISTS(SELECT 1 FROM championship_challenge_disputes d
  WHERE d.event_id=NEW.previous_event_id AND d.challenge_id=NEW.challenge_id
   AND d.action='OPEN' AND NOT EXISTS(SELECT 1 FROM championship_challenge_disputes next
    WHERE next.previous_event_id=d.event_id)))
 OR (NEW.action='RESOLVE' AND NEW.outcome='CORRECTED' AND NOT EXISTS(
  SELECT 1 FROM championship_challenge_results r WHERE r.challenge_id=NEW.challenge_id
  AND r.action='SETTLE' AND r.previous_event_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM championship_challenge_results next WHERE next.previous_event_id=r.event_id)));
 END;

-- trigger trg_champ_challenge_invite_race_locked
CREATE TRIGGER trg_champ_challenge_invite_race_locked BEFORE INSERT
 ON championship_challenges BEGIN
 SELECT RAISE(ABORT,'Race already locked')
 WHERE EXISTS(SELECT 1 FROM championship_race_locks lock
  WHERE lock.season_month=NEW.season_month AND lock.week_start=NEW.week_start
   AND lock.action='LOCK'
   AND NOT EXISTS(SELECT 1 FROM championship_race_locks next WHERE next.previous_event_id=lock.event_id));
 END;

-- trigger trg_champ_challenge_participant_match
CREATE TRIGGER trg_champ_challenge_participant_match
 BEFORE INSERT ON championship_challenge_participants BEGIN
 SELECT RAISE(ABORT,'Challenge participant must match the immutable invitation')
 WHERE NOT EXISTS(SELECT 1 FROM championship_challenges c
  WHERE c.challenge_id=NEW.challenge_id AND c.season_month=NEW.season_month
   AND c.week_start=NEW.week_start
   AND NEW.sdr_member_id=CASE WHEN NEW.position='CHALLENGER' THEN c.challenger_sdr_id ELSE c.opponent_sdr_id END);
 END;

-- trigger trg_champ_challenge_requests_immutable_d
CREATE TRIGGER trg_champ_challenge_requests_immutable_d BEFORE DELETE ON championship_challenge_requests BEGIN SELECT RAISE(ABORT,'Step10 request history is immutable'); END;

-- trigger trg_champ_challenge_requests_immutable_u
CREATE TRIGGER trg_champ_challenge_requests_immutable_u BEFORE UPDATE ON championship_challenge_requests BEGIN SELECT RAISE(ABORT,'Step10 request history is immutable'); END;

-- trigger trg_champ_challenge_result_guard
CREATE TRIGGER trg_champ_challenge_result_guard
 BEFORE INSERT ON championship_challenge_results BEGIN
 SELECT RAISE(ABORT,'Only accepted signed challenges may settle or reverse')
 WHERE NOT EXISTS(SELECT 1 FROM championship_challenges c
   JOIN championship_challenge_decisions d ON d.challenge_id=c.challenge_id AND d.action='ACCEPT'
   WHERE c.challenge_id=NEW.challenge_id)
 OR EXISTS(SELECT 1 FROM championship_challenge_results r
   WHERE r.challenge_id=NEW.challenge_id AND NOT EXISTS(
    SELECT 1 FROM championship_challenge_results next WHERE next.previous_event_id=r.event_id)
   AND (NEW.previous_event_id IS NULL OR r.event_id<>NEW.previous_event_id))
 OR (NEW.action='REVERSE' AND NOT EXISTS(
   SELECT 1 FROM championship_challenge_results prior WHERE prior.event_id=NEW.previous_event_id
    AND prior.challenge_id=NEW.challenge_id AND prior.action='SETTLE'
    AND NEW.constructor_bonus_points=-prior.constructor_bonus_points
    AND NEW.winner_sdr_id IS prior.winner_sdr_id
    AND NEW.beneficiary_atl_id IS prior.beneficiary_atl_id
    AND NEW.challenger_verified_qbos=prior.challenger_verified_qbos
    AND NEW.opponent_verified_qbos=prior.opponent_verified_qbos
    AND NEW.production_snapshot_sha256=prior.production_snapshot_sha256))
 OR (NEW.action='SETTLE' AND NEW.previous_event_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM championship_challenge_results prior WHERE prior.event_id=NEW.previous_event_id
   AND prior.challenge_id=NEW.challenge_id AND prior.action='REVERSE'))
 OR (NEW.action='SETTLE' AND NOT EXISTS(SELECT 1 FROM championship_challenges c
  WHERE c.challenge_id=NEW.challenge_id
  AND substr(NEW.recorded_at_utc,1,10)>c.race_to))
 OR (NEW.action='SETTLE' AND NOT EXISTS(SELECT 1 FROM championship_challenge_caps cap
  JOIN championship_challenges c ON c.season_month=cap.season_month
  WHERE c.challenge_id=NEW.challenge_id))
 OR EXISTS(SELECT 1 FROM championship_challenges c
   JOIN championship_race_locks lock ON lock.season_month=c.season_month
      AND lock.week_start=c.week_start
   WHERE c.challenge_id=NEW.challenge_id AND lock.action='LOCK'
    AND NOT EXISTS(SELECT 1 FROM championship_race_locks next WHERE next.previous_event_id=lock.event_id));
 END;

-- trigger trg_champ_challenge_settlement_truth
CREATE TRIGGER trg_champ_challenge_settlement_truth
 BEFORE INSERT ON championship_challenge_results WHEN NEW.action='SETTLE' BEGIN
 SELECT RAISE(ABORT,'Challenge result conflicts with verified QBO award ledger')
 WHERE NOT EXISTS(
  SELECT 1 FROM championship_challenges c WHERE c.challenge_id=NEW.challenge_id
  AND NEW.challenger_verified_qbos=(
   SELECT COUNT(*) FROM championship_scoring_events a WHERE a.action='AWARD'
   AND a.season_month=c.season_month AND a.sdr_member_id=c.challenger_sdr_id
   AND a.achievement_date BETWEEN c.race_from AND c.race_to
   AND NOT EXISTS(SELECT 1 FROM championship_scoring_events rev
      WHERE rev.action='REVERSE' AND rev.reverses_event_id=a.event_id))
  AND NEW.opponent_verified_qbos=(
   SELECT COUNT(*) FROM championship_scoring_events a WHERE a.action='AWARD'
   AND a.season_month=c.season_month AND a.sdr_member_id=c.opponent_sdr_id
   AND a.achievement_date BETWEEN c.race_from AND c.race_to
   AND NOT EXISTS(SELECT 1 FROM championship_scoring_events rev
      WHERE rev.action='REVERSE' AND rev.reverses_event_id=a.event_id))
  AND NEW.winner_sdr_id IS CASE WHEN NEW.challenger_verified_qbos>NEW.opponent_verified_qbos
   THEN c.challenger_sdr_id WHEN NEW.opponent_verified_qbos>NEW.challenger_verified_qbos
   THEN c.opponent_sdr_id ELSE NULL END
  AND NEW.beneficiary_atl_id IS CASE WHEN NEW.challenger_verified_qbos>NEW.opponent_verified_qbos
   THEN c.challenger_atl_id WHEN NEW.opponent_verified_qbos>NEW.challenger_verified_qbos
   THEN c.opponent_atl_id ELSE NULL END);
 SELECT RAISE(ABORT,'Constructor bonus cap exceeded or wrongly withheld')
 WHERE NEW.winner_sdr_id IS NOT NULL AND
 NOT EXISTS(SELECT 1 FROM championship_challenges c
  JOIN championship_challenge_caps cap ON cap.season_month=c.season_month
  WHERE c.challenge_id=NEW.challenge_id AND
  NEW.constructor_bonus_points=CASE WHEN (
   SELECT COALESCE(SUM(r.constructor_bonus_points),0)
   FROM championship_challenge_results r JOIN championship_challenges prior
    ON prior.challenge_id=r.challenge_id
   WHERE prior.season_month=c.season_month AND r.beneficiary_atl_id=NEW.beneficiary_atl_id
   )+2<=cap.cap_points_per_atl THEN 2 ELSE 0 END);
 SELECT RAISE(ABORT,'No bonus permitted for a tied challenge')
 WHERE NEW.winner_sdr_id IS NULL AND NEW.constructor_bonus_points<>0;
 END;

-- trigger trg_champ_client_alias_no_delete
CREATE TRIGGER trg_champ_client_alias_no_delete
BEFORE DELETE ON championship_client_alias_events
BEGIN SELECT RAISE(ABORT,'Client alias events are append-only'); END;

-- trigger trg_champ_client_alias_no_update
CREATE TRIGGER trg_champ_client_alias_no_update
BEFORE UPDATE ON championship_client_alias_events
BEGIN SELECT RAISE(ABORT,'Client alias events are append-only'); END;

-- trigger trg_champ_client_opp_no_delete
CREATE TRIGGER trg_champ_client_opp_no_delete
BEFORE DELETE ON championship_client_opportunity_events
BEGIN SELECT RAISE(ABORT,'Opportunity link events are append-only'); END;

-- trigger trg_champ_client_opp_no_update
CREATE TRIGGER trg_champ_client_opp_no_update
BEFORE UPDATE ON championship_client_opportunity_events
BEGIN SELECT RAISE(ABORT,'Opportunity link events are append-only'); END;

-- trigger trg_champ_client_threshold_no_delete
CREATE TRIGGER trg_champ_client_threshold_no_delete
BEFORE DELETE ON championship_client_threshold_events
BEGIN SELECT RAISE(ABORT,'Client threshold events are append-only'); END;

-- trigger trg_champ_client_threshold_no_update
CREATE TRIGGER trg_champ_client_threshold_no_update
BEFORE UPDATE ON championship_client_threshold_events
BEGIN SELECT RAISE(ABORT,'Client threshold events are append-only'); END;

-- trigger trg_champ_entry_matches_scoring
CREATE TRIGGER trg_champ_entry_matches_scoring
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

-- trigger trg_champ_equiv_no_delete
CREATE TRIGGER trg_champ_equiv_no_delete BEFORE DELETE ON championship_source_equivalence_events
BEGIN SELECT RAISE(ABORT,'Championship equivalence is append-only'); END;

-- trigger trg_champ_equiv_no_live_alias
CREATE TRIGGER trg_champ_equiv_no_live_alias
BEFORE INSERT ON championship_source_equivalence_events
WHEN NEW.action='LINK'
BEGIN
 SELECT RAISE(ABORT,'Reverse prior independently awarded alias before linking')
 WHERE EXISTS(
   SELECT 1 FROM championship_scoring_events a
   WHERE a.action='AWARD'
     AND a.canonical_namespace=NEW.alias_namespace
     AND a.canonical_response_id=NEW.alias_response_id
     AND NOT EXISTS(
       SELECT 1 FROM championship_scoring_events r
       WHERE r.action='REVERSE' AND r.reverses_event_id=a.event_id
     )
 );
END;

-- trigger trg_champ_equiv_no_update
CREATE TRIGGER trg_champ_equiv_no_update BEFORE UPDATE ON championship_source_equivalence_events
BEGIN SELECT RAISE(ABORT,'Championship equivalence is append-only'); END;

-- trigger trg_champ_equiv_replace_scope
CREATE TRIGGER trg_champ_equiv_replace_scope
BEFORE INSERT ON championship_source_equivalence_events
WHEN NEW.supersedes_event_id IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'Equivalence correction must supersede current event for same alias')
 WHERE NOT EXISTS(
   SELECT 1 FROM championship_source_equivalence_events x
   WHERE x.event_id=NEW.supersedes_event_id
   AND x.alias_namespace=NEW.alias_namespace
   AND x.alias_response_id=NEW.alias_response_id
   AND NOT EXISTS(SELECT 1 FROM championship_source_equivalence_events child
                  WHERE child.supersedes_event_id=x.event_id)
 );
END;

-- trigger trg_champ_exception_chain
CREATE TRIGGER trg_champ_exception_chain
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

-- trigger trg_champ_exception_no_delete
CREATE TRIGGER trg_champ_exception_no_delete
BEFORE DELETE ON championship_workday_exception_events
BEGIN SELECT RAISE(ABORT,'Championship exceptions are append-only'); END;

-- trigger trg_champ_exception_no_final_change
CREATE TRIGGER trg_champ_exception_no_final_change
BEFORE INSERT ON championship_workday_exception_events
BEGIN
 SELECT RAISE(ABORT,'Exception cannot change during a finalized season')
 WHERE EXISTS(
  SELECT 1 FROM championship_season_events s
  WHERE s.season_month=NEW.season_month AND s.action='FINALIZE'
   AND NOT EXISTS(SELECT 1 FROM championship_season_events next WHERE next.previous_event_id=s.event_id)
 );
END;

-- trigger trg_champ_exception_no_update
CREATE TRIGGER trg_champ_exception_no_update
BEFORE UPDATE ON championship_workday_exception_events
BEGIN SELECT RAISE(ABORT,'Championship exceptions are append-only'); END;

-- trigger trg_champ_exclusion_chain
CREATE TRIGGER trg_champ_exclusion_chain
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

-- trigger trg_champ_exclusion_no_delete
CREATE TRIGGER trg_champ_exclusion_no_delete
BEFORE DELETE ON championship_season_exclusion_events
BEGIN SELECT RAISE(ABORT,'Season exclusions are append-only'); END;

-- trigger trg_champ_exclusion_no_live_award
CREATE TRIGGER trg_champ_exclusion_no_live_award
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

-- trigger trg_champ_exclusion_no_update
CREATE TRIGGER trg_champ_exclusion_no_update
BEFORE UPDATE ON championship_season_exclusion_events
BEGIN SELECT RAISE(ABORT,'Season exclusions are append-only'); END;

-- trigger trg_champ_exclusion_requires_open
CREATE TRIGGER trg_champ_exclusion_requires_open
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

-- trigger trg_champ_hof_final_only
CREATE TRIGGER trg_champ_hof_final_only BEFORE INSERT
 ON championship_hall_of_fame BEGIN
 SELECT RAISE(ABORT,'Hall of Fame requires the current finalized season snapshot')
 WHERE NOT EXISTS(SELECT 1 FROM championship_season_events s
  WHERE s.event_id=NEW.finalization_event_id AND s.season_month=NEW.season_month
   AND s.action='FINALIZE' AND NOT EXISTS(SELECT 1 FROM championship_season_events next
     WHERE next.previous_event_id=s.event_id));
 END;

-- trigger trg_champ_identity_no_delete
CREATE TRIGGER trg_champ_identity_no_delete
BEFORE DELETE ON championship_identity_events
BEGIN SELECT RAISE(ABORT,'Championship identity events are append-only'); END;

-- trigger trg_champ_identity_no_update
CREATE TRIGGER trg_champ_identity_no_update
BEFORE UPDATE ON championship_identity_events
BEGIN SELECT RAISE(ABORT,'Championship identity events are append-only'); END;

-- trigger trg_champ_identity_replace_scope
CREATE TRIGGER trg_champ_identity_replace_scope
BEFORE INSERT ON championship_identity_events
WHEN NEW.supersedes_event_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'Championship identity correction must replace same alias/date')
  WHERE NOT EXISTS (
    SELECT 1 FROM championship_identity_events old
    WHERE old.event_id=NEW.supersedes_event_id
      AND old.alias_norm=NEW.alias_norm
      AND old.effective_on=NEW.effective_on
  );
END;

-- trigger trg_champ_membership_no_delete
CREATE TRIGGER trg_champ_membership_no_delete
BEFORE DELETE ON championship_membership_events
BEGIN SELECT RAISE(ABORT,'Championship membership events are append-only'); END;

-- trigger trg_champ_membership_no_update
CREATE TRIGGER trg_champ_membership_no_update
BEFORE UPDATE ON championship_membership_events
BEGIN SELECT RAISE(ABORT,'Championship membership events are append-only'); END;

-- trigger trg_champ_membership_replace_scope
CREATE TRIGGER trg_champ_membership_replace_scope
BEFORE INSERT ON championship_membership_events
WHEN NEW.supersedes_event_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'Championship membership correction must replace same SDR/date')
  WHERE NOT EXISTS (
    SELECT 1 FROM championship_membership_events old
    WHERE old.event_id=NEW.supersedes_event_id
      AND old.sdr_member_id=NEW.sdr_member_id
      AND old.effective_on=NEW.effective_on
  );
END;

-- trigger trg_champ_ops_no_delete
CREATE TRIGGER trg_champ_ops_no_delete
BEFORE DELETE ON championship_ops_events
BEGIN SELECT RAISE(ABORT,'Operations Control case history is immutable'); END;

-- trigger trg_champ_ops_no_update
CREATE TRIGGER trg_champ_ops_no_update
BEFORE UPDATE ON championship_ops_events
BEGIN SELECT RAISE(ABORT,'Operations Control case history is immutable'); END;

-- trigger trg_champ_ops_order
CREATE TRIGGER trg_champ_ops_order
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

-- trigger trg_champ_points_no_delete
CREATE TRIGGER trg_champ_points_no_delete BEFORE DELETE ON championship_point_entries
BEGIN SELECT RAISE(ABORT,'Championship points are append-only'); END;

-- trigger trg_champ_points_no_update
CREATE TRIGGER trg_champ_points_no_update BEFORE UPDATE ON championship_point_entries
BEGIN SELECT RAISE(ABORT,'Championship points are append-only'); END;

-- trigger trg_champ_proof_no_delete
CREATE TRIGGER trg_champ_proof_no_delete BEFORE DELETE ON championship_qbo_verification_events
BEGIN SELECT RAISE(ABORT,'Championship proof is append-only'); END;

-- trigger trg_champ_proof_no_update
CREATE TRIGGER trg_champ_proof_no_update BEFORE UPDATE ON championship_qbo_verification_events
BEGIN SELECT RAISE(ABORT,'Championship proof is append-only'); END;

-- trigger trg_champ_proof_replace_scope
CREATE TRIGGER trg_champ_proof_replace_scope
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

-- trigger trg_champ_race_lock_chain
CREATE TRIGGER trg_champ_race_lock_chain BEFORE INSERT
 ON championship_race_locks BEGIN
 SELECT RAISE(ABORT,'Race lock state, challenges or disputes conflict')
 WHERE (NEW.action='LOCK' AND EXISTS(SELECT 1 FROM championship_challenges c
  JOIN championship_challenge_decisions d ON d.challenge_id=c.challenge_id AND d.action='ACCEPT'
  WHERE c.season_month=NEW.season_month AND c.week_start=NEW.week_start
  AND NOT EXISTS(SELECT 1 FROM championship_challenge_results r WHERE r.challenge_id=c.challenge_id
   AND r.action='SETTLE' AND NOT EXISTS(SELECT 1 FROM championship_challenge_results next
    WHERE next.previous_event_id=r.event_id))))
 OR (NEW.action='LOCK' AND EXISTS(SELECT 1 FROM championship_challenge_disputes dis
   JOIN championship_challenges c ON c.challenge_id=dis.challenge_id
   WHERE c.season_month=NEW.season_month AND c.week_start=NEW.week_start
   AND dis.action='OPEN' AND NOT EXISTS(SELECT 1 FROM championship_challenge_disputes next
    WHERE next.previous_event_id=dis.event_id)))
 OR (NEW.previous_event_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM championship_race_locks prev WHERE prev.event_id=NEW.previous_event_id
   AND prev.season_month=NEW.season_month AND prev.week_start=NEW.week_start
   AND prev.action<>NEW.action
   AND NOT EXISTS(SELECT 1 FROM championship_race_locks next
    WHERE next.previous_event_id=prev.event_id)))
 OR (NEW.action='UNLOCK' AND NEW.previous_event_id IS NULL);
 END;

-- trigger trg_champ_reverse_matches_award
CREATE TRIGGER trg_champ_reverse_matches_award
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

-- trigger trg_champ_sagi_link_no_delete
CREATE TRIGGER trg_champ_sagi_link_no_delete BEFORE DELETE ON championship_sagi_identity_events BEGIN SELECT RAISE(ABORT,'Championship SAGI identity events are append-only'); END;

-- trigger trg_champ_sagi_link_no_update
CREATE TRIGGER trg_champ_sagi_link_no_update BEFORE UPDATE ON championship_sagi_identity_events BEGIN SELECT RAISE(ABORT,'Championship SAGI identity events are append-only'); END;

-- trigger trg_champ_score_no_delete
CREATE TRIGGER trg_champ_score_no_delete BEFORE DELETE ON championship_scoring_events
BEGIN SELECT RAISE(ABORT,'Championship scoring is append-only'); END;

-- trigger trg_champ_score_no_update
CREATE TRIGGER trg_champ_score_no_update BEFORE UPDATE ON championship_scoring_events
BEGIN SELECT RAISE(ABORT,'Championship scoring is append-only'); END;

-- trigger trg_champ_scoring_honors_reviewed_exclusions
CREATE TRIGGER trg_champ_scoring_honors_reviewed_exclusions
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

-- trigger trg_champ_scoring_race_locked
CREATE TRIGGER trg_champ_scoring_race_locked BEFORE INSERT
 ON championship_scoring_events BEGIN
 SELECT RAISE(ABORT,'Race is locked; require independently reviewed unlock')
 WHERE EXISTS(SELECT 1 FROM championship_race_locks lock
  WHERE lock.season_month=NEW.season_month AND lock.week_start=NEW.week_start
   AND lock.action='LOCK'
   AND NOT EXISTS(SELECT 1 FROM championship_race_locks next WHERE next.previous_event_id=lock.event_id));
 END;

-- trigger trg_champ_scoring_requires_open_season
CREATE TRIGGER trg_champ_scoring_requires_open_season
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

-- trigger trg_champ_season_chain
CREATE TRIGGER trg_champ_season_chain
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

-- trigger trg_champ_season_final_snapshot_integrity
CREATE TRIGGER trg_champ_season_final_snapshot_integrity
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

-- trigger trg_champ_season_final_source_inventory
CREATE TRIGGER trg_champ_season_final_source_inventory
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

-- trigger trg_champ_season_no_delete
CREATE TRIGGER trg_champ_season_no_delete
BEFORE DELETE ON championship_season_events
BEGIN SELECT RAISE(ABORT,'Season lifecycle events are append-only'); END;

-- trigger trg_champ_season_no_update
CREATE TRIGGER trg_champ_season_no_update
BEFORE UPDATE ON championship_season_events
BEGIN SELECT RAISE(ABORT,'Season lifecycle events are append-only'); END;

-- trigger trg_champ_single_live_award
CREATE TRIGGER trg_champ_single_live_award
BEFORE INSERT ON championship_scoring_events
WHEN NEW.action='AWARD'
BEGIN
 SELECT RAISE(ABORT,'Canonical QBO already has a live scoring award')
 WHERE EXISTS(
   SELECT 1 FROM championship_scoring_events a
   WHERE a.action='AWARD'
     AND a.canonical_namespace=NEW.canonical_namespace
     AND a.canonical_response_id=NEW.canonical_response_id
     AND NOT EXISTS(
       SELECT 1 FROM championship_scoring_events r
       WHERE r.action='REVERSE' AND r.reverses_event_id=a.event_id
     )
 );
END;

-- trigger trg_champ_target_chain
CREATE TRIGGER trg_champ_target_chain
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

-- trigger trg_champ_target_no_delete
CREATE TRIGGER trg_champ_target_no_delete
BEFORE DELETE ON championship_target_events
BEGIN SELECT RAISE(ABORT,'Championship targets are append-only'); END;

-- trigger trg_champ_target_no_final_change
CREATE TRIGGER trg_champ_target_no_final_change
BEFORE INSERT ON championship_target_events
BEGIN
 SELECT RAISE(ABORT,'Target cannot change during a finalized season')
 WHERE EXISTS(
  SELECT 1 FROM championship_season_events s
  WHERE s.season_month=NEW.season_month AND s.action='FINALIZE'
   AND NOT EXISTS(SELECT 1 FROM championship_season_events next WHERE next.previous_event_id=s.event_id)
 );
END;

-- trigger trg_champ_target_no_update
CREATE TRIGGER trg_champ_target_no_update
BEFORE UPDATE ON championship_target_events
BEGIN SELECT RAISE(ABORT,'Championship targets are append-only'); END;

-- trigger trg_championship_challenge_caps_immutable_d
CREATE TRIGGER trg_championship_challenge_caps_immutable_d BEFORE DELETE ON championship_challenge_caps BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenge_caps_immutable_u
CREATE TRIGGER trg_championship_challenge_caps_immutable_u BEFORE UPDATE ON championship_challenge_caps BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenge_decisions_immutable_d
CREATE TRIGGER trg_championship_challenge_decisions_immutable_d BEFORE DELETE ON championship_challenge_decisions BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenge_decisions_immutable_u
CREATE TRIGGER trg_championship_challenge_decisions_immutable_u BEFORE UPDATE ON championship_challenge_decisions BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenge_disputes_immutable_d
CREATE TRIGGER trg_championship_challenge_disputes_immutable_d BEFORE DELETE ON championship_challenge_disputes BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenge_disputes_immutable_u
CREATE TRIGGER trg_championship_challenge_disputes_immutable_u BEFORE UPDATE ON championship_challenge_disputes BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenge_participants_immutable_d
CREATE TRIGGER trg_championship_challenge_participants_immutable_d BEFORE DELETE ON championship_challenge_participants BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenge_participants_immutable_u
CREATE TRIGGER trg_championship_challenge_participants_immutable_u BEFORE UPDATE ON championship_challenge_participants BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenge_results_immutable_d
CREATE TRIGGER trg_championship_challenge_results_immutable_d BEFORE DELETE ON championship_challenge_results BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenge_results_immutable_u
CREATE TRIGGER trg_championship_challenge_results_immutable_u BEFORE UPDATE ON championship_challenge_results BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenges_immutable_d
CREATE TRIGGER trg_championship_challenges_immutable_d BEFORE DELETE ON championship_challenges BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_challenges_immutable_u
CREATE TRIGGER trg_championship_challenges_immutable_u BEFORE UPDATE ON championship_challenges BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_hall_of_fame_immutable_d
CREATE TRIGGER trg_championship_hall_of_fame_immutable_d BEFORE DELETE ON championship_hall_of_fame BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_hall_of_fame_immutable_u
CREATE TRIGGER trg_championship_hall_of_fame_immutable_u BEFORE UPDATE ON championship_hall_of_fame BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_race_locks_immutable_d
CREATE TRIGGER trg_championship_race_locks_immutable_d BEFORE DELETE ON championship_race_locks BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

-- trigger trg_championship_race_locks_immutable_u
CREATE TRIGGER trg_championship_race_locks_immutable_u BEFORE UPDATE ON championship_race_locks BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;
