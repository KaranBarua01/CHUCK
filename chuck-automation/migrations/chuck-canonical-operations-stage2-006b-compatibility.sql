-- CHUCK CAN Stage 2B — transactional, one-way compatibility mirror.
-- Existing writers still use legacy tables during the controlled transition.
-- Triggers keep numeric canonical tables current in the *same D1 transaction*.
-- This is a transitional bridge, not proof that legacy source writes retired.
-- Do not derive Super Admin grants from these role or reporting tables.
-- No SAGI tables, access scopes or workspace identifiers modified.

CREATE TABLE IF NOT EXISTS canonical_sync_events (
  event_id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_table TEXT NOT NULL,
  source_key TEXT NOT NULL,
  source_action TEXT NOT NULL CHECK(source_action IN ('INSERT','UPDATE','DELETE')),
  observed_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_canonical_sync_events_key
 ON canonical_sync_events(source_table,source_key,event_id);

CREATE TRIGGER IF NOT EXISTS trg_can2_org_insert
AFTER INSERT ON org_people
BEGIN

  INSERT OR IGNORE INTO user_registry(slack_member_id,registration_source)
    VALUES(NEW.member_id,'verified_onboarding');
  UPDATE user_registry SET
    display_name=NEW.name,employee_email=NEW.email,
    operational_team=NEW.team,primary_role_code=NEW.role,
    operational_active=NEW.active,profile_source='org_people_snapshot',
    profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    source_updated_at=NEW.updated_at,source_updated_by_member_id=NEW.updated_by_member_id
   WHERE slack_member_id=NEW.member_id;
  -- Preserve prior role history; UNKNOWN earlier start date stays NULL.
  UPDATE user_role_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.member_id)
     AND effective_to_utc IS NULL
     AND (operational_team IS NOT NEW.team OR role_code IS NOT NEW.role OR NEW.active<>1);
  INSERT INTO user_role_assignments
   (user_id,operational_team,role_code,source_table,source_key)
  SELECT u.user_id,NEW.team,NEW.role,'org_people',NEW.member_id
    FROM user_registry u
   WHERE u.slack_member_id=NEW.member_id AND NEW.active=1
     AND NOT EXISTS(
       SELECT 1 FROM user_role_assignments ra WHERE ra.user_id=u.user_id
       AND ra.operational_team=NEW.team AND ra.role_code=NEW.role
       AND ra.effective_to_utc IS NULL);
  -- A manager change/deactivation closes only the previous live edge.
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.member_id)
      AND relation_scope='ORG_MANAGER' AND effective_to_utc IS NULL
      AND (NEW.active<>1 OR NEW.manager_member_id IS NULL
           OR manager_user_id IS NOT
              (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.manager_member_id));
  INSERT INTO user_reporting_lines
    (user_id,manager_user_id,relation_scope,source_table,source_key)
  SELECT u.user_id,m.user_id,'ORG_MANAGER','org_people',NEW.member_id
    FROM user_registry u JOIN user_registry m
    ON m.slack_member_id=NEW.manager_member_id
   WHERE u.slack_member_id=NEW.member_id AND u.user_id<>m.user_id
     AND NEW.active=1
     AND NOT EXISTS(SELECT 1 FROM user_reporting_lines rl
       WHERE rl.user_id=u.user_id AND rl.relation_scope='ORG_MANAGER'
         AND rl.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_MANAGER','org_people',NEW.member_id,'manager_member_id',
         NEW.manager_member_id,'NO_VERIFIED_MANAGER_USER_ID'
   WHERE length(trim(coalesce(NEW.manager_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM user_registry m
                    WHERE m.slack_member_id=NEW.manager_member_id);
  -- ATL's official organization manager is its TL, not an inferred
  -- manager from a stale SDR compatibility row.
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.member_id)
      AND relation_scope='ATL_TL' AND effective_to_utc IS NULL
      AND (NEW.role<>'ATL' OR NEW.active<>1 OR NEW.manager_member_id IS NULL
          OR manager_user_id IS NOT
             (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.manager_member_id));
  INSERT INTO user_reporting_lines
    (user_id,manager_user_id,relation_scope,source_table,source_key)
  SELECT u.user_id,m.user_id,'ATL_TL','org_people',NEW.member_id
    FROM user_registry u
    JOIN user_registry m ON m.slack_member_id=NEW.manager_member_id
    JOIN user_role_assignments mr ON mr.user_id=m.user_id AND mr.role_code='TL'
      AND mr.effective_to_utc IS NULL
   WHERE NEW.role='ATL' AND NEW.active=1 AND u.slack_member_id=NEW.member_id
     AND u.user_id<>m.user_id
     AND NOT EXISTS(SELECT 1 FROM user_reporting_lines rl
       WHERE rl.user_id=u.user_id AND rl.relation_scope='ATL_TL'
       AND rl.effective_to_utc IS NULL);

  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('org_people',NEW.member_id,'INSERT');
END;

CREATE TRIGGER IF NOT EXISTS trg_can2_org_update
AFTER UPDATE ON org_people
BEGIN

  INSERT OR IGNORE INTO user_registry(slack_member_id,registration_source)
    VALUES(NEW.member_id,'verified_onboarding');
  UPDATE user_registry SET
    display_name=NEW.name,employee_email=NEW.email,
    operational_team=NEW.team,primary_role_code=NEW.role,
    operational_active=NEW.active,profile_source='org_people_snapshot',
    profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    source_updated_at=NEW.updated_at,source_updated_by_member_id=NEW.updated_by_member_id
   WHERE slack_member_id=NEW.member_id;
  -- Preserve prior role history; UNKNOWN earlier start date stays NULL.
  UPDATE user_role_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.member_id)
     AND effective_to_utc IS NULL
     AND (operational_team IS NOT NEW.team OR role_code IS NOT NEW.role OR NEW.active<>1);
  INSERT INTO user_role_assignments
   (user_id,operational_team,role_code,source_table,source_key)
  SELECT u.user_id,NEW.team,NEW.role,'org_people',NEW.member_id
    FROM user_registry u
   WHERE u.slack_member_id=NEW.member_id AND NEW.active=1
     AND NOT EXISTS(
       SELECT 1 FROM user_role_assignments ra WHERE ra.user_id=u.user_id
       AND ra.operational_team=NEW.team AND ra.role_code=NEW.role
       AND ra.effective_to_utc IS NULL);
  -- A manager change/deactivation closes only the previous live edge.
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.member_id)
      AND relation_scope='ORG_MANAGER' AND effective_to_utc IS NULL
      AND (NEW.active<>1 OR NEW.manager_member_id IS NULL
           OR manager_user_id IS NOT
              (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.manager_member_id));
  INSERT INTO user_reporting_lines
    (user_id,manager_user_id,relation_scope,source_table,source_key)
  SELECT u.user_id,m.user_id,'ORG_MANAGER','org_people',NEW.member_id
    FROM user_registry u JOIN user_registry m
    ON m.slack_member_id=NEW.manager_member_id
   WHERE u.slack_member_id=NEW.member_id AND u.user_id<>m.user_id
     AND NEW.active=1
     AND NOT EXISTS(SELECT 1 FROM user_reporting_lines rl
       WHERE rl.user_id=u.user_id AND rl.relation_scope='ORG_MANAGER'
         AND rl.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_MANAGER','org_people',NEW.member_id,'manager_member_id',
         NEW.manager_member_id,'NO_VERIFIED_MANAGER_USER_ID'
   WHERE length(trim(coalesce(NEW.manager_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM user_registry m
                    WHERE m.slack_member_id=NEW.manager_member_id);
  -- ATL's official organization manager is its TL, not an inferred
  -- manager from a stale SDR compatibility row.
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.member_id)
      AND relation_scope='ATL_TL' AND effective_to_utc IS NULL
      AND (NEW.role<>'ATL' OR NEW.active<>1 OR NEW.manager_member_id IS NULL
          OR manager_user_id IS NOT
             (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.manager_member_id));
  INSERT INTO user_reporting_lines
    (user_id,manager_user_id,relation_scope,source_table,source_key)
  SELECT u.user_id,m.user_id,'ATL_TL','org_people',NEW.member_id
    FROM user_registry u
    JOIN user_registry m ON m.slack_member_id=NEW.manager_member_id
    JOIN user_role_assignments mr ON mr.user_id=m.user_id AND mr.role_code='TL'
      AND mr.effective_to_utc IS NULL
   WHERE NEW.role='ATL' AND NEW.active=1 AND u.slack_member_id=NEW.member_id
     AND u.user_id<>m.user_id
     AND NOT EXISTS(SELECT 1 FROM user_reporting_lines rl
       WHERE rl.user_id=u.user_id AND rl.relation_scope='ATL_TL'
       AND rl.effective_to_utc IS NULL);

  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('org_people',NEW.member_id,'UPDATE');
END;

CREATE TRIGGER IF NOT EXISTS trg_can2_client_insert
AFTER INSERT ON account_team_mapping
BEGIN

  INSERT OR IGNORE INTO client_registry(account_key,registration_source)
    VALUES(NEW.account,'verified_onboarding');
  UPDATE client_registry SET
    display_name=NEW.account,operational_active=NEW.active,
    profile_source='account_team_mapping_snapshot',
    profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    source_updated_at=NEW.updated_at,
    source_updated_by_member_id=NEW.updated_by_member_id
   WHERE account_key=NEW.account;

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='COE' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.coe_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'COE','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.coe_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.coe_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='COE'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'COE',NEW.coe_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.coe_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.coe_member_id);

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='SDR' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.sdr_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'SDR','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.sdr_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.sdr_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='SDR'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'SDR',NEW.sdr_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.sdr_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.sdr_member_id);

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='ATL' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.atl_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'ATL','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.atl_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.atl_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='ATL'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'ATL',NEW.atl_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.atl_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.atl_member_id);

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='APM' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.apm_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'APM','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.apm_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.apm_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='APM'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'APM',NEW.apm_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.apm_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.apm_member_id);

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='PM' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.pm_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'PM','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.pm_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.pm_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='PM'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'PM',NEW.pm_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.pm_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.pm_member_id);

  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('account_team_mapping',NEW.account,'INSERT');
END;

CREATE TRIGGER IF NOT EXISTS trg_can2_client_update
AFTER UPDATE ON account_team_mapping
BEGIN

  UPDATE client_registry SET account_key=NEW.account
   WHERE account_key=OLD.account AND NEW.account<>OLD.account;
  UPDATE client_registry SET
    display_name=NEW.account,operational_active=NEW.active,
    profile_source='account_team_mapping_snapshot',
    profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    source_updated_at=NEW.updated_at,
    source_updated_by_member_id=NEW.updated_by_member_id
   WHERE account_key=NEW.account;

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='COE' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.coe_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'COE','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.coe_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.coe_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='COE'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'COE',NEW.coe_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.coe_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.coe_member_id);

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='SDR' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.sdr_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'SDR','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.sdr_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.sdr_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='SDR'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'SDR',NEW.sdr_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.sdr_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.sdr_member_id);

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='ATL' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.atl_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'ATL','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.atl_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.atl_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='ATL'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'ATL',NEW.atl_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.atl_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.atl_member_id);

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='APM' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.apm_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'APM','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.apm_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.apm_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='APM'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'APM',NEW.apm_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.apm_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.apm_member_id);

  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='PM' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.pm_member_id));
  INSERT INTO client_team_assignments
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'PM','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.pm_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.pm_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='PM'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'PM',NEW.pm_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.pm_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.pm_member_id);

  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('account_team_mapping',NEW.account,'UPDATE');
