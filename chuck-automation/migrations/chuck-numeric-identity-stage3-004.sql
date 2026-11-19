-- CHUCK numeric identity Stage 3: historical evidence and operation readers.
-- Deliberate SAGI exclusion: no SAGI objects, SAGI joins, or permissions.
-- Existing source tables are authoritative. Identifiers and human display names stay unchanged.
-- The COE_MASTER label is historical free text, not proof of legal-entity equivalence.
-- All SOURCE-ONLY / CURRENT-DIRECTORY matches are explicitly distinguished from
-- QBO IDs recorded at intake. No historical manager/COE ownership is invented.

-- Resolve pre-Stage-2 CHUCK intake using its own stored source keys.
-- Provenance explicitly says OBSERVED_NOW: not a reconstructed historical owner.
-- Missing/ambiguous entries remain NULL, but every source submission is accounted for.
INSERT OR IGNORE INTO qbo_intake_identity_links (
  submission_id,response_id,client_id,sdr_user_id,atl_user_id,tl_user_id,
  client_resolution,sdr_resolution,atl_resolution,tl_resolution,resolution_version
)
SELECT v.submission_id,v.response_id,v.client_id,v.sdr_user_id,v.atl_user_id,v.tl_user_id,
       v.client_resolution,v.sdr_resolution,
       CASE WHEN length(trim(coalesce(q.atl_member_id,'')))=0 THEN 'MISSING'
            WHEN v.atl_user_id IS NULL THEN 'UNRESOLVED' ELSE 'MATCHED' END,
       CASE WHEN length(trim(coalesce(q.tl_member_id,'')))=0 THEN 'MISSING'
            WHEN v.tl_user_id IS NULL THEN 'UNRESOLVED' ELSE 'MATCHED' END,
       'numeric-id-v1-backfill-observed-20261119'
  FROM v_identity_qbo_intake_current AS v
  JOIN qbo_intake_submissions AS q ON q.submission_id=v.submission_id;

