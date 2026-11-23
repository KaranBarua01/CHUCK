-- One-time, idempotent MANUAL preplan of future eligible reminder slots.
-- Date scope: CT meeting day >= 2026-11-23; D1/D2 reminders are at 20:00 IST.
-- H2/H1 are meeting time minus 2h/1h. These are NOT completed follow-ups.
-- NONE is deliberately dormant: running code must revalidate then arm QUEUED.
-- Existing 29 SENT tasks and historical completion records remain unchanged.
INSERT OR IGNORE INTO chuck_meeting_ops_followups
 (task_id,meeting_id,contact_target,contact_method,assigned_member_id,
  due_at_utc,task_status,notes,created_at_utc,updated_at_utc,
  followup_stage,schedule_key,reminder_status,team_message_status)
WITH eligible AS (
 SELECT q.id,q.actual_date,q.booked_date,q.meeting_datetime_ist,
  CASE WHEN q.refresh_run_id='CHUCK_SLACK'
       THEN i.sdr_member_id ELSE p.member_id END AS sdr_member_id,
  strftime('%Y-%m-%dT%H:%M:%fZ',q.meeting_datetime_ist,'-330 minutes') AS meeting_utc,
  strftime('%Y%m%d%H%M%S',q.meeting_datetime_ist,'-330 minutes')||'000' AS meeting_utc_digits
 FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id
 LEFT JOIN qbo_intake_submissions i ON i.response_id=q.id
  AND q.refresh_run_id='CHUCK_SLACK'
 LEFT JOIN v_canonical_org_people_current p
  ON COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK'
  AND LOWER(TRIM(q.email))=LOWER(TRIM(p.email))
  AND p.active=1 AND p.team='SDR' AND p.role='SDR'
 LEFT JOIN chuck_meeting_ops_stage st ON st.meeting_id=q.id
 WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED'
  AND q.record_type='Meeting' AND q.qbo='Meeting' AND q.is_approved=1
  AND q.actual_date>='2026-11-23'
  AND COALESCE(q.is_cancelled,0)=0
  AND LOWER(TRIM(COALESCE(q.verdict,''))) NOT IN ('show','no show','cancelled','canceled')
  AND COALESCE(st.confirmation_status,'UNKNOWN') NOT IN ('CONFIRMED','DECLINED')
  AND (q.refresh_run_id<>'CHUCK_SLACK'
       OR (i.approval_status='APPROVED' AND i.qbo_type='Meeting'))
),
slots AS (
 SELECT e.*,'D2' AS followup_stage,
  date(e.actual_date,'-2 day')||'T14:30:00.000Z' AS due_at_utc FROM eligible e
 WHERE julianday(e.actual_date)-julianday(e.booked_date)>=4
 UNION ALL
 SELECT e.*,'D1',date(e.actual_date,'-1 day')||'T14:30:00.000Z' FROM eligible e
 WHERE julianday(e.actual_date)-julianday(e.booked_date)>=0
 UNION ALL
 SELECT e.*,'H2',
  strftime('%Y-%m-%dT%H:%M:%fZ',e.meeting_datetime_ist,'-450 minutes') FROM eligible e
 UNION ALL
 SELECT e.*,'H1',
  strftime('%Y-%m-%dT%H:%M:%fZ',e.meeting_datetime_ist,'-390 minutes') FROM eligible e
)
SELECT
 'sdr-sop:'||s.id||':'||s.meeting_utc_digits||':'||s.followup_stage,
 s.id,'PROSPECT','CALL',s.sdr_member_id,s.due_at_utc,'PLANNED',
 'Manual preplan 2026-11-23: pending send-time eligibility; not a completed call',
 strftime('%Y-%m-%dT%H:%M:%fZ','now'),
 strftime('%Y-%m-%dT%H:%M:%fZ','now'),
 s.followup_stage,s.meeting_utc,'NONE','NONE'
FROM slots s
WHERE s.sdr_member_id IS NOT NULL
 AND s.meeting_utc IS NOT NULL AND s.meeting_utc_digits IS NOT NULL
 AND s.due_at_utc>strftime('%Y-%m-%dT%H:%M:%fZ','now')
 AND s.due_at_utc<s.meeting_utc;

-- Complete the immutable audit trail for manually preplanned reminders.
-- Triggered delivery/attempt history remains separate from scheduling.
INSERT OR IGNORE INTO chuck_meeting_ops_events
 (event_id,meeting_id,source_system,event_type,event_status,actor_member_id,
  source_name,source_event_id,related_task_id,old_value_json,new_value_json,
  happened_at_utc,idempotency_key,notes)
SELECT 'ops:'||f.task_id,f.meeting_id,
 CASE WHEN q.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK' ELSE 'QFR' END,
 'FOLLOWUP_PLANNED','OBSERVED','CHUCK','SDR_SOP',f.task_id,f.task_id,'{}',
 json_object('stage',f.followup_stage,'dueAt',f.due_at_utc,
  'assigned',f.assigned_member_id,'scheduleKey',f.schedule_key,
  'manual_seed',1,'reminder_status',f.reminder_status),
 f.created_at_utc,f.task_id,'Scheduled by manual approved-Meeting batch'
FROM chuck_meeting_ops_followups f JOIN qbo_records q ON q.id=f.meeting_id
JOIN qbo_activity a ON a.response_id=f.meeting_id
WHERE f.notes='Manual preplan 2026-11-23: pending send-time eligibility; not a completed call'
 AND f.followup_stage IN ('D2','D1','H2','H1')
 AND a.qbo_type='Meeting' AND a.approval_status='APPROVED';
