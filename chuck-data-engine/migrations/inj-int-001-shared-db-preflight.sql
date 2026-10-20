-- INJ-INT-001 READ-ONLY PREFLIGHT for the owner-approved shared chuck-intel-db.
-- Inspect results before running inj-int-001-circleback-intelligence.sql.
-- Expected from the supplied screenshot: company_commodity_dictionary exists,
-- and none of the intel_* tables or idx_intel_* indexes exist yet.
-- If any intel_* object already exists, STOP until its schema/ownership is checked.
SELECT type, name, tbl_name
FROM sqlite_master
WHERE name = 'company_commodity_dictionary'
   OR name GLOB 'intel_*'
   OR name GLOB 'idx_intel_*'
ORDER BY type, name;
