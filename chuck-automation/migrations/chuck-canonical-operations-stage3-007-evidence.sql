-- CHUCK / Canonical Operations Cutover: Stage 3A evidence preservation.
-- Applies to existing injcoedb AFTER CAN Stage 2 migrations.
--
-- This migration does NOT:
--   * manufacture or grant User IDs for unverified Slack identifiers;
--   * map SAGI workspaces or change any SAGI permission/data flow;
--   * alter QBO historical attribution, COE_MASTER contacts, or legacy source rows;
--   * activate canonical read/write flags or delete source mapping tables.
--
-- Preserve all five owner slots by numeric client ID, including legacy values
-- that could not be verified. These raw strings are evidence and NEVER authority.
CREATE TABLE IF NOT EXISTS canonical_client_owner_source_refs (
  client_id INTEGER NOT NULL REFERENCES client_registry(client_id) ON DELETE RESTRICT,
  responsibility TEXT NOT NULL
    CHECK(responsibility IN ('COE','SDR','ATL','APM','PM')),
  raw_reference TEXT NOT NULL DEFAULT '',
  source_active INTEGER NOT NULL CHECK(source_active IN (0,1)),
  source_first_observed_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  source_last_observed_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  source_retired_utc TEXT,
  PRIMARY KEY(client_id,responsibility)
);
CREATE INDEX IF NOT EXISTS idx_can3_owner_ref_classification
 ON canonical_client_owner_source_refs(responsibility,raw_reference);

-- Existing source values: 56 clients * 5 responsibilities. A blank source
-- reference is preserved as blank, not coerced to an invented assignment.
INSERT OR IGNORE INTO canonical_client_owner_source_refs
 (client_id,responsibility,raw_reference,source_active)
SELECT c.client_id,'COE',coalesce(a.coe_member_id,''),a.active
 FROM account_team_mapping a JOIN client_registry c ON c.account_key=a.account
UNION ALL
SELECT c.client_id,'SDR',coalesce(a.sdr_member_id,''),a.active
 FROM account_team_mapping a JOIN client_registry c ON c.account_key=a.account
UNION ALL
SELECT c.client_id,'ATL',coalesce(a.atl_member_id,''),a.active
 FROM account_team_mapping a JOIN client_registry c ON c.account_key=a.account
UNION ALL
SELECT c.client_id,'APM',coalesce(a.apm_member_id,''),a.active
 FROM account_team_mapping a JOIN client_registry c ON c.account_key=a.account
UNION ALL
SELECT c.client_id,'PM',coalesce(a.pm_member_id,''),a.active
 FROM account_team_mapping a JOIN client_registry c ON c.account_key=a.account;

-- Mirror transitional legacy operations so raw evidence does not go stale.
-- Stage 3 final retirement must remove these triggers before source tables.
CREATE TRIGGER IF NOT EXISTS trg_can3_owner_refs_insert
AFTER INSERT ON account_team_mapping BEGIN
  -- This trigger may execute before the legacy registry-onboarding trigger.
  INSERT OR IGNORE INTO client_registry(account_key,registration_source)
  VALUES(NEW.account,'account_team_mapping');
  INSERT INTO canonical_client_owner_source_refs
     (client_id,responsibility,raw_reference,source_active)
  VALUES
    ((SELECT client_id FROM client_registry WHERE account_key=NEW.account),'COE',
       coalesce(NEW.coe_member_id,''),NEW.active),
    ((SELECT client_id FROM client_registry WHERE account_key=NEW.account),'SDR',
       coalesce(NEW.sdr_member_id,''),NEW.active),
    ((SELECT client_id FROM client_registry WHERE account_key=NEW.account),'ATL',
       coalesce(NEW.atl_member_id,''),NEW.active),
    ((SELECT client_id FROM client_registry WHERE account_key=NEW.account),'APM',
       coalesce(NEW.apm_member_id,''),NEW.active),
    ((SELECT client_id FROM client_registry WHERE account_key=NEW.account),'PM',
       coalesce(NEW.pm_member_id,''),NEW.active)
  ON CONFLICT(client_id,responsibility) DO UPDATE SET
    raw_reference=excluded.raw_reference,source_active=excluded.source_active,
    source_last_observed_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    source_retired_utc=NULL;
END;

CREATE TRIGGER IF NOT EXISTS trg_can3_owner_refs_update
AFTER UPDATE ON account_team_mapping BEGIN
  INSERT INTO canonical_client_owner_source_refs
     (client_id,responsibility,raw_reference,source_active)
  VALUES
    (coalesce((SELECT client_id FROM client_registry WHERE account_key=NEW.account),
              (SELECT client_id FROM client_registry WHERE account_key=OLD.account)),'COE',
       coalesce(NEW.coe_member_id,''),NEW.active),
    (coalesce((SELECT client_id FROM client_registry WHERE account_key=NEW.account),
              (SELECT client_id FROM client_registry WHERE account_key=OLD.account)),'SDR',
       coalesce(NEW.sdr_member_id,''),NEW.active),
    (coalesce((SELECT client_id FROM client_registry WHERE account_key=NEW.account),
              (SELECT client_id FROM client_registry WHERE account_key=OLD.account)),'ATL',
       coalesce(NEW.atl_member_id,''),NEW.active),
    (coalesce((SELECT client_id FROM client_registry WHERE account_key=NEW.account),
              (SELECT client_id FROM client_registry WHERE account_key=OLD.account)),'APM',
       coalesce(NEW.apm_member_id,''),NEW.active),
    (coalesce((SELECT client_id FROM client_registry WHERE account_key=NEW.account),
              (SELECT client_id FROM client_registry WHERE account_key=OLD.account)),'PM',
       coalesce(NEW.pm_member_id,''),NEW.active)
  ON CONFLICT(client_id,responsibility) DO UPDATE SET
    raw_reference=excluded.raw_reference,source_active=excluded.source_active,
    source_last_observed_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    source_retired_utc=NULL;
