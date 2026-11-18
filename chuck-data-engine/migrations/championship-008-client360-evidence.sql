-- CHUCK Step 08: evidence-only Client 360 mapping, opportunity linkage and threshold governance.
-- ADDITIVE / APPEND-ONLY. No aliases, opportunity relationships or thresholds are seeded.
-- Account ownership remains in existing account_team_mapping. Never auto-match aliases.

CREATE TABLE IF NOT EXISTS championship_client_alias_events (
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
CREATE INDEX IF NOT EXISTS idx_champ_client_alias_asof
  ON championship_client_alias_events(alias_norm,effective_on);

-- Link one independently verified Championship scoring event to an external
-- reviewed opportunity key. Merely having Meeting, NDA and RFQ records
-- under the same company or prospect does NOT link their opportunities.
CREATE TABLE IF NOT EXISTS championship_client_opportunity_events (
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
CREATE INDEX IF NOT EXISTS idx_champ_client_opp_account
  ON championship_client_opportunity_events(canonical_account,opportunity_key,effective_on);

-- No undocumented default inactivity threshold: every alert needs a
-- documented approval or is shown as NOT_CONFIGURED.
CREATE TABLE IF NOT EXISTS championship_client_threshold_events (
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
CREATE INDEX IF NOT EXISTS idx_champ_client_threshold_account
  ON championship_client_threshold_events(canonical_account,effective_on);

-- Historical evidence cannot be silently rewritten/deleted.
CREATE TRIGGER IF NOT EXISTS trg_champ_client_alias_no_update
BEFORE UPDATE ON championship_client_alias_events
BEGIN SELECT RAISE(ABORT,'Client alias events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_client_alias_no_delete
BEFORE DELETE ON championship_client_alias_events
BEGIN SELECT RAISE(ABORT,'Client alias events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_client_opp_no_update
BEFORE UPDATE ON championship_client_opportunity_events
BEGIN SELECT RAISE(ABORT,'Opportunity link events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_client_opp_no_delete
BEFORE DELETE ON championship_client_opportunity_events
BEGIN SELECT RAISE(ABORT,'Opportunity link events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_client_threshold_no_update
BEFORE UPDATE ON championship_client_threshold_events
BEGIN SELECT RAISE(ABORT,'Client threshold events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_client_threshold_no_delete
BEFORE DELETE ON championship_client_threshold_events
BEGIN SELECT RAISE(ABORT,'Client threshold events are append-only'); END;
