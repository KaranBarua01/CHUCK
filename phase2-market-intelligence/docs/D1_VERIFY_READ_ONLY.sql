-- READ-ONLY, designed for the chph2-mi-db D1 Studio.
-- This checks names and emptiness. It does not prove every constraint.
SELECT name FROM sqlite_master
 WHERE type = 'table' AND name LIKE 'chmi_%'
 ORDER BY name;

-- Run separately if the Studio only accepts one SELECT at a time:
SELECT 'chmi_sources' AS entity, COUNT(*) AS records FROM chmi_sources
UNION ALL SELECT 'chmi_jobs', COUNT(*) FROM chmi_jobs
UNION ALL SELECT 'chmi_documents', COUNT(*) FROM chmi_documents
UNION ALL SELECT 'chmi_evidence', COUNT(*) FROM chmi_evidence
UNION ALL SELECT 'chmi_observations', COUNT(*) FROM chmi_observations
UNION ALL SELECT 'chmi_observation_evidence', COUNT(*) FROM chmi_observation_evidence
UNION ALL SELECT 'chmi_audit', COUNT(*) FROM chmi_audit
UNION ALL SELECT 'chmi_budget_daily', COUNT(*) FROM chmi_budget_daily;
