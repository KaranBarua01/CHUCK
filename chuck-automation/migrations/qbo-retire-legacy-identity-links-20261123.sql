-- Final identity link retirement after verified canonical view cutover.
-- PRECONDITIONS:
-- 1. Private R2 table+schema snapshots verified byte-for-byte.
-- 2. qbo_legacy_identity_evidence_v1 contains all 20 former historical rows,
--    with exact two-way EXCEPT parity and immutable update/delete guards.
-- 3. Five canonical identity views are deployed, four exact parity and the
--    current-intake projection intentionally scoped to 10 official Slack QBOs.
-- 4. Every deployed Worker has 0 references to the two old identity tables.
-- 5. D1 foreign_key_check returns zero errors, and there are no downstream FKs.
-- Retain older QBO idempotency, original source timestamps, audit event history.
DROP TRIGGER IF EXISTS trg_qbo_intake_identity_on_insert;
DROP TRIGGER IF EXISTS trg_qbo_intake_identity_on_source_correction;
DROP TABLE IF EXISTS qbo_intake_identity_correction_audit;
DROP TABLE IF EXISTS qbo_intake_identity_links;
