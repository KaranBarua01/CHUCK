-- One row per canonical client, with five prior assignments per responsibility.
-- Read-only management projection. Existing audited writers and their history
-- remain authoritative until a separately verified storage cutover.
-- Do not infer missing effective dates, resolve unverified owners or prune data.
CREATE VIEW IF NOT EXISTS v_client_current_team AS
WITH ranked AS (
  SELECT a.*,
    CASE WHEN effective_to_utc IS NULL THEN 0
      ELSE ROW_NUMBER() OVER (
        PARTITION BY client_id,responsibility,(effective_to_utc IS NULL)
        ORDER BY effective_to_utc DESC,client_assignment_id DESC
      )
    END AS slot
  FROM client_team_assignments a
), packed AS (
  SELECT client_id,slot,
    MAX(CASE WHEN responsibility='SDR' THEN user_id END) AS sdr_id,
    MAX(CASE WHEN responsibility='ATL' THEN user_id END) AS atl_id,
    MAX(CASE WHEN responsibility='APM' THEN user_id END) AS apm_id,
    MAX(CASE WHEN responsibility='PM' THEN user_id END) AS pm_id,
    MAX(CASE WHEN responsibility='COE' THEN user_id END) AS coe_id,
    json_group_object(responsibility,json_object(
      'user_id',user_id,
      'effective_from_utc',effective_from_utc,
      'effective_to_utc',effective_to_utc,
      'observed_at_utc',observed_at_utc,
      'evidence_status',evidence_status
    )) AS assignment
  FROM ranked
  WHERE slot BETWEEN 0 AND 5
  GROUP BY client_id,slot
)
SELECT c.client_id,
  p.sdr_id,p.atl_id,p.apm_id,p.pm_id,p.coe_id,
  p.assignment AS current_assignment,
  h1.assignment AS previous_assignment_1,
  h2.assignment AS previous_assignment_2,
  h3.assignment AS previous_assignment_3,
  h4.assignment AS previous_assignment_4,
  h5.assignment AS previous_assignment_5
FROM client_registry c
LEFT JOIN packed p ON p.client_id=c.client_id AND p.slot=0
LEFT JOIN packed h1 ON h1.client_id=c.client_id AND h1.slot=1
LEFT JOIN packed h2 ON h2.client_id=c.client_id AND h2.slot=2
LEFT JOIN packed h3 ON h3.client_id=c.client_id AND h3.slot=3
LEFT JOIN packed h4 ON h4.client_id=c.client_id AND h4.slot=4
LEFT JOIN packed h5 ON h5.client_id=c.client_id AND h5.slot=5;
