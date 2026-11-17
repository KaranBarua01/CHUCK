-- CHUCK Championship Step 02: verified identity links and effective-dated SDR reporting.
-- Additive, deliberately unpopulated. No current mappings are backdated.
-- Apply ONLY after backup, tested release review and source-controlled approval.
-- All corrections append immutable replacement events; UPDATE/DELETE prohibited.
CREATE TABLE IF NOT EXISTS championship_identity_events (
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
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_identity_initial
  ON championship_identity_events(alias_norm,effective_on)
  WHERE supersedes_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_identity_time
  ON championship_identity_events(alias_norm,effective_on DESC);

CREATE TABLE IF NOT EXISTS championship_membership_events (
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
CREATE UNIQUE INDEX IF NOT EXISTS ux_champ_membership_initial
  ON championship_membership_events(sdr_member_id,effective_on)
  WHERE supersedes_event_id IS NULL;
CREATE INDEX IF NOT EXISTS ix_champ_membership_time
  ON championship_membership_events(sdr_member_id,effective_on DESC);

-- Corrective events must replace one existing event for the SAME identity and
-- effective date. Replacements of unrelated principals/dates are forbidden.
CREATE TRIGGER IF NOT EXISTS trg_champ_identity_replace_scope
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
CREATE TRIGGER IF NOT EXISTS trg_champ_membership_replace_scope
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

CREATE TRIGGER IF NOT EXISTS trg_champ_identity_no_update
BEFORE UPDATE ON championship_identity_events
BEGIN SELECT RAISE(ABORT,'Championship identity events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_identity_no_delete
BEFORE DELETE ON championship_identity_events
BEGIN SELECT RAISE(ABORT,'Championship identity events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_membership_no_update
BEFORE UPDATE ON championship_membership_events
BEGIN SELECT RAISE(ABORT,'Championship membership events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_membership_no_delete
BEFORE DELETE ON championship_membership_events
BEGIN SELECT RAISE(ABORT,'Championship membership events are append-only'); END;