END;

CREATE TRIGGER IF NOT EXISTS trg_can2_sdr_insert
AFTER INSERT ON sdr_reporting_mapping
BEGIN

  -- A legacy SDR table can contain ATL self-rows and non-SDR people.
  -- Only a verified CURRENT SDR role can generate an SDR->ATL edge.
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.sdr_member_id)
     AND relation_scope='SDR_ATL' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR NEW.sdr_member_id=NEW.atl_member_id
       OR NOT EXISTS(SELECT 1 FROM user_registry u
           WHERE u.slack_member_id=NEW.sdr_member_id AND u.primary_role_code='SDR')
       OR manager_user_id IS NOT
           (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.atl_member_id));
  INSERT INTO user_reporting_lines
   (user_id,manager_user_id,relation_scope,evidence_status,source_table,source_key)
  SELECT u.user_id,m.user_id,'SDR_ATL',
    CASE WHEN length(trim(coalesce(p.manager_member_id,'')))>0
               AND p.manager_member_id<>NEW.atl_member_id
         THEN 'CONFLICT_REVIEW' ELSE 'CURRENT_SOURCE_ONLY' END,
     'sdr_reporting_mapping',NEW.sdr_member_id
   FROM user_registry u
   JOIN user_registry m ON m.slack_member_id=NEW.atl_member_id
   LEFT JOIN org_people p ON p.member_id=NEW.sdr_member_id
  WHERE u.slack_member_id=NEW.sdr_member_id AND u.primary_role_code='SDR'
    AND NEW.active=1 AND u.user_id<>m.user_id
    AND NOT EXISTS(SELECT 1 FROM user_reporting_lines rl
      WHERE rl.user_id=u.user_id AND rl.relation_scope='SDR_ATL'
        AND rl.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'INCOMPATIBLE_SDR_REPORTING_ROLE','sdr_reporting_mapping',NEW.sdr_member_id,
   'sdr_member_id',NEW.sdr_member_id,'SUBJECT_NOT_ACTIVE_SDR'
  WHERE NEW.active=1 AND NEW.sdr_member_id<>NEW.atl_member_id
    AND NOT EXISTS(SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.sdr_member_id
      AND u.primary_role_code='SDR' AND u.operational_active=1);
  -- ATL->TL edge can be introduced only for a verified operational ATL.
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.atl_member_id)
      AND relation_scope='ATL_TL' AND effective_to_utc IS NULL
      AND manager_user_id IS NOT (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.tl_member_id)
      AND NOT EXISTS(SELECT 1 FROM org_people p WHERE p.member_id=NEW.atl_member_id
                          AND p.role='ATL' AND p.manager_member_id IS NOT NULL);
  INSERT INTO user_reporting_lines
    (user_id,manager_user_id,relation_scope,source_table,source_key)
  SELECT a.user_id,t.user_id,'ATL_TL','sdr_reporting_mapping',NEW.sdr_member_id
  FROM user_registry a JOIN user_registry t ON t.slack_member_id=NEW.tl_member_id
  WHERE a.slack_member_id=NEW.atl_member_id AND a.primary_role_code='ATL'
    AND NEW.active=1 AND a.user_id<>t.user_id
    AND NOT EXISTS(SELECT 1 FROM user_reporting_lines l
       WHERE l.user_id=a.user_id AND l.relation_scope='ATL_TL'
         AND l.effective_to_utc IS NULL);

  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('sdr_reporting_mapping',NEW.sdr_member_id,'INSERT');
