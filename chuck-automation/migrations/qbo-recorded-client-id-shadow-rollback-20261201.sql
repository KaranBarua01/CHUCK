-- Disable capture/read shadow; retain nullable fields and recorded evidence.
DROP TRIGGER IF EXISTS trg_qbo_record_client_id_on_insert;
DROP VIEW IF EXISTS v_canonical_qbo_evidence_client_id_shadow;
