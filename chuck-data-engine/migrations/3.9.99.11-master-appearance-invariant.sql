-- COE_MASTER appearance + normalized-email uniqueness invariant.
-- One-time migration for databases that do not yet have these protections.
--
-- PRECONDITION:
--   SELECT COUNT(*) FROM (
--     SELECT LOWER(TRIM(email_id))
--     FROM COE_MASTER
--     WHERE email_id IS NOT NULL AND TRIM(email_id)<>''
--     GROUP BY LOWER(TRIM(email_id))
--     HAVING COUNT(*)>1
--   );
-- Must return 0 before creating the unique index.
--
-- Production injcoedb was repaired manually on 2026-10-04.
-- Do not re-run ALTER TABLE against a database where appearances already exists.

ALTER TABLE COE_MASTER ADD COLUMN appearances TEXT;

CREATE UNIQUE INDEX ux_coe_master_email_norm
ON COE_MASTER(LOWER(TRIM(email_id)))
WHERE email_id IS NOT NULL AND TRIM(email_id)<>'';