END;

CREATE TRIGGER IF NOT EXISTS trg_can2_sdr_update
AFTER UPDATE ON sdr_reporting_mapping
BEGIN

  -- A legacy SDR table can contain ATL self-rows and non-SDR people.
  -- Only a verified CURRENT SDR role can generate an SDR->ATL edge.
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.sdr_member_id)
     AND relation_scope='SDR_ATL' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR NEW.sdr_member_id=NEW.atl_member_id
       OR NOT EXISTS(SELECT 1 FROM user_registry u
           WHERE u.slack_member_id=NEW.sdr_member_id AND u.primary_role_code='SDR')
       OR manager_user_id IS NOT
           (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.atl_member_id));
  INSERT INTO user_reporting_lines
   (user_id,manager_user_id,relation_scope,evidence_status,source_table,source_key)
  SELECT u.user_id,m.user_id,'SDR_ATL',
    CASE WHEN length(trim(coalesce(p.manager_member_id,'')))>0
               AND p.manager_member_id<>NEW.atl_member_id
         THEN 'CONFLICT_REVIEW' ELSE 'CURRENT_SOURCE_ONLY' END,
     'sdr_reporting_mapping',NEW.sdr_member_id
   FROM user_registry u
   JOIN user_registry m ON m.slack_member_id=NEW.atl_member_id
   LEFT JOIN org_people p ON p.member_id=NEW.sdr_member_id
  WHERE u.slack_member_id=NEW.sdr_member_id AND u.primary_role_code='SDR'
    AND NEW.active=1 AND u.user_id<>m.user_id
    AND NOT EXISTS(SELECT 1 FROM user_reporting_lines rl
      WHERE rl.user_id=u.user_id AND rl.relation_scope='SDR_ATL'
        AND rl.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'INCOMPATIBLE_SDR_REPORTING_ROLE','sdr_reporting_mapping',NEW.sdr_member_id,
   'sdr_member_id',NEW.sdr_member_id,'SUBJECT_NOT_ACTIVE_SDR'
  WHERE NEW.active=1 AND NEW.sdr_member_id<>NEW.atl_member_id
    AND NOT EXISTS(SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.sdr_member_id
      AND u.primary_role_code='SDR' AND u.operational_active=1);
  -- ATL->TL edge can be introduced only for a verified operational ATL.
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=NEW.atl_member_id)
      AND relation_scope='ATL_TL' AND effective_to_utc IS NULL
      AND manager_user_id IS NOT (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.tl_member_id)
      AND NOT EXISTS(SELECT 1 FROM org_people p WHERE p.member_id=NEW.atl_member_id
                          AND p.role='ATL' AND p.manager_member_id IS NOT NULL);
  INSERT INTO user_reporting_lines
    (user_id,manager_user_id,relation_scope,source_table,source_key)
  SELECT a.user_id,t.user_id,'ATL_TL','sdr_reporting_mapping',NEW.sdr_member_id
  FROM user_registry a JOIN user_registry t ON t.slack_member_id=NEW.tl_member_id
  WHERE a.slack_member_id=NEW.atl_member_id AND a.primary_role_code='ATL'
    AND NEW.active=1 AND a.user_id<>t.user_id
    AND NOT EXISTS(SELECT 1 FROM user_reporting_lines l
       WHERE l.user_id=a.user_id AND l.relation_scope='ATL_TL'
         AND l.effective_to_utc IS NULL);

  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('sdr_reporting_mapping',NEW.sdr_member_id,'UPDATE');
