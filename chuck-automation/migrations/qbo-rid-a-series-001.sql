-- QBO intake A-series Response IDs. One new ID per saved QBO (Meeting/NDA/RFQ).
-- Additive: retains existing CHQ-* intake identities, histories, and all QFR data.
-- Execute through the protected owner-only temporary D1 Worker before deploying
-- the new intake code. No qbo_records UPDATE/INSERT/DELETE is permitted.
CREATE TABLE IF NOT EXISTS qbo_rid_sequence (
  series TEXT PRIMARY KEY CHECK (series='A'),
  next_number INTEGER NOT NULL CHECK (next_number >= 1 AND next_number < 9007199254740991),
  updated_at TEXT NOT NULL
);

-- Respect any A-series references already present in either source table.
-- Never silently reuse an A-number that another approved process allocated.
INSERT OR IGNORE INTO qbo_rid_sequence (series,next_number,updated_at)
SELECT 'A',MAX(number)+1,strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM (
  SELECT 0 AS number
  UNION ALL
  SELECT CAST(SUBSTR(response_id,2) AS INTEGER)
    FROM qbo_intake_submissions
    WHERE SUBSTR(response_id,1,1)='A' AND LENGTH(response_id) BETWEEN 2 AND 16
      AND SUBSTR(response_id,2) NOT GLOB '*[^0-9]*'
  UNION ALL
  SELECT CAST(SUBSTR(id,2) AS INTEGER)
    FROM qbo_records
    WHERE SUBSTR(id,1,1)='A' AND LENGTH(id) BETWEEN 2 AND 16
      AND SUBSTR(id,2) NOT GLOB '*[^0-9]*'
);

-- This migration can be safely retried. Never reset an already-advanced counter.
UPDATE qbo_rid_sequence SET
  next_number = MAX(next_number,
    (SELECT MAX(number)+1 FROM (
      SELECT 0 AS number
      UNION ALL
      SELECT CAST(SUBSTR(response_id,2) AS INTEGER) FROM qbo_intake_submissions
        WHERE SUBSTR(response_id,1,1)='A' AND LENGTH(response_id) BETWEEN 2 AND 16
          AND SUBSTR(response_id,2) NOT GLOB '*[^0-9]*'
      UNION ALL
      SELECT CAST(SUBSTR(id,2) AS INTEGER) FROM qbo_records
        WHERE SUBSTR(id,1,1)='A' AND LENGTH(id) BETWEEN 2 AND 16
          AND SUBSTR(id,2) NOT GLOB '*[^0-9]*'
    ))
  ),
  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE series='A';
