-- CHUCK CAN final cutover preparation 008: SAGI configuration isolation
-- SAGI CALL DATA, visibility, ATL/TL policy, workspace identification and
-- gateway are NOT migrated to numeric identities and must remain unchanged.
-- This is a lossless snapshot of legacy ADMIN configuration fields only.
--
-- Do not use this table or admin display view to authorize clients, employees,
-- SAGI calls, or any role grant. Only the canonical assignment table is ACL.
CREATE TABLE IF NOT EXISTS sagi_legacy_source_settings (
  source_account_key TEXT PRIMARY KEY,
  workspace_label TEXT,
  api_key_reference TEXT,
  source_active INTEGER NOT NULL CHECK(source_active IN (0,1)),
  source_updated_at TEXT,
  source_updated_by_member_id TEXT,
  last_observed_utc TEXT NOT NULL
    DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  source_retired_utc TEXT
);
INSERT INTO sagi_legacy_source_settings
 (source_account_key,workspace_label,api_key_reference,source_active,
  source_updated_at,source_updated_by_member_id)
SELECT account,sagi_workspace_label,sagi_api_key_ref,active,updated_at,
       updated_by_member_id
FROM account_team_mapping
WHERE 1=1
ON CONFLICT(source_account_key) DO NOTHING;

-- Copy source-only configuration during the *temporary* compatibility window.
-- These triggers will be removed when the source mapping table is retired.
CREATE TRIGGER IF NOT EXISTS trg_can4_sagi_config_insert
AFTER INSERT ON account_team_mapping
BEGIN
 INSERT INTO sagi_legacy_source_settings
  (source_account_key,workspace_label,api_key_reference,source_active,
   source_updated_at,source_updated_by_member_id)
 VALUES(NEW.account,NEW.sagi_workspace_label,NEW.sagi_api_key_ref,NEW.active,
        NEW.updated_at,NEW.updated_by_member_id)
 ON CONFLICT(source_account_key) DO UPDATE SET
  workspace_label=excluded.workspace_label,
  api_key_reference=excluded.api_key_reference,
  source_active=excluded.source_active,
  source_updated_at=excluded.source_updated_at,
  source_updated_by_member_id=excluded.source_updated_by_member_id,
  last_observed_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  source_retired_utc=NULL;
END;
CREATE TRIGGER IF NOT EXISTS trg_can4_sagi_config_update
AFTER UPDATE ON account_team_mapping
BEGIN
 INSERT INTO sagi_legacy_source_settings
  (source_account_key,workspace_label,api_key_reference,source_active,
   source_updated_at,source_updated_by_member_id)
 VALUES(NEW.account,NEW.sagi_workspace_label,NEW.sagi_api_key_ref,NEW.active,
        NEW.updated_at,NEW.updated_by_member_id)
 ON CONFLICT(source_account_key) DO UPDATE SET
  workspace_label=excluded.workspace_label,
  api_key_reference=excluded.api_key_reference,
  source_active=excluded.source_active,
  source_updated_at=excluded.source_updated_at,
  source_updated_by_member_id=excluded.source_updated_by_member_id,
  last_observed_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  source_retired_utc=NULL;
 DELETE FROM sagi_legacy_source_settings
 WHERE source_account_key=OLD.account AND OLD.account<>NEW.account;
END;
CREATE TRIGGER IF NOT EXISTS trg_can4_sagi_config_delete
AFTER DELETE ON account_team_mapping
BEGIN
 UPDATE sagi_legacy_source_settings
 SET source_retired_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
     source_active=0,
     last_observed_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE source_account_key=OLD.account;
END;

-- Readable ONLY after an existing verified Admin authorization check.
-- Unverified raw legacy owner values are displayed but NEVER grant access.
-- Operational auth MUST use v_canonical_account_team_current, not this view.
CREATE VIEW IF NOT EXISTS v_canonical_admin_account_display_only AS
SELECT a.client_id,a.account,
       coalesce(a.coe_member_id,nullif(coe.raw_reference,'')) AS coe_member_id,
       coalesce(a.sdr_member_id,nullif(sdr.raw_reference,'')) AS sdr_member_id,
       coalesce(a.atl_member_id,nullif(atl.raw_reference,'')) AS atl_member_id,
       a.atl_name,
       coalesce(a.apm_member_id,nullif(apm.raw_reference,'')) AS apm_member_id,
       coalesce(a.pm_member_id,nullif(pm.raw_reference,'')) AS pm_member_id,
       cfg.workspace_label AS sagi_workspace_label,
       a.active,a.updated_at,a.updated_by_member_id,
       coe.evidence_status AS coe_evidence_status,
       apm.evidence_status AS apm_evidence_status
 FROM v_canonical_account_team_current a
 LEFT JOIN v_canonical_client_owner_ref_evidence coe
   ON coe.client_id=a.client_id AND coe.responsibility='COE'
 LEFT JOIN v_canonical_client_owner_ref_evidence sdr
   ON sdr.client_id=a.client_id AND sdr.responsibility='SDR'
 LEFT JOIN v_canonical_client_owner_ref_evidence atl
   ON atl.client_id=a.client_id AND atl.responsibility='ATL'
 LEFT JOIN v_canonical_client_owner_ref_evidence apm
   ON apm.client_id=a.client_id AND apm.responsibility='APM'
 LEFT JOIN v_canonical_client_owner_ref_evidence pm
   ON pm.client_id=a.client_id AND pm.responsibility='PM'
 LEFT JOIN sagi_legacy_source_settings cfg
   ON cfg.source_account_key=a.account;

-- Compare isolated configuration with the still-authoritative source.
-- Expected count: zero until source table retirement.
CREATE VIEW IF NOT EXISTS v_canonical_sagi_config_parity AS
SELECT a.account,
 CASE WHEN cfg.source_account_key IS NULL THEN 'MISSING_ISOLATED_CONFIG'
      WHEN cfg.workspace_label IS NOT a.sagi_workspace_label
        OR cfg.api_key_reference IS NOT a.sagi_api_key_ref
        OR cfg.source_active IS NOT a.active
      THEN 'SOURCE_CONFIG_MISMATCH'
      ELSE 'PARITY' END AS status
 FROM account_team_mapping a
 LEFT JOIN sagi_legacy_source_settings cfg ON cfg.source_account_key=a.account;