END;

-- Terminal source deletes are preserved as historical ended relationships.
CREATE TRIGGER IF NOT EXISTS trg_can2_org_delete
AFTER DELETE ON org_people BEGIN
  UPDATE user_registry SET operational_active=0,
    profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE slack_member_id=OLD.member_id;
  UPDATE user_role_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=OLD.member_id)
   AND effective_to_utc IS NULL;
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=OLD.member_id)
   AND effective_to_utc IS NULL;
  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('org_people',OLD.member_id,'DELETE');
END;
CREATE TRIGGER IF NOT EXISTS trg_can2_client_delete
AFTER DELETE ON account_team_mapping BEGIN
  UPDATE client_registry SET operational_active=0,
    profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE account_key=OLD.account;
  UPDATE client_team_assignments SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=OLD.account)
    AND effective_to_utc IS NULL;
  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('account_team_mapping',OLD.account,'DELETE');
END;
CREATE TRIGGER IF NOT EXISTS trg_can2_sdr_delete
AFTER DELETE ON sdr_reporting_mapping BEGIN
  UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=OLD.sdr_member_id)
     AND relation_scope='SDR_ATL' AND effective_to_utc IS NULL;
  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('sdr_reporting_mapping',OLD.sdr_member_id,'DELETE');
END;

