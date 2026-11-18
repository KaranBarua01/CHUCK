-- Championship Step10: challenge, constructor-only bonus, lock, dispute and Hall of Fame.
-- Additive to existing injcoedb only. NO seed, backfill, grant or employee action.
-- Apply after D1 Time Travel bookmark. All tables are immutable and audit-first.

CREATE TABLE IF NOT EXISTS championship_challenge_requests (
 request_id TEXT PRIMARY KEY CHECK(length(request_id)=36),
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 action TEXT NOT NULL CHECK(length(action) BETWEEN 5 AND 30),
 target_ref TEXT NOT NULL CHECK(length(target_ref) BETWEEN 7 AND 110),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 recorded_at_utc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS championship_challenge_caps (
 season_month TEXT PRIMARY KEY CHECK(season_month GLOB '????-??'),
 cap_points_per_atl INTEGER NOT NULL CHECK(cap_points_per_atl BETWEEN 2 AND 100 AND cap_points_per_atl%2=0),
 approved_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 approved_at_utc TEXT NOT NULL,
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 rules_version TEXT NOT NULL CHECK(rules_version='CHAMPIONSHIP-CHALLENGE-1.0')
);
CREATE TABLE IF NOT EXISTS championship_challenges (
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
CREATE INDEX IF NOT EXISTS ix_champ_challenge_race
 ON championship_challenges(season_month,week_start);
CREATE TABLE IF NOT EXISTS championship_challenge_participants (
 challenge_id TEXT NOT NULL REFERENCES championship_challenges(challenge_id),
 season_month TEXT NOT NULL,
 week_start TEXT NOT NULL,
 sdr_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 position TEXT NOT NULL CHECK(position IN ('CHALLENGER','OPPONENT')),
 PRIMARY KEY(challenge_id,position),
 UNIQUE(challenge_id,sdr_member_id),
 UNIQUE(season_month,week_start,sdr_member_id)
);
CREATE TRIGGER IF NOT EXISTS trg_champ_challenge_participant_match
 BEFORE INSERT ON championship_challenge_participants BEGIN
 SELECT RAISE(ABORT,'Challenge participant must match the immutable invitation')
 WHERE NOT EXISTS(SELECT 1 FROM championship_challenges c
  WHERE c.challenge_id=NEW.challenge_id AND c.season_month=NEW.season_month
   AND c.week_start=NEW.week_start
   AND NEW.sdr_member_id=CASE WHEN NEW.position='CHALLENGER' THEN c.challenger_sdr_id ELSE c.opponent_sdr_id END);
 END;
CREATE TABLE IF NOT EXISTS championship_challenge_decisions (
 event_id TEXT PRIMARY KEY,
 challenge_id TEXT NOT NULL UNIQUE REFERENCES championship_challenges(challenge_id),
 action TEXT NOT NULL CHECK(action IN ('ACCEPT','DECLINE','CANCEL')),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 recorded_at_utc TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS trg_champ_challenge_decision
 BEFORE INSERT ON championship_challenge_decisions BEGIN
 SELECT RAISE(ABORT,'Decision must precede the weekly race and come from the invitee or inviter')
 WHERE NOT EXISTS(SELECT 1 FROM championship_challenges c
  WHERE c.challenge_id=NEW.challenge_id
  AND substr(NEW.recorded_at_utc,1,10)<c.race_from
  AND NEW.actor_member_id=CASE WHEN NEW.action='CANCEL' THEN c.challenger_sdr_id ELSE c.opponent_sdr_id END);
 END;

-- Signed correction chain: SETTLE (+0/+2), REVERSE (0/-2), SETTLE again.
-- Challenge bonuses NEVER enter championship_point_entries or target/QBO totals.
CREATE TABLE IF NOT EXISTS championship_challenge_results (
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
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_result_initial
 ON championship_challenge_results(challenge_id) WHERE previous_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_bonus_by_atl
 ON championship_challenge_results(beneficiary_atl_id,action);
CREATE TRIGGER IF NOT EXISTS trg_champ_challenge_result_guard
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

-- D1 independently checks verified winner, tally and monthly constructor cap.
CREATE TRIGGER IF NOT EXISTS trg_champ_challenge_settlement_truth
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

CREATE TABLE IF NOT EXISTS championship_challenge_disputes (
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
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_dispute_origin
 ON championship_challenge_disputes(challenge_id) WHERE previous_event_id IS NULL;
CREATE TRIGGER IF NOT EXISTS trg_champ_challenge_dispute_chain BEFORE INSERT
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

CREATE TABLE IF NOT EXISTS championship_race_locks (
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
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_race_lock_origin
 ON championship_race_locks(season_month,week_start) WHERE previous_event_id IS NULL;
CREATE TRIGGER IF NOT EXISTS trg_champ_race_lock_chain BEFORE INSERT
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
-- Locked races freeze all QBO changes at source, as well as bonus settlement.
CREATE TRIGGER IF NOT EXISTS trg_champ_scoring_race_locked BEFORE INSERT
 ON championship_scoring_events BEGIN
 SELECT RAISE(ABORT,'Race is locked; require independently reviewed unlock')
 WHERE EXISTS(SELECT 1 FROM championship_race_locks lock
  WHERE lock.season_month=NEW.season_month AND lock.week_start=NEW.week_start
   AND lock.action='LOCK'
   AND NOT EXISTS(SELECT 1 FROM championship_race_locks next WHERE next.previous_event_id=lock.event_id));
 END;
CREATE TRIGGER IF NOT EXISTS trg_champ_challenge_invite_race_locked BEFORE INSERT
 ON championship_challenges BEGIN
 SELECT RAISE(ABORT,'Race already locked')
 WHERE EXISTS(SELECT 1 FROM championship_race_locks lock
  WHERE lock.season_month=NEW.season_month AND lock.week_start=NEW.week_start
   AND lock.action='LOCK'
   AND NOT EXISTS(SELECT 1 FROM championship_race_locks next WHERE next.previous_event_id=lock.event_id));
 END;

CREATE TABLE IF NOT EXISTS championship_hall_of_fame (
 event_id TEXT PRIMARY KEY,
 season_month TEXT NOT NULL,
 finalization_event_id TEXT NOT NULL UNIQUE REFERENCES championship_season_events(event_id),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)=1),
 snapshot_sha256 TEXT NOT NULL CHECK(length(snapshot_sha256)=64),
 actor_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 recorded_at_utc TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS trg_champ_hof_final_only BEFORE INSERT
 ON championship_hall_of_fame BEGIN
 SELECT RAISE(ABORT,'Hall of Fame requires the current finalized season snapshot')
 WHERE NOT EXISTS(SELECT 1 FROM championship_season_events s
  WHERE s.event_id=NEW.finalization_event_id AND s.season_month=NEW.season_month
   AND s.action='FINALIZE' AND NOT EXISTS(SELECT 1 FROM championship_season_events next
     WHERE next.previous_event_id=s.event_id));
 END;

CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_caps_immutable_u BEFORE UPDATE ON championship_challenge_caps BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_caps_immutable_d BEFORE DELETE ON championship_challenge_caps BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_championship_challenges_immutable_u BEFORE UPDATE ON championship_challenges BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_championship_challenges_immutable_d BEFORE DELETE ON championship_challenges BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_participants_immutable_u BEFORE UPDATE ON championship_challenge_participants BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_participants_immutable_d BEFORE DELETE ON championship_challenge_participants BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_decisions_immutable_u BEFORE UPDATE ON championship_challenge_decisions BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_decisions_immutable_d BEFORE DELETE ON championship_challenge_decisions BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_results_immutable_u BEFORE UPDATE ON championship_challenge_results BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_results_immutable_d BEFORE DELETE ON championship_challenge_results BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_disputes_immutable_u BEFORE UPDATE ON championship_challenge_disputes BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_championship_challenge_disputes_immutable_d BEFORE DELETE ON championship_challenge_disputes BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_championship_race_locks_immutable_u BEFORE UPDATE ON championship_race_locks BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_championship_race_locks_immutable_d BEFORE DELETE ON championship_race_locks BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_championship_hall_of_fame_immutable_u BEFORE UPDATE ON championship_hall_of_fame BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_championship_hall_of_fame_immutable_d BEFORE DELETE ON championship_hall_of_fame BEGIN SELECT RAISE(ABORT,'Step10 evidence is immutable'); END;

CREATE TRIGGER IF NOT EXISTS trg_champ_challenge_requests_immutable_u BEFORE UPDATE ON championship_challenge_requests BEGIN SELECT RAISE(ABORT,'Step10 request history is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_challenge_requests_immutable_d BEFORE DELETE ON championship_challenge_requests BEGIN SELECT RAISE(ABORT,'Step10 request history is immutable'); END;
