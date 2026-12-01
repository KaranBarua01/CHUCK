-- STAGED ONLY. Deploy reviewed LYNX storage compatibility first.
-- Existing rows, live views, QFR column contracts and workflow triggers unchanged.
ALTER TABLE qbo_records ADD COLUMN recorded_client_id INTEGER
 CHECK(recorded_client_id IS NULL OR (typeof(recorded_client_id)='integer' AND recorded_client_id>0));
ALTER TABLE qbo_records ADD COLUMN recorded_client_account_key TEXT
 CHECK((recorded_client_id IS NULL AND recorded_client_account_key IS NULL) OR
       (recorded_client_id IS NOT NULL AND recorded_client_account_key IS NOT NULL
        AND length(recorded_client_account_key)>0
        AND recorded_client_account_key=lower(trim(recorded_client_account_key))));

-- Capture only on a genuine new INSERT; old archive restorations and frozen
-- historical evidence must not acquire fabricated recorded identities.
CREATE TRIGGER trg_qbo_record_client_id_on_insert
AFTER INSERT ON qbo_records
WHEN NEW.recorded_client_id IS NULL AND NEW.recorded_client_account_key IS NULL
 AND NOT EXISTS (SELECT 1 FROM qbo_admin_archives a WHERE a.record_id=NEW.id)
 AND NOT EXISTS (SELECT 1 FROM qbo_legacy_identity_evidence_v1 e WHERE e.response_id=NEW.id)
BEGIN
 UPDATE qbo_records SET
   recorded_client_id=(SELECT e.client_id FROM v_identity_account_key_evidence e
      JOIN client_registry c ON c.client_id=e.client_id AND c.operational_active=1
      WHERE e.normalized_key=lower(trim(qbo_records.account))),
   recorded_client_account_key=lower(trim(account))
 WHERE id=NEW.id AND recorded_client_id IS NULL
   AND EXISTS(SELECT 1 FROM v_identity_account_key_evidence e
      JOIN client_registry c ON c.client_id=e.client_id AND c.operational_active=1
      WHERE e.normalized_key=lower(trim(qbo_records.account)));
END;

-- Parallel read model only. Frozen historical evidence retains priority.
-- Explicit source-account corrections fall back to the existing canonical
-- resolver and are flagged as drift rather than rewriting the recorded ID.
CREATE VIEW v_canonical_qbo_evidence_client_id_shadow AS
WITH source AS (
 SELECT b.*,q.recorded_client_id,q.recorded_client_account_key,
        lower(trim(coalesce(q.account,''))) current_key,
        CASE WHEN EXISTS(SELECT 1 FROM qbo_legacy_identity_evidence_v1 l WHERE l.response_id=q.id)
             THEN 1 ELSE 0 END frozen,
        CASE WHEN c.client_id IS NOT NULL THEN 1 ELSE 0 END registered
 FROM v_canonical_qbo_evidence b
 JOIN qbo_records q ON q.id=b.response_id
 LEFT JOIN client_registry c ON c.client_id=q.recorded_client_id
), resolved AS (
 SELECT *,CASE WHEN frozen=0 AND registered=1
      AND recorded_client_account_key=current_key AND recorded_client_id IS NOT NULL
      THEN 1 ELSE 0 END use_recorded
 FROM source
)
SELECT response_id,record_type,source_account,source_email,
       CASE WHEN use_recorded=1 THEN recorded_client_id ELSE client_id END client_id,
       historically_recorded_sdr_user_id,current_email_candidate_user_id,
       CASE WHEN use_recorded=1 THEN 'RECORDED_CLIENT_ID' ELSE client_evidence END client_evidence,
       sdr_evidence,recorded_client_id,recorded_client_account_key,
       CASE WHEN recorded_client_id IS NOT NULL AND
          (registered=0 OR current_key IS NOT recorded_client_account_key OR
           (client_id IS NOT NULL AND client_id<>recorded_client_id))
          THEN 1 ELSE 0 END identity_drift
 FROM resolved;