-- Stage 1 contained one SDR mapping subject whose actual operational role
-- is COE_ATL. End the invalid SDR edge without rewriting its original source.
UPDATE user_reporting_lines SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE relation_scope='SDR_ATL' AND effective_to_utc IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM user_registry u
     JOIN user_role_assignments r ON r.user_id=u.user_id
     WHERE u.user_id=user_reporting_lines.user_id
       AND u.operational_active=1 AND r.role_code='SDR' AND r.effective_to_utc IS NULL);
INSERT OR IGNORE INTO canonical_migration_exceptions
 (exception_type,source_table,source_key,source_field,source_reference,detail_code)
SELECT 'INCOMPATIBLE_SDR_REPORTING_ROLE','sdr_reporting_mapping',s.sdr_member_id,
       'sdr_member_id',s.sdr_member_id,'SUBJECT_NOT_ACTIVE_SDR'
FROM sdr_reporting_mapping s
LEFT JOIN user_registry u ON u.slack_member_id=s.sdr_member_id
WHERE s.active=1 AND s.sdr_member_id<>s.atl_member_id
 AND NOT EXISTS(SELECT 1 FROM user_role_assignments ra
   WHERE ra.user_id=u.user_id AND ra.role_code='SDR'
     AND ra.effective_to_utc IS NULL AND u.operational_active=1);

