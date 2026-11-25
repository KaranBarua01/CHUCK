-- Management production fact layer. Read-only; no QBO records are changed.
-- CT booked_date is the production date, not submission, appointment or achievement date.
-- Exclude exact known test labels and direct intake test channel (same prototype policy).
CREATE VIEW IF NOT EXISTS v_qbo_eligible_production AS
SELECT q.id, q.booked_date, q.qbo, q.approved, q.account, q.company_name,
       CASE lower(trim(coalesce(q.source,'')))
         WHEN 'call' THEN 'Call' WHEN 'email' THEN 'Email' ELSE 'Other' END AS source,
       q.refresh_run_id, q.atl,
       COALESCE(d.recorded_sdr_user_id,d.current_email_candidate_user_id) AS sdr_user_id,
       su.display_name AS sdr_name, d.current_coe_user_id AS coe_user_id,
       cu.display_name AS coe_name, d.sdr_evidence, d.client_evidence
FROM qbo_records q
LEFT JOIN v_canonical_daily_qbo_current d ON d.response_id=q.id
LEFT JOIN user_registry su ON su.user_id=COALESCE(d.recorded_sdr_user_id,d.current_email_candidate_user_id)
LEFT JOIN user_registry cu ON cu.user_id=d.current_coe_user_id
WHERE q.qbo IN ('Meeting','NDA','RFQ')
  AND (q.qbo IN ('NDA','RFQ') OR lower(trim(coalesce(q.approved,'')))='yes')
  AND lower(trim(coalesce(q.account,'')))<>'test manufacturing'
  AND lower(trim(coalesce(q.company_name,'')))<>'test'
  AND NOT (coalesce(q.refresh_run_id,'')='CHUCK_SLACK'
           AND coalesce(q.workflow_source_channel_id,'')='C0CGFMA9E4E');
