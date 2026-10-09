-- Strictly read-only Phase 2 D1 acceptance check, 2026-10-09.
SELECT j.job_id, j.requester_id, j.state, j.cancel_requested,
  (SELECT COUNT(*) FROM chmi_jobs WHERE market='Synthetic Market Acceptance') AS synthetic_jobs,
  (SELECT COUNT(*) FROM chmi_jobs) AS all_jobs,
  (SELECT COUNT(*) FROM chmi_audit WHERE job_id=j.job_id) AS audit_events,
  (SELECT COUNT(*) FROM chmi_audit WHERE job_id=j.job_id AND action='job_planned') AS planning_audits,
  (SELECT COUNT(*) FROM chmi_audit WHERE job_id=j.job_id AND action='job_cancel_requested') AS cancellation_audits,
  (SELECT COUNT(*) FROM chmi_evidence WHERE job_id=j.job_id) AS job_evidence,
  (SELECT COUNT(*) FROM chmi_observations WHERE job_id=j.job_id) AS job_observations,
  (SELECT COUNT(*) FROM chmi_documents) AS all_documents,
  (SELECT COUNT(*) FROM chmi_evidence) AS all_evidence,
  (SELECT COUNT(*) FROM chmi_observations) AS all_observations,
  (SELECT COUNT(*) FROM chmi_sources WHERE enabled=1 AND review_status='approved') AS approved_sources,
  (SELECT allowed_count FROM chmi_budget_daily
   WHERE day_utc='2026-10-09' AND operation='new_jobs') AS daily_jobs_allowed
FROM chmi_jobs AS j
WHERE j.job_id='job_95c654b2-9729-4c6a-b042-af0adc27bfef';