-- No legacy table dependency in these three canonical operational projections.
CREATE VIEW IF NOT EXISTS v_canonical_org_people_current AS
SELECT u.user_id,u.slack_member_id AS member_id,
       u.display_name AS name,u.employee_email AS email,
       u.operational_team AS team,u.primary_role_code AS role,
       m.slack_member_id AS manager_member_id,u.operational_active AS active,
       u.created_at_utc AS created_at,u.source_updated_at AS updated_at,
       u.source_updated_by_member_id AS updated_by_member_id
  FROM user_registry u
  LEFT JOIN user_reporting_lines l ON l.user_id=u.user_id
    AND l.relation_scope='ORG_MANAGER' AND l.effective_to_utc IS NULL
  LEFT JOIN user_registry m ON m.user_id=l.manager_user_id
 WHERE u.profile_source='org_people_snapshot';

CREATE VIEW IF NOT EXISTS v_canonical_account_team_current AS
SELECT c.client_id,c.account_key AS account,c.operational_active AS active,
       c.source_updated_at AS updated_at,c.source_updated_by_member_id AS updated_by_member_id,
       coe.slack_member_id AS coe_member_id,
       sdr.slack_member_id AS sdr_member_id,
       atl.slack_member_id AS atl_member_id,atl.display_name AS atl_name,
       apm.slack_member_id AS apm_member_id,
       pm.slack_member_id AS pm_member_id
 FROM client_registry c
 LEFT JOIN client_team_assignments kcoe ON kcoe.client_id=c.client_id
   AND kcoe.responsibility='COE' AND kcoe.effective_to_utc IS NULL
 LEFT JOIN user_registry coe ON coe.user_id=kcoe.user_id
 LEFT JOIN client_team_assignments ksdr ON ksdr.client_id=c.client_id
   AND ksdr.responsibility='SDR' AND ksdr.effective_to_utc IS NULL
 LEFT JOIN user_registry sdr ON sdr.user_id=ksdr.user_id
 LEFT JOIN client_team_assignments katl ON katl.client_id=c.client_id
   AND katl.responsibility='ATL' AND katl.effective_to_utc IS NULL
 LEFT JOIN user_registry atl ON atl.user_id=katl.user_id
 LEFT JOIN client_team_assignments kapm ON kapm.client_id=c.client_id
   AND kapm.responsibility='APM' AND kapm.effective_to_utc IS NULL
 LEFT JOIN user_registry apm ON apm.user_id=kapm.user_id
 LEFT JOIN client_team_assignments kpm ON kpm.client_id=c.client_id
   AND kpm.responsibility='PM' AND kpm.effective_to_utc IS NULL
 LEFT JOIN user_registry pm ON pm.user_id=kpm.user_id
 WHERE c.profile_source='account_team_mapping_snapshot';

