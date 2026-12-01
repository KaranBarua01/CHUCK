-- Additive reservation stage. No UPDATE to canonical QBOs or journeys.
-- Run only after the read-only preflight reports zero collisions and unsupported IDs.
-- Keep the populated table private. Do not enable the runtime cutover flag yet.
CREATE TABLE IF NOT EXISTS qbo_response_id_aliases (
 legacy_response_id TEXT PRIMARY KEY NOT NULL,
 response_id INTEGER NOT NULL UNIQUE CHECK(typeof(response_id)='integer' AND response_id BETWEEN 1 AND 9007199254740991),
 legacy_kind TEXT NOT NULL CHECK(legacy_kind IN ('O_SERIES','A_SERIES','CHUCK_DATED','NUMERIC_LEGACY'))
);
WITH source_ids AS (
 SELECT id AS old_id FROM qbo_records
 UNION SELECT record_id FROM qbo_admin_archives
), normalized AS (
 SELECT old_id, CASE
 WHEN lower(substr(old_id,1,1))='o' AND substr(old_id,2)<>'' AND substr(old_id,2) NOT GLOB '*[^0-9]*' AND CAST(substr(old_id,2) AS INTEGER) BETWEEN 1 AND 1287
 THEN CAST(replace(substr(date('2025-03-01',printf('+%d days',(CAST(substr(old_id,2) AS INTEGER)-1)/99)),3),'-','')||printf('%02d',1+(CAST(substr(old_id,2) AS INTEGER)-1)%99) AS INTEGER)
 WHEN upper(substr(old_id,1,1))='A' AND substr(old_id,2)<>'' AND substr(old_id,2) NOT GLOB '*[^0-9]*' AND CAST(substr(old_id,2) AS INTEGER) BETWEEN 1 AND 99
 THEN 25031400+CAST(substr(old_id,2) AS INTEGER)
 WHEN old_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]-*' AND substr(old_id,8)<>'' AND substr(old_id,8) NOT GLOB '*[^0-9]*' AND CAST(substr(old_id,8) AS INTEGER) BETWEEN 1 AND 999
 THEN CAST(substr(old_id,1,6)||printf('%03d',CAST(substr(old_id,8) AS INTEGER)) AS INTEGER)
 WHEN old_id<>'' AND old_id NOT GLOB '*[^0-9]*' AND CAST(old_id AS INTEGER) BETWEEN 1 AND 9007199254740991 THEN CAST(old_id AS INTEGER)
 ELSE NULL END AS new_id,
 CASE WHEN lower(substr(old_id,1,1))='o' THEN 'O_SERIES'
 WHEN upper(substr(old_id,1,1))='A' THEN 'A_SERIES'
 WHEN old_id GLOB '*-*' THEN 'CHUCK_DATED' ELSE 'NUMERIC_LEGACY' END AS kind
 FROM source_ids
)
INSERT INTO qbo_response_id_aliases(legacy_response_id,response_id,legacy_kind)
SELECT old_id,new_id,kind FROM normalized WHERE NOT EXISTS (
 SELECT 1 FROM qbo_response_id_aliases m
 WHERE m.legacy_response_id=normalized.old_id
 AND m.response_id=normalized.new_id AND m.legacy_kind=normalized.kind
);
-- If an old key exists with a different mapping or a new key collides, the INSERT fails.
-- Verify before any cutover:
SELECT legacy_kind,COUNT(*) AS n,COUNT(DISTINCT response_id) AS distinct_ids,
 SUM(typeof(response_id)='integer') AS integer_ids
FROM qbo_response_id_aliases GROUP BY legacy_kind;
