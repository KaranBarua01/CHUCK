-- READ ONLY. Integer Response ID migration preflight; not a deployment migration.
-- The synthetic date is an identity namespace, never a business date.
-- O1..O1287 reserve 2025-03-01 through 2025-03-13, 99 per day.
-- Preserve the original suffix (including gaps); do not recycle missing IDs.
-- A1..A99 reserve 2025-03-14. Dated CHUCK IDs use three digit sequences.
-- All live and archived IDs must map uniquely. Original audit evidence is retained.
-- Rerun immediately before cutover. Never publish the actual manifest to GitHub.
WITH source_ids AS (
 SELECT id AS old_id FROM qbo_records
 UNION SELECT record_id FROM qbo_admin_archives
), normalized AS (
 SELECT old_id, CASE
 WHEN lower(substr(old_id,1,1))='o'
   AND substr(old_id,2)<>''
   AND substr(old_id,2) NOT GLOB '*[^0-9]*'
   AND CAST(substr(old_id,2) AS INTEGER) BETWEEN 1 AND 1287
 THEN CAST(replace(substr(date('2025-03-01',
        printf('+%d days',(CAST(substr(old_id,2) AS INTEGER)-1)/99)),3),'-','')
        ||printf('%02d',1+(CAST(substr(old_id,2) AS INTEGER)-1)%99) AS INTEGER)
 WHEN upper(substr(old_id,1,1))='A'
   AND substr(old_id,2)<>''
   AND substr(old_id,2) NOT GLOB '*[^0-9]*'
   AND CAST(substr(old_id,2) AS INTEGER) BETWEEN 1 AND 99
 THEN 25031400+CAST(substr(old_id,2) AS INTEGER)
 WHEN old_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]-*'
   AND substr(old_id,8)<>''
   AND substr(old_id,8) NOT GLOB '*[^0-9]*'
   AND CAST(substr(old_id,8) AS INTEGER) BETWEEN 1 AND 999
 THEN CAST(substr(old_id,1,6)||printf('%03d',CAST(substr(old_id,8) AS INTEGER)) AS INTEGER)
 WHEN old_id<>'' AND old_id NOT GLOB '*[^0-9]*'
   AND CAST(old_id AS INTEGER) BETWEEN 1 AND 9007199254740991
 THEN CAST(old_id AS INTEGER)
 ELSE NULL END AS new_id FROM source_ids
)
SELECT COUNT(*) AS ids,
 COUNT(new_id) AS mapped,
 COUNT(DISTINCT new_id) AS distinct_new,
 COUNT(*)-COUNT(new_id) AS unsupported,
 COUNT(new_id)-COUNT(DISTINCT new_id) AS collisions,
 MIN(CASE WHEN lower(substr(old_id,1,1))='o' THEN new_id END) AS first_o,
 MAX(CASE WHEN lower(substr(old_id,1,1))='o' THEN new_id END) AS last_o,
 (SELECT COUNT(*) FROM qbo_activity x WHERE NOT EXISTS
   (SELECT 1 FROM normalized m WHERE m.old_id=x.response_id)) AS unlinked_activity,
 (SELECT COUNT(*) FROM qbo_admin_action_audit x WHERE NOT EXISTS
   (SELECT 1 FROM normalized m WHERE m.old_id=x.record_id)) AS unlinked_audit,
 (SELECT COUNT(*) FROM qbo_admin_field_overrides x WHERE NOT EXISTS
   (SELECT 1 FROM normalized m WHERE m.old_id=x.record_id)) AS unlinked_overrides,
 (SELECT COUNT(*) FROM pm_assignment_dm_outbox x WHERE NOT EXISTS
   (SELECT 1 FROM normalized m WHERE m.old_id=x.response_id)) AS unlinked_outbox,
 (SELECT COUNT(*) FROM qbo_legacy_identity_evidence_v1 x WHERE NOT EXISTS
   (SELECT 1 FROM normalized m WHERE m.old_id=x.response_id)) AS evidence_only_references
FROM normalized;

-- Cutover gates (this script performs NONE of these writes):
-- 1. Freeze QBO writes, back up live DB, verify restore on isolated DB.
-- 2. Require all canonical IDs unique and mapped; verify date suffix validity,
--    reserved namespace and archived identity nonreuse; review evidence-only IDs.
-- 3. Inventory all triggers, views, indexes, JSON, callbacks, links and source-ID
--    classification. Do not classify migrated O-series as QFR simply because numeric.
-- 4. Stage compatibility across CHUCK automation/data engine and LYNX before DDL.
-- 5. Rehearse rebuild of INTEGER keys and references with record-level parity.
-- 6. Keep a private immutable old-to-new mapping for historical callback resolution
--    and rollback; display only canonical integer IDs in current UI and Slack.
-- 7. Validate restore/archive/approval/reschedule/PM assignment/recording and new
--    atomic daily ID allocation; compare counts and all original business dates.
-- 8. Promote coordinated versions only after the isolated rehearsal passes.