END;

CREATE TRIGGER IF NOT EXISTS trg_can3_owner_refs_delete
AFTER DELETE ON account_team_mapping BEGIN
  UPDATE canonical_client_owner_source_refs
     SET source_active=0,source_retired_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
         source_last_observed_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=OLD.account);
END;

-- Resolution is always derived from independently verified numeric directory
-- and ACTIVE canonical client responsibility assignment.
-- Unregistered Slack-format references are NOT proof of identity or role.
CREATE VIEW IF NOT EXISTS v_canonical_client_owner_ref_evidence AS
SELECT r.client_id,c.account_key,r.responsibility,r.raw_reference,
       ur.user_id AS directory_candidate_user_id,
       ca.user_id AS verified_assigned_user_id,
       CASE
         WHEN r.source_retired_utc IS NOT NULL THEN 'RETIRED_SOURCE'
         WHEN r.source_active<>1 THEN 'INACTIVE_SOURCE'
         WHEN length(trim(r.raw_reference))=0 THEN 'EMPTY_SOURCE'
         WHEN lower(trim(r.raw_reference)) IN
              ('0','#n/a','n/a','na','none','null','-','unassigned')
              THEN 'NONIDENTITY_SOURCE_PLACEHOLDER'
         WHEN ur.user_id IS NULL THEN 'UNVERIFIED_IDENTITY'
         WHEN ca.user_id IS NULL THEN 'DIRECTORY_ID_WITHOUT_ASSIGNMENT'
         WHEN ca.user_id<>ur.user_id THEN 'SOURCE_CANONICAL_CONFLICT'
         ELSE 'VERIFIED_CANONICAL_ASSIGNMENT'
       END AS evidence_status,
       r.source_active,r.source_first_observed_utc,r.source_last_observed_utc
 FROM canonical_client_owner_source_refs r
 JOIN client_registry c ON c.client_id=r.client_id
 LEFT JOIN user_registry ur ON ur.slack_member_id=r.raw_reference
 LEFT JOIN client_team_assignments ca
   ON ca.client_id=r.client_id AND ca.responsibility=r.responsibility
      AND ca.effective_to_utc IS NULL;

-- Non-authorizing client owner display contract: allows Admin to show an
-- unresolved legacy source exactly as supplied, rather than silently hiding
-- it. Never query this view to decide access, account ownership, or grants.
CREATE VIEW IF NOT EXISTS v_canonical_client_owner_review AS
SELECT client_id,account_key,responsibility,raw_reference,
       directory_candidate_user_id,verified_assigned_user_id,
       evidence_status,source_active
 FROM v_canonical_client_owner_ref_evidence;

-- QBO source accounts that cannot be linked to verified Client IDs are an
-- evidence queue. Cross-source name appearance is not proof of equivalence.
CREATE VIEW IF NOT EXISTS v_canonical_qbo_unresolved_account_labels AS
SELECT lower(trim(coalesce(source_account,''))) AS normalized_label,
       min(source_account) AS sample_source_label,COUNT(*) AS qbo_records,
       min(record_type) AS sample_record_type,
       CASE WHEN length(trim(coalesce(source_account,'')))=0
            THEN 'MISSING_SOURCE_LABEL' ELSE 'REQUIRES_EVIDENCE' END AS review_status
 FROM v_canonical_qbo_evidence
 WHERE client_id IS NULL
 GROUP BY lower(trim(coalesce(source_account,'')));

CREATE VIEW IF NOT EXISTS v_canonical_historical_account_review AS
SELECT q.normalized_label,q.sample_source_label,q.qbo_records,
       coalesce(m.contacts,0) AS coe_master_contacts_with_same_label,
       CASE WHEN coalesce(m.contacts,0)>0
            THEN 'CROSS_SOURCE_LABEL_ONLY_NOT_IDENTITY'
            ELSE 'QBO_LABEL_ONLY' END AS evidence_level
 FROM v_canonical_qbo_unresolved_account_labels q
 LEFT JOIN v_identity_coe_legacy_client_labels m
   ON m.normalized_label=q.normalized_label;

-- This is the actual cutover gate, not a claim of zero legacy dependencies.
-- Zero mismatches does not authorize a deletion while code still queries
-- old tables or SAGI-specific configuration is retained there.
CREATE VIEW IF NOT EXISTS v_canonical_stage3_owner_cutover_gate AS
SELECT evidence_status,COUNT(*) AS slots,
       COUNT(DISTINCT client_id) AS affected_clients
  FROM v_canonical_client_owner_ref_evidence
 GROUP BY evidence_status;

CREATE VIEW IF NOT EXISTS v_canonical_stage3_dependency_inventory AS
SELECT type,name,tbl_name
 FROM sqlite_master
 WHERE type IN ('view','trigger')
   AND (lower(sql) LIKE '%org_people%'
     OR lower(sql) LIKE '%account_team_mapping%'
     OR lower(sql) LIKE '%sdr_reporting_mapping%')
   AND name NOT IN ('v_canonical_stage3_dependency_inventory');