-- Historical account labels require verifiable, APPROVED aliases, never fuzzy matching.
-- This empty table is an approval destination, NOT an automatic guess resolver.
CREATE TABLE IF NOT EXISTS client_verified_aliases (
  normalized_alias TEXT PRIMARY KEY
    CHECK (length(normalized_alias)>0 AND normalized_alias=lower(trim(normalized_alias))),
  client_id INTEGER NOT NULL REFERENCES client_registry(client_id),
  source_alias TEXT NOT NULL CHECK(length(trim(source_alias))>0),
  approved_by_slack_member_id TEXT NOT NULL CHECK(length(trim(approved_by_slack_member_id))>0),
  evidence_reference TEXT NOT NULL CHECK(length(trim(evidence_reference))>0),
  approval_reason TEXT NOT NULL CHECK(length(trim(approval_reason))>0),
  approved_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Do not silently recycle or relink a reviewed historical alias.
CREATE TRIGGER IF NOT EXISTS trg_client_verified_alias_no_update
BEFORE UPDATE ON client_verified_aliases
BEGIN SELECT RAISE(ABORT,'verified client alias is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_client_verified_alias_no_delete
BEFORE DELETE ON client_verified_aliases
BEGIN SELECT RAISE(ABORT,'verified client alias cannot be deleted'); END;

-- Every nonblank normalized registry key must be unambiguous before use.
CREATE VIEW IF NOT EXISTS v_identity_account_key_evidence AS
WITH direct AS (
  SELECT lower(trim(account_key)) AS key, COUNT(*) AS n, MIN(client_id) AS client_id
    FROM client_registry GROUP BY lower(trim(account_key))
), aliases AS (
  SELECT a.normalized_alias AS key, COUNT(*) AS n, MIN(a.client_id) AS client_id
    FROM client_verified_aliases a
   WHERE NOT EXISTS (SELECT 1 FROM direct d WHERE d.key=a.normalized_alias)
   GROUP BY a.normalized_alias
)
SELECT d.key AS normalized_key,
       CASE WHEN d.n=1 THEN d.client_id ELSE NULL END AS client_id,
       CASE WHEN d.n=1 THEN 'VERIFIED_CURRENT_ACCOUNT_KEY' ELSE 'AMBIGUOUS_CURRENT_ACCOUNT_KEY' END AS source
  FROM direct d
UNION ALL
SELECT a.key,
       CASE WHEN a.n=1 THEN a.client_id ELSE NULL END,
       CASE WHEN a.n=1 THEN 'HUMAN_APPROVED_ALIAS' ELSE 'AMBIGUOUS_ALIAS' END
  FROM aliases a;

-- SOURCE qbo_records may come from QFR, CHUCK Slack or historical import.
-- For historical QBOs, a current account/email match is only a candidate.
-- Signed CHUCK intake is the one path that has stable source identity evidence.
CREATE VIEW IF NOT EXISTS v_identity_qbo_historical_evidence AS
WITH recent_links AS (
  SELECT response_id,COUNT(*) n,MIN(client_id) client_id,MIN(sdr_user_id) sdr_user_id
    FROM qbo_intake_identity_links
   GROUP BY response_id
), current_email AS (
  SELECT lower(trim(p.email)) AS normalized_email,
         COUNT(DISTINCT u.user_id) AS n,MIN(u.user_id) AS candidate_user_id
    FROM org_people p JOIN user_registry u ON u.slack_member_id=p.member_id
   WHERE length(trim(coalesce(p.email,'')))>0
   GROUP BY lower(trim(p.email))
)
SELECT q.id AS response_id,q.record_type,q.account AS source_account,q.email AS source_email,
       CASE WHEN l.n=1 THEN l.client_id ELSE a.client_id END AS client_id,
       CASE WHEN l.n=1 THEN l.sdr_user_id ELSE NULL END AS historically_recorded_sdr_user_id,
       CASE WHEN e.n=1 THEN e.candidate_user_id ELSE NULL END AS current_email_candidate_user_id,
       CASE WHEN l.n>1 THEN 'DUPLICATE_INTAKE_REFERENCE'
            WHEN l.n=1 AND l.client_id IS NOT NULL THEN 'INTAKE_RECORDED_CLIENT'
            WHEN length(trim(coalesce(q.account,'')))=0 THEN 'MISSING_SOURCE_ACCOUNT'
            WHEN a.normalized_key IS NULL THEN 'UNRESOLVED_SOURCE_ACCOUNT'
            WHEN a.client_id IS NULL THEN 'AMBIGUOUS_SOURCE_ACCOUNT'
            WHEN a.source='HUMAN_APPROVED_ALIAS' THEN 'HUMAN_APPROVED_ALIAS'
            ELSE 'CURRENT_ACCOUNT_KEY_ONLY' END AS client_evidence,
       CASE WHEN l.n>1 THEN 'DUPLICATE_INTAKE_REFERENCE'
            WHEN l.n=1 AND l.sdr_user_id IS NOT NULL THEN 'INTAKE_RECORDED_SDR'
            WHEN length(trim(coalesce(q.email,'')))=0 THEN 'MISSING_SOURCE_EMAIL'
            WHEN e.n IS NULL THEN 'UNRESOLVED_CURRENT_EMAIL'
            WHEN e.n>1 THEN 'AMBIGUOUS_CURRENT_EMAIL'
            ELSE 'CURRENT_EMAIL_CANDIDATE_ONLY' END AS sdr_evidence
  FROM qbo_records q
  LEFT JOIN recent_links l ON l.response_id=q.id
  LEFT JOIN v_identity_account_key_evidence a ON a.normalized_key=lower(trim(q.account))
  LEFT JOIN current_email e ON e.normalized_email=lower(trim(q.email));

-- Historical COE_MASTER records stay untouched; only labels with direct keys
-- or individually reviewed aliases resolve. No per-contact writes across 318k+ rows.
CREATE VIEW IF NOT EXISTS v_identity_coe_master_client_evidence AS
SELECT m.id AS contact_id, m.client AS source_client_label,
       a.client_id,
       CASE WHEN length(trim(coalesce(m.client,'')))=0 THEN 'MISSING_CLIENT_LABEL'
            WHEN a.normalized_key IS NULL THEN 'UNRESOLVED_CLIENT_LABEL'
            WHEN a.client_id IS NULL THEN 'AMBIGUOUS_CLIENT_LABEL'
            ELSE a.source END AS client_evidence
  FROM COE_MASTER AS m
  LEFT JOIN v_identity_account_key_evidence a
    ON a.normalized_key=lower(trim(m.client));

-- One row per distinct historical Client label; suitable for manual review.
CREATE VIEW IF NOT EXISTS v_identity_coe_legacy_client_labels AS
SELECT lower(trim(coalesce(m.client,''))) AS normalized_label,
       MIN(m.client) AS sample_label,COUNT(*) AS contacts,
       MIN(a.client_id) AS client_id,
       CASE WHEN length(trim(coalesce(m.client,'')))=0 THEN 'MISSING_CLIENT_LABEL'
            WHEN MAX(a.normalized_key) IS NULL THEN 'UNRESOLVED_CLIENT_LABEL'
            WHEN MIN(a.client_id) IS NULL THEN 'AMBIGUOUS_CLIENT_LABEL'
            ELSE MAX(a.source) END AS client_evidence
  FROM COE_MASTER AS m
  LEFT JOIN v_identity_account_key_evidence a ON a.normalized_key=lower(trim(m.client))
 GROUP BY lower(trim(coalesce(m.client,'')));

-- Today / EOD operational reports can join these IDs internally.
-- Use account key evidence, not an inference from the historical manager.
CREATE VIEW IF NOT EXISTS v_identity_daily_qbo_current AS
SELECT q.id AS response_id,q.booked_date,q.actual_date,q.qbo,q.account,q.company_name,
       e.client_id,e.client_evidence,
       e.historically_recorded_sdr_user_id AS recorded_sdr_user_id,
       e.current_email_candidate_user_id,
       e.sdr_evidence,
       coe.user_id AS current_coe_user_id,
       coe.slack_member_id AS current_coe_slack_member_id,
       coe.employee_name AS current_coe_name,
       q.updated_at AS source_updated_at
  FROM qbo_records q
  JOIN v_identity_qbo_historical_evidence e ON e.response_id=q.id
  LEFT JOIN v_identity_client_assignments_current coe
    ON coe.client_id=e.client_id
   AND coe.assignment_role='COE'
   AND coe.account_active=1;

-- Start-of-day meeting snapshots are append-only, so expose numeric client
-- evidence as a separate read, without rewriting their original snapshots.
CREATE VIEW IF NOT EXISTS v_identity_daily_sod_current AS
SELECT s.business_date,s.meeting_id,s.account AS captured_account,s.sdr_name AS captured_sdr_name,
       e.client_id,e.client_evidence,e.historically_recorded_sdr_user_id AS recorded_sdr_user_id,
       e.sdr_evidence
  FROM chuck_report_sod_meetings AS s
  LEFT JOIN v_identity_qbo_historical_evidence AS e ON e.response_id=s.meeting_id;

-- Operational reconciliation summary; deliberately excludes SAGI.
CREATE VIEW IF NOT EXISTS v_identity_stage3_reconciliation AS
SELECT 'QBO_HISTORY' AS domain,client_evidence AS status,COUNT(*) AS records
  FROM v_identity_qbo_historical_evidence GROUP BY client_evidence
UNION ALL
SELECT 'COE_MASTER',client_evidence,COUNT(*) FROM v_identity_coe_master_client_evidence GROUP BY client_evidence
UNION ALL
SELECT 'QBO_INTAKE',client_resolution,COUNT(*) FROM qbo_intake_identity_links GROUP BY client_resolution
UNION ALL
SELECT 'ACCOUNT_OWNERS',resolution,COUNT(*) FROM v_identity_client_assignments_current GROUP BY resolution;