-- Do not convert ATL self-row compatibility records into a self-manager edge.
-- Only verified SDR primary roles contribute to the canonical SDR hierarchy.
-- Use the canonical organizational manager graph for current SDR hierarchy.
-- Compatibility SDR rows that represent ATL themselves are represented only
-- as ATL self-display rows (not self-management). Role-mismatched rows remain
-- in the reconciliation exceptions, never granted SDR scope.
CREATE VIEW IF NOT EXISTS v_canonical_sdr_reporting_current AS
SELECT su.slack_member_id AS sdr_member_id,su.display_name AS sdr_name,
       su.employee_email AS sdr_email,
       au.slack_member_id AS atl_member_id,au.display_name AS atl_name,
       au.employee_email AS atl_email,
       tu.slack_member_id AS tl_member_id,tu.display_name AS tl_name,
       tu.employee_email AS tl_email,su.operational_active AS active,
       su.source_updated_at AS updated_at
  FROM user_registry su
  JOIN user_reporting_lines sa ON sa.user_id=su.user_id
    AND sa.relation_scope='ORG_MANAGER' AND sa.effective_to_utc IS NULL
  JOIN user_registry au ON au.user_id=sa.manager_user_id
    AND au.primary_role_code='ATL' AND au.operational_active=1
  LEFT JOIN user_reporting_lines at ON at.user_id=au.user_id
    AND at.relation_scope='ORG_MANAGER' AND at.effective_to_utc IS NULL
  LEFT JOIN user_registry tu ON tu.user_id=at.manager_user_id
    AND tu.primary_role_code='TL' AND tu.operational_active=1
 WHERE su.primary_role_code='SDR' AND su.operational_active=1
UNION ALL
SELECT au.slack_member_id,au.display_name,au.employee_email,
       au.slack_member_id,au.display_name,au.employee_email,
       tu.slack_member_id,tu.display_name,tu.employee_email,
       au.operational_active,au.source_updated_at
  FROM user_registry au
  JOIN user_reporting_lines at ON at.user_id=au.user_id
    AND at.relation_scope='ORG_MANAGER' AND at.effective_to_utc IS NULL
  JOIN user_registry tu ON tu.user_id=at.manager_user_id
    AND tu.primary_role_code='TL' AND tu.operational_active=1
 WHERE au.primary_role_code='ATL' AND au.operational_active=1;

CREATE VIEW IF NOT EXISTS v_canonical_ops_cutover_health AS
SELECT 'org_people' AS domain,
       (SELECT COUNT(*) FROM org_people) AS legacy_count,
       (SELECT COUNT(*) FROM v_canonical_org_people_current) AS canonical_count,
       (SELECT COUNT(*) FROM canonical_migration_exceptions WHERE review_status='PENDING'
         AND exception_type='MANAGER_WITHOUT_ORG_PROFILE') AS unresolved
UNION ALL
SELECT 'account_team_mapping',
       (SELECT COUNT(*) FROM account_team_mapping),
       (SELECT COUNT(*) FROM v_canonical_account_team_current),
       (SELECT COUNT(*) FROM canonical_migration_exceptions WHERE review_status='PENDING'
         AND exception_type='UNREGISTERED_CLIENT_OWNER')
UNION ALL
SELECT 'sdr_reporting_mapping',
       (SELECT COUNT(*) FROM sdr_reporting_mapping WHERE active=1),
       (SELECT COUNT(*) FROM v_canonical_sdr_reporting_current),
       (SELECT COUNT(*) FROM canonical_migration_exceptions WHERE review_status='PENDING'
         AND exception_type IN ('SDR_SELF_ATL_REFERENCE','SDR_ORG_MANAGER_DRIFT',
                                'INCOMPATIBLE_SDR_REPORTING_ROLE'));
