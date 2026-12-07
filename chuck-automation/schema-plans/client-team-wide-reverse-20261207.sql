-- Reverse only after coordinated cutover. Preserves current wide data, not a stale snapshot.
CREATE TABLE "client_team_assignments_row_rollback" (
  client_assignment_id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES client_registry(client_id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  responsibility TEXT NOT NULL CHECK(responsibility IN ('COE','SDR','ATL','APM','PM')),
  effective_from_utc TEXT,
  effective_to_utc TEXT,
  observed_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  evidence_status TEXT NOT NULL DEFAULT 'CURRENT_SOURCE_ONLY'
    CHECK(evidence_status IN ('CURRENT_SOURCE_ONLY','VERIFIED_EFFECTIVE_DATE')),
  source_table TEXT NOT NULL DEFAULT 'account_team_mapping',
  source_key TEXT NOT NULL,
  CHECK(effective_to_utc IS NULL OR effective_from_utc IS NULL OR effective_to_utc>effective_from_utc)
);
INSERT INTO client_team_assignments_row_rollback(client_assignment_id,client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key) SELECT client_assignment_id,client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key FROM v_client_team_assignment_rows WHERE client_assignment_id IS NOT NULL;
INSERT INTO client_team_assignments_row_rollback(client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key) SELECT client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key FROM v_client_team_assignment_rows WHERE client_assignment_id IS NULL;
CREATE TABLE client_team_reverse_guard(ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO client_team_reverse_guard SELECT CASE WHEN (SELECT count(*) FROM client_team_assignments_row_rollback)=(SELECT count(*) FROM v_client_team_assignment_rows) AND NOT EXISTS(SELECT client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key FROM v_client_team_assignment_rows EXCEPT SELECT client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key FROM client_team_assignments_row_rollback) AND NOT EXISTS(SELECT client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key FROM client_team_assignments_row_rollback EXCEPT SELECT client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key FROM v_client_team_assignment_rows) AND NOT EXISTS(SELECT client_assignment_id,client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key FROM v_client_team_assignment_rows WHERE client_assignment_id IS NOT NULL EXCEPT SELECT client_assignment_id,client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key FROM client_team_assignments_row_rollback) THEN 1 ELSE 0 END;
DROP TABLE client_team_reverse_guard;
DROP TRIGGER "trg_client_team_assignment_command";
DROP TRIGGER "trg_client_team_wide_enroll";
DROP TRIGGER "trg_client_team_history_user_delete";
DROP TRIGGER "trg_client_team_history_user_rekey";
DROP TRIGGER "trg_can2_client_insert";
DROP TRIGGER "trg_can2_client_update";
DROP TRIGGER "trg_can2_client_delete";
DROP VIEW "v_canonical_account_team_current";
DROP VIEW "v_canonical_coe_scope_current";
DROP VIEW "v_canonical_stage2_data_quality";
DROP VIEW "v_canonical_client_owner_ref_evidence";
DROP VIEW "SDRTL-Client-Overview";
DROP VIEW "v_canonical_daily_qbo_current";
DROP VIEW "v_client_team_assignment_rows";
DROP TABLE client_team_assignments;
CREATE VIEW v_client_team_assignment_rows AS SELECT client_assignment_id,client_id,user_id,responsibility,effective_from_utc,effective_to_utc,observed_at_utc,evidence_status,source_table,source_key FROM client_team_assignments_row_rollback;
CREATE TRIGGER trg_client_team_assignment_command INSTEAD OF INSERT ON v_client_team_assignment_rows BEGIN
SELECT CASE WHEN NEW.client_id IS NULL OR NOT EXISTS(SELECT 1 FROM client_registry WHERE client_id=NEW.client_id) OR NEW.responsibility IS NULL OR NEW.responsibility NOT IN ('SDR','ATL','APM','PM','COE') OR NEW.effective_to_utc IS NOT NULL OR NEW.observed_at_utc IS NULL OR julianday(NEW.observed_at_utc) IS NULL OR NEW.evidence_status IS NULL OR NEW.evidence_status NOT IN ('CURRENT_SOURCE_ONLY','VERIFIED_EFFECTIVE_DATE') OR NEW.source_table IS NULL OR NEW.source_table NOT IN ('canonical_admin_writer','account_team_mapping') OR NEW.source_key IS NULL OR NOT EXISTS(SELECT 1 FROM client_registry WHERE client_id=NEW.client_id AND account_key=NEW.source_key) OR (NEW.evidence_status='VERIFIED_EFFECTIVE_DATE' AND (NEW.effective_from_utc IS NULL OR NEW.effective_from_utc<>NEW.observed_at_utc)) OR (NEW.evidence_status='CURRENT_SOURCE_ONLY' AND NEW.effective_from_utc IS NOT NULL) OR (NEW.user_id IS NOT NULL AND (NEW.user_id<>CAST(NEW.user_id AS INTEGER) OR NOT EXISTS(SELECT 1 FROM user_registry WHERE user_id=NEW.user_id))) THEN RAISE(ABORT,'Invalid canonical client team command') END;
UPDATE client_team_assignments_row_rollback SET effective_to_utc=NEW.observed_at_utc WHERE client_id=NEW.client_id AND responsibility=NEW.responsibility AND effective_to_utc IS NULL AND user_id IS NOT NEW.user_id;
INSERT INTO client_team_assignments_row_rollback(client_id,user_id,responsibility,effective_from_utc,observed_at_utc,evidence_status,source_table,source_key) SELECT NEW.client_id,NEW.user_id,NEW.responsibility,NEW.effective_from_utc,NEW.observed_at_utc,NEW.evidence_status,NEW.source_table,NEW.source_key WHERE NEW.user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback WHERE client_id=NEW.client_id AND responsibility=NEW.responsibility AND effective_to_utc IS NULL);
END;
CREATE VIEW v_canonical_account_team_current AS
SELECT c.client_id,c.account_key AS account,c.operational_active AS active,
       c.source_updated_at AS updated_at,c.source_updated_by_member_id AS updated_by_member_id,
       coe.slack_member_id AS coe_member_id,
       sdr.slack_member_id AS sdr_member_id,
       atl.slack_member_id AS atl_member_id,atl.display_name AS atl_name,
       apm.slack_member_id AS apm_member_id,
       pm.slack_member_id AS pm_member_id
 FROM client_registry c
 LEFT JOIN client_team_assignments_row_rollback kcoe ON kcoe.client_id=c.client_id
   AND kcoe.responsibility='COE' AND kcoe.effective_to_utc IS NULL
 LEFT JOIN user_registry coe ON coe.user_id=kcoe.user_id
 LEFT JOIN client_team_assignments_row_rollback ksdr ON ksdr.client_id=c.client_id
   AND ksdr.responsibility='SDR' AND ksdr.effective_to_utc IS NULL
 LEFT JOIN user_registry sdr ON sdr.user_id=ksdr.user_id
 LEFT JOIN client_team_assignments_row_rollback katl ON katl.client_id=c.client_id
   AND katl.responsibility='ATL' AND katl.effective_to_utc IS NULL
 LEFT JOIN user_registry atl ON atl.user_id=katl.user_id
 LEFT JOIN client_team_assignments_row_rollback kapm ON kapm.client_id=c.client_id
   AND kapm.responsibility='APM' AND kapm.effective_to_utc IS NULL
 LEFT JOIN user_registry apm ON apm.user_id=kapm.user_id
 LEFT JOIN client_team_assignments_row_rollback kpm ON kpm.client_id=c.client_id
   AND kpm.responsibility='PM' AND kpm.effective_to_utc IS NULL
 LEFT JOIN user_registry pm ON pm.user_id=kpm.user_id
 WHERE c.profile_source='account_team_mapping_snapshot';
CREATE VIEW v_canonical_coe_scope_current AS
SELECT u.user_id,u.slack_member_id,u.display_name AS requester_name,
       c.client_id,c.account_key AS account
 FROM client_team_assignments_row_rollback a
 JOIN user_registry u ON u.user_id=a.user_id AND u.operational_active=1
 JOIN client_registry c ON c.client_id=a.client_id AND c.operational_active=1
 WHERE a.responsibility='COE' AND a.effective_to_utc IS NULL;
CREATE VIEW v_canonical_stage2_data_quality AS
SELECT 'EMPLOYEE_ROLE' domain,
       CASE WHEN u.primary_role_code IS NULL THEN 'NO_OPERATIONAL_ROLE'
            WHEN r.role_assignment_id IS NULL AND u.operational_active=1
              THEN 'MISSING_ACTIVE_ASSIGNMENT'
            ELSE 'OBSERVED' END status,COUNT(*) records
FROM user_registry u LEFT JOIN user_role_assignments r
  ON r.user_id=u.user_id AND r.role_code=u.primary_role_code
   AND r.operational_team=u.operational_team AND r.effective_to_utc IS NULL
WHERE u.profile_source='org_people_snapshot'
GROUP BY status
UNION ALL
SELECT 'CLIENT_OWNER',CASE WHEN a.client_id IS NULL THEN 'NONE_OR_UNRESOLVED' ELSE 'VERIFIED_ID' END,
       COUNT(*)
 FROM client_registry c
 LEFT JOIN client_team_assignments_row_rollback a ON a.client_id=c.client_id
    AND a.responsibility='COE' AND a.effective_to_utc IS NULL
 WHERE c.profile_source='account_team_mapping_snapshot'
 GROUP BY CASE WHEN a.client_id IS NULL THEN 'NONE_OR_UNRESOLVED' ELSE 'VERIFIED_ID' END
UNION ALL
SELECT 'SDR_GRAPH',
       CASE WHEN r.user_id IS NULL THEN 'MISSING_SDR_ATL_EDGE' ELSE 'VERIFIED_ID' END,COUNT(*)
 FROM user_registry u
 LEFT JOIN user_reporting_lines r ON r.user_id=u.user_id
   AND r.relation_scope='ORG_MANAGER' AND r.effective_to_utc IS NULL
 WHERE u.operational_active=1 AND u.primary_role_code='SDR'
 GROUP BY CASE WHEN r.user_id IS NULL THEN 'MISSING_SDR_ATL_EDGE' ELSE 'VERIFIED_ID' END;
CREATE VIEW v_canonical_client_owner_ref_evidence AS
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
 LEFT JOIN client_team_assignments_row_rollback ca
   ON ca.client_id=r.client_id AND ca.responsibility=r.responsibility
      AND ca.effective_to_utc IS NULL;
CREATE VIEW "SDRTL-Client-Overview" AS
SELECT c.client_id,c.account_key,c.display_name AS client_name,
       c.operational_active AS active,
       osdr.user_id AS canonical_sdr_user_id,
       osdr.display_name AS canonical_sdr_name,
       osdr.slack_member_id AS canonical_sdr_member_id,
       oatl.user_id AS canonical_atl_user_id,
       oatl.display_name AS canonical_atl_name,
       oatl.slack_member_id AS canonical_atl_member_id,
       p.priority,p.risk_level,
       COALESCE(p.outreach_mode,'UNSPECIFIED') AS outreach_mode,
       p.review_due_date,
       p.updated_by_user_id AS plan_updated_by_user_id,
       p.updated_at_utc AS plan_updated_at_utc,
       p.version AS plan_version,
       c.source_updated_at,c.source_updated_by_member_id
FROM client_registry c
LEFT JOIN client_team_assignments_row_rollback asdr ON asdr.client_id=c.client_id
 AND asdr.responsibility='SDR' AND asdr.effective_to_utc IS NULL
LEFT JOIN user_registry osdr ON osdr.user_id=asdr.user_id
LEFT JOIN client_team_assignments_row_rollback aatl ON aatl.client_id=c.client_id
 AND aatl.responsibility='ATL' AND aatl.effective_to_utc IS NULL
LEFT JOIN user_registry oatl ON oatl.user_id=aatl.user_id
LEFT JOIN "SDRTL-Client-Management" p ON p.client_id=c.client_id;
CREATE VIEW v_canonical_daily_qbo_current AS
SELECT q.id AS response_id,q.booked_date,q.actual_date,q.qbo,
       q.account,q.company_name,e.client_id,e.client_evidence,
       e.historically_recorded_sdr_user_id AS recorded_sdr_user_id,
       e.current_email_candidate_user_id,e.sdr_evidence,
       coe.user_id AS current_coe_user_id,
       coe.slack_member_id AS current_coe_slack_member_id,
       coe.display_name AS current_coe_name,
       q.updated_at AS source_updated_at
 FROM qbo_records q
 JOIN v_canonical_qbo_evidence e ON e.response_id=q.id
 LEFT JOIN client_team_assignments_row_rollback ca ON ca.client_id=e.client_id
   AND ca.responsibility='COE' AND ca.effective_to_utc IS NULL
 LEFT JOIN user_registry coe ON coe.user_id=ca.user_id
   AND coe.operational_active=1;
CREATE VIEW v_client_current_team AS
WITH ranked AS (
  SELECT a.*,
    CASE WHEN effective_to_utc IS NULL THEN 0
      ELSE ROW_NUMBER() OVER (
        PARTITION BY client_id,responsibility,(effective_to_utc IS NULL)
        ORDER BY effective_to_utc DESC,client_assignment_id DESC
      )
    END AS slot
  FROM client_team_assignments_row_rollback a
), packed AS (
  SELECT client_id,slot,
    MAX(CASE WHEN responsibility='SDR' THEN user_id END) AS sdr_id,
    MAX(CASE WHEN responsibility='ATL' THEN user_id END) AS atl_id,
    MAX(CASE WHEN responsibility='APM' THEN user_id END) AS apm_id,
    MAX(CASE WHEN responsibility='PM' THEN user_id END) AS pm_id,
    MAX(CASE WHEN responsibility='COE' THEN user_id END) AS coe_id,
    json_group_object(responsibility,json_object(
      'user_id',user_id,
      'effective_from_utc',effective_from_utc,
      'effective_to_utc',effective_to_utc,
      'observed_at_utc',observed_at_utc,
      'evidence_status',evidence_status
    )) AS assignment
  FROM ranked
  WHERE slot BETWEEN 0 AND 5
  GROUP BY client_id,slot
)
SELECT c.client_id,
  p.sdr_id,p.atl_id,p.apm_id,p.pm_id,p.coe_id,
  p.assignment AS current_assignment,
  h1.assignment AS previous_assignment_1,
  h2.assignment AS previous_assignment_2,
  h3.assignment AS previous_assignment_3,
  h4.assignment AS previous_assignment_4,
  h5.assignment AS previous_assignment_5
FROM client_registry c
LEFT JOIN packed p ON p.client_id=c.client_id AND p.slot=0
LEFT JOIN packed h1 ON h1.client_id=c.client_id AND h1.slot=1
LEFT JOIN packed h2 ON h2.client_id=c.client_id AND h2.slot=2
LEFT JOIN packed h3 ON h3.client_id=c.client_id AND h3.slot=3
LEFT JOIN packed h4 ON h4.client_id=c.client_id AND h4.slot=4
LEFT JOIN packed h5 ON h5.client_id=c.client_id AND h5.slot=5;
CREATE TRIGGER trg_can2_client_insert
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

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='COE' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.coe_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'COE','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.coe_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.coe_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='COE'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'COE',NEW.coe_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.coe_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.coe_member_id);

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='SDR' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.sdr_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'SDR','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.sdr_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.sdr_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='SDR'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'SDR',NEW.sdr_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.sdr_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.sdr_member_id);

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='ATL' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.atl_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'ATL','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.atl_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.atl_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='ATL'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'ATL',NEW.atl_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.atl_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.atl_member_id);

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='APM' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.apm_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'APM','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.apm_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.apm_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='APM'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'APM',NEW.apm_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.apm_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.apm_member_id);

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='PM' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.pm_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'PM','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.pm_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.pm_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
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
CREATE TRIGGER trg_can2_client_update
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

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='COE' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.coe_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'COE','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.coe_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.coe_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='COE'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'COE',NEW.coe_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.coe_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.coe_member_id);

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='SDR' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.sdr_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'SDR','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.sdr_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.sdr_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='SDR'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'SDR',NEW.sdr_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.sdr_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.sdr_member_id);

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='ATL' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.atl_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'ATL','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.atl_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.atl_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='ATL'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'ATL',NEW.atl_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.atl_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.atl_member_id);

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='APM' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.apm_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'APM','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.apm_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.apm_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
       WHERE ca.client_id=c.client_id AND ca.responsibility='APM'
         AND ca.effective_to_utc IS NULL);
  INSERT OR IGNORE INTO canonical_migration_exceptions
    (exception_type,source_table,source_key,source_field,source_reference,detail_code)
  SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',NEW.account,
         'APM',NEW.apm_member_id,'NO_VERIFIED_USER_ID'
  WHERE length(trim(coalesce(NEW.apm_member_id,'')))>0
    AND NOT EXISTS (SELECT 1 FROM user_registry u WHERE u.slack_member_id=NEW.apm_member_id);

  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=NEW.account)
     AND responsibility='PM' AND effective_to_utc IS NULL
     AND (NEW.active<>1 OR user_id IS NOT
       (SELECT user_id FROM user_registry WHERE slack_member_id=NEW.pm_member_id));
  INSERT INTO client_team_assignments_row_rollback
    (client_id,user_id,responsibility,source_table,source_key)
  SELECT c.client_id,u.user_id,'PM','account_team_mapping',NEW.account
    FROM client_registry c
    JOIN user_registry u ON u.slack_member_id=NEW.pm_member_id
   WHERE c.account_key=NEW.account AND NEW.active=1 AND length(trim(coalesce(NEW.pm_member_id,'')))>0
     AND NOT EXISTS(SELECT 1 FROM client_team_assignments_row_rollback ca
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
CREATE TRIGGER trg_can2_client_delete
AFTER DELETE ON account_team_mapping BEGIN
  UPDATE client_registry SET operational_active=0,
    profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE account_key=OLD.account;
  UPDATE client_team_assignments_row_rollback SET effective_to_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=OLD.account)
    AND effective_to_utc IS NULL;
  INSERT INTO canonical_sync_events(source_table,source_key,source_action)
  VALUES('account_team_mapping',OLD.account,'DELETE');
END;
ALTER TABLE client_team_assignments_row_rollback RENAME TO client_team_assignments;
CREATE INDEX idx_client_assignments_user ON client_team_assignments(user_id);
CREATE UNIQUE INDEX ux_client_responsibility_active ON client_team_assignments(client_id,responsibility) WHERE effective_to_utc IS NULL;
