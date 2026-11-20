-- QBO ADMIN SOURCE GUARD — D1-SAFE REPLACEMENT (2026-11-20).
-- Full additive migration usable with fresh database or to replace old oversized triggers.
-- The old v001 migration builds monolithic 48-field triggers exceeding Cloudflare
-- D1 SQLite expression tree limit (100). Real isolated D1 rejects ordinary edits.
-- This version splits 48 mutable fields into six disjoint groups of eight each.
-- All 12 compact AFTER INSERT/UPDATE triggers are mismatch-conditional: no changes
-- occur when an existing reviewed override already matches incoming source values.
-- Preserve 51-column snapshots, override JSON, immutable audits, archived-source
-- reimport suppression. Do NOT enable QBO writes before 12-trigger readiness,
-- explicit owner-only grant, per-action permission and end-to-end preview test.
-- Archive restore rehydrates all fields without altering original Response ID.

-- QBO administrator data-source guard, VERSION 1; schema-only, no live edits.
-- Exact 48 mutable columns match LYNX's reviewed 51-column QBO field registry.
-- Read-only existing dashboards continue to use qbo_records itself.
CREATE TABLE IF NOT EXISTS qbo_admin_field_overrides (
 record_id TEXT NOT NULL,
 field_name TEXT NOT NULL CHECK(field_name IN ('record_type','email','booked_date','account','prospect_name','prospect_email','job_title','phone_number','company_name','os_update','source','qbo','actual_date','meeting_time','time_zone','material','volume','commodity_offered','specific_part','urgency','call_summary','call_recording','sdr_rating','atl','team_lead','tl_rating','approved','client_invited','invite_accepted','verdict','event','qt_msop','slack_update','meeting_datetime_ist','meeting_datetime_ct','canonical_status','achievement_date','month_key','week_start','slot_ct','is_approved','is_show','is_no_show','is_cancelled','is_rescheduled','is_confirmed','lead_days','rating_gap')),
 value_json TEXT NOT NULL CHECK(json_valid(value_json)=1),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 actor_member_id TEXT NOT NULL,
 reason TEXT NOT NULL,
 modified_at TEXT NOT NULL,
 PRIMARY KEY(record_id,field_name)
);
CREATE TABLE IF NOT EXISTS qbo_admin_archives (
 record_id TEXT PRIMARY KEY,
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)=1),
 archived_at TEXT NOT NULL,
 archived_by TEXT NOT NULL,
 reason TEXT NOT NULL,
 restored_at TEXT,
 restored_by TEXT
);
CREATE TABLE IF NOT EXISTS qbo_admin_action_audit (
 event_id TEXT PRIMARY KEY,
 request_id TEXT NOT NULL UNIQUE,
 record_id TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('edit','archive','restore')),
 actor_member_id TEXT NOT NULL,
 reason TEXT NOT NULL,
 before_json TEXT,
 after_json TEXT,
 recorded_at TEXT NOT NULL,
 -- A write is valid only when the immediately preceding canonical DML
 -- changed exactly one row. A CHECK failure aborts the whole D1 batch.
 guard INTEGER NOT NULL CHECK(guard=1)
);
CREATE INDEX IF NOT EXISTS idx_qbo_admin_audit_record
 ON qbo_admin_action_audit(record_id,recorded_at);
CREATE INDEX IF NOT EXISTS idx_qbo_admin_archives_active
 ON qbo_admin_archives(restored_at);
CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_prevent_archived_reimport
BEFORE INSERT ON qbo_records
WHEN EXISTS (
 SELECT 1 FROM qbo_admin_archives a
 WHERE a.record_id=NEW.id AND a.restored_at IS NULL
)
BEGIN
 SELECT RAISE(IGNORE);
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_insert_grp_01
AFTER INSERT ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='record_type' AND NEW.record_type IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='email' AND NEW.email IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='booked_date' AND NEW.booked_date IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='account' AND NEW.account IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='prospect_name' AND NEW.prospect_name IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='prospect_email' AND NEW.prospect_email IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='job_title' AND NEW.job_title IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='phone_number' AND NEW.phone_number IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 record_type=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='record_type' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='record_type' AND o.active=1)
  ELSE record_type END,
 email=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='email' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='email' AND o.active=1)
  ELSE email END,
 booked_date=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='booked_date' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='booked_date' AND o.active=1)
  ELSE booked_date END,
 account=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='account' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='account' AND o.active=1)
  ELSE account END,
 prospect_name=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='prospect_name' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='prospect_name' AND o.active=1)
  ELSE prospect_name END,
 prospect_email=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='prospect_email' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='prospect_email' AND o.active=1)
  ELSE prospect_email END,
 job_title=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='job_title' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='job_title' AND o.active=1)
  ELSE job_title END,
 phone_number=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='phone_number' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='phone_number' AND o.active=1)
  ELSE phone_number END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_update_grp_01
AFTER UPDATE ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='record_type' AND NEW.record_type IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='email' AND NEW.email IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='booked_date' AND NEW.booked_date IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='account' AND NEW.account IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='prospect_name' AND NEW.prospect_name IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='prospect_email' AND NEW.prospect_email IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='job_title' AND NEW.job_title IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='phone_number' AND NEW.phone_number IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 record_type=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='record_type' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='record_type' AND o.active=1)
  ELSE record_type END,
 email=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='email' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='email' AND o.active=1)
  ELSE email END,
 booked_date=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='booked_date' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='booked_date' AND o.active=1)
  ELSE booked_date END,
 account=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='account' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='account' AND o.active=1)
  ELSE account END,
 prospect_name=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='prospect_name' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='prospect_name' AND o.active=1)
  ELSE prospect_name END,
 prospect_email=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='prospect_email' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='prospect_email' AND o.active=1)
  ELSE prospect_email END,
 job_title=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='job_title' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='job_title' AND o.active=1)
  ELSE job_title END,
 phone_number=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='phone_number' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='phone_number' AND o.active=1)
  ELSE phone_number END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_insert_grp_02
AFTER INSERT ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='company_name' AND NEW.company_name IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='os_update' AND NEW.os_update IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='source' AND NEW.source IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='qbo' AND NEW.qbo IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='actual_date' AND NEW.actual_date IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='meeting_time' AND NEW.meeting_time IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='time_zone' AND NEW.time_zone IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='material' AND NEW.material IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 company_name=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='company_name' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='company_name' AND o.active=1)
  ELSE company_name END,
 os_update=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='os_update' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='os_update' AND o.active=1)
  ELSE os_update END,
 source=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='source' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='source' AND o.active=1)
  ELSE source END,
 qbo=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='qbo' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='qbo' AND o.active=1)
  ELSE qbo END,
 actual_date=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='actual_date' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='actual_date' AND o.active=1)
  ELSE actual_date END,
 meeting_time=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_time' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_time' AND o.active=1)
  ELSE meeting_time END,
 time_zone=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='time_zone' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='time_zone' AND o.active=1)
  ELSE time_zone END,
 material=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='material' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='material' AND o.active=1)
  ELSE material END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_update_grp_02
AFTER UPDATE ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='company_name' AND NEW.company_name IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='os_update' AND NEW.os_update IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='source' AND NEW.source IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='qbo' AND NEW.qbo IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='actual_date' AND NEW.actual_date IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='meeting_time' AND NEW.meeting_time IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='time_zone' AND NEW.time_zone IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='material' AND NEW.material IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 company_name=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='company_name' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='company_name' AND o.active=1)
  ELSE company_name END,
 os_update=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='os_update' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='os_update' AND o.active=1)
  ELSE os_update END,
 source=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='source' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='source' AND o.active=1)
  ELSE source END,
 qbo=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='qbo' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='qbo' AND o.active=1)
  ELSE qbo END,
 actual_date=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='actual_date' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='actual_date' AND o.active=1)
  ELSE actual_date END,
 meeting_time=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_time' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_time' AND o.active=1)
  ELSE meeting_time END,
 time_zone=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='time_zone' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='time_zone' AND o.active=1)
  ELSE time_zone END,
 material=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='material' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='material' AND o.active=1)
  ELSE material END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_insert_grp_03
AFTER INSERT ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='volume' AND NEW.volume IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='commodity_offered' AND NEW.commodity_offered IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='specific_part' AND NEW.specific_part IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='urgency' AND NEW.urgency IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='call_summary' AND NEW.call_summary IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='call_recording' AND NEW.call_recording IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='sdr_rating' AND NEW.sdr_rating IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='atl' AND NEW.atl IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 volume=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='volume' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='volume' AND o.active=1)
  ELSE volume END,
 commodity_offered=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='commodity_offered' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='commodity_offered' AND o.active=1)
  ELSE commodity_offered END,
 specific_part=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='specific_part' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='specific_part' AND o.active=1)
  ELSE specific_part END,
 urgency=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='urgency' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='urgency' AND o.active=1)
  ELSE urgency END,
 call_summary=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='call_summary' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='call_summary' AND o.active=1)
  ELSE call_summary END,
 call_recording=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='call_recording' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='call_recording' AND o.active=1)
  ELSE call_recording END,
 sdr_rating=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='sdr_rating' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='sdr_rating' AND o.active=1)
  ELSE sdr_rating END,
 atl=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='atl' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='atl' AND o.active=1)
  ELSE atl END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_update_grp_03
AFTER UPDATE ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='volume' AND NEW.volume IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='commodity_offered' AND NEW.commodity_offered IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='specific_part' AND NEW.specific_part IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='urgency' AND NEW.urgency IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='call_summary' AND NEW.call_summary IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='call_recording' AND NEW.call_recording IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='sdr_rating' AND NEW.sdr_rating IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='atl' AND NEW.atl IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 volume=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='volume' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='volume' AND o.active=1)
  ELSE volume END,
 commodity_offered=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='commodity_offered' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='commodity_offered' AND o.active=1)
  ELSE commodity_offered END,
 specific_part=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='specific_part' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='specific_part' AND o.active=1)
  ELSE specific_part END,
 urgency=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='urgency' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='urgency' AND o.active=1)
  ELSE urgency END,
 call_summary=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='call_summary' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='call_summary' AND o.active=1)
  ELSE call_summary END,
 call_recording=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='call_recording' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='call_recording' AND o.active=1)
  ELSE call_recording END,
 sdr_rating=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='sdr_rating' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='sdr_rating' AND o.active=1)
  ELSE sdr_rating END,
 atl=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='atl' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='atl' AND o.active=1)
  ELSE atl END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_insert_grp_04
AFTER INSERT ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='team_lead' AND NEW.team_lead IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='tl_rating' AND NEW.tl_rating IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='approved' AND NEW.approved IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='client_invited' AND NEW.client_invited IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='invite_accepted' AND NEW.invite_accepted IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='verdict' AND NEW.verdict IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='event' AND NEW.event IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='qt_msop' AND NEW.qt_msop IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 team_lead=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='team_lead' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='team_lead' AND o.active=1)
  ELSE team_lead END,
 tl_rating=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='tl_rating' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='tl_rating' AND o.active=1)
  ELSE tl_rating END,
 approved=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='approved' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='approved' AND o.active=1)
  ELSE approved END,
 client_invited=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='client_invited' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='client_invited' AND o.active=1)
  ELSE client_invited END,
 invite_accepted=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='invite_accepted' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='invite_accepted' AND o.active=1)
  ELSE invite_accepted END,
 verdict=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='verdict' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='verdict' AND o.active=1)
  ELSE verdict END,
 event=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='event' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='event' AND o.active=1)
  ELSE event END,
 qt_msop=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='qt_msop' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='qt_msop' AND o.active=1)
  ELSE qt_msop END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_update_grp_04
AFTER UPDATE ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='team_lead' AND NEW.team_lead IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='tl_rating' AND NEW.tl_rating IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='approved' AND NEW.approved IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='client_invited' AND NEW.client_invited IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='invite_accepted' AND NEW.invite_accepted IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='verdict' AND NEW.verdict IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='event' AND NEW.event IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='qt_msop' AND NEW.qt_msop IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 team_lead=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='team_lead' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='team_lead' AND o.active=1)
  ELSE team_lead END,
 tl_rating=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='tl_rating' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='tl_rating' AND o.active=1)
  ELSE tl_rating END,
 approved=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='approved' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='approved' AND o.active=1)
  ELSE approved END,
 client_invited=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='client_invited' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='client_invited' AND o.active=1)
  ELSE client_invited END,
 invite_accepted=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='invite_accepted' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='invite_accepted' AND o.active=1)
  ELSE invite_accepted END,
 verdict=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='verdict' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='verdict' AND o.active=1)
  ELSE verdict END,
 event=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='event' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='event' AND o.active=1)
  ELSE event END,
 qt_msop=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='qt_msop' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='qt_msop' AND o.active=1)
  ELSE qt_msop END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_insert_grp_05
AFTER INSERT ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='slack_update' AND NEW.slack_update IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='meeting_datetime_ist' AND NEW.meeting_datetime_ist IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='meeting_datetime_ct' AND NEW.meeting_datetime_ct IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='canonical_status' AND NEW.canonical_status IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='achievement_date' AND NEW.achievement_date IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='month_key' AND NEW.month_key IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='week_start' AND NEW.week_start IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='slot_ct' AND NEW.slot_ct IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 slack_update=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='slack_update' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='slack_update' AND o.active=1)
  ELSE slack_update END,
 meeting_datetime_ist=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_datetime_ist' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_datetime_ist' AND o.active=1)
  ELSE meeting_datetime_ist END,
 meeting_datetime_ct=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_datetime_ct' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_datetime_ct' AND o.active=1)
  ELSE meeting_datetime_ct END,
 canonical_status=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='canonical_status' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='canonical_status' AND o.active=1)
  ELSE canonical_status END,
 achievement_date=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='achievement_date' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='achievement_date' AND o.active=1)
  ELSE achievement_date END,
 month_key=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='month_key' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='month_key' AND o.active=1)
  ELSE month_key END,
 week_start=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='week_start' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='week_start' AND o.active=1)
  ELSE week_start END,
 slot_ct=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='slot_ct' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='slot_ct' AND o.active=1)
  ELSE slot_ct END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_update_grp_05
AFTER UPDATE ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='slack_update' AND NEW.slack_update IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='meeting_datetime_ist' AND NEW.meeting_datetime_ist IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='meeting_datetime_ct' AND NEW.meeting_datetime_ct IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='canonical_status' AND NEW.canonical_status IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='achievement_date' AND NEW.achievement_date IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='month_key' AND NEW.month_key IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='week_start' AND NEW.week_start IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='slot_ct' AND NEW.slot_ct IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 slack_update=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='slack_update' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='slack_update' AND o.active=1)
  ELSE slack_update END,
 meeting_datetime_ist=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_datetime_ist' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_datetime_ist' AND o.active=1)
  ELSE meeting_datetime_ist END,
 meeting_datetime_ct=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_datetime_ct' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='meeting_datetime_ct' AND o.active=1)
  ELSE meeting_datetime_ct END,
 canonical_status=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='canonical_status' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='canonical_status' AND o.active=1)
  ELSE canonical_status END,
 achievement_date=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='achievement_date' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='achievement_date' AND o.active=1)
  ELSE achievement_date END,
 month_key=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='month_key' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='month_key' AND o.active=1)
  ELSE month_key END,
 week_start=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='week_start' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='week_start' AND o.active=1)
  ELSE week_start END,
 slot_ct=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='slot_ct' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='slot_ct' AND o.active=1)
  ELSE slot_ct END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_insert_grp_06
AFTER INSERT ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='is_approved' AND NEW.is_approved IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_show' AND NEW.is_show IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_no_show' AND NEW.is_no_show IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_cancelled' AND NEW.is_cancelled IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_rescheduled' AND NEW.is_rescheduled IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_confirmed' AND NEW.is_confirmed IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='lead_days' AND NEW.lead_days IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='rating_gap' AND NEW.rating_gap IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 is_approved=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_approved' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_approved' AND o.active=1)
  ELSE is_approved END,
 is_show=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_show' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_show' AND o.active=1)
  ELSE is_show END,
 is_no_show=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_no_show' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_no_show' AND o.active=1)
  ELSE is_no_show END,
 is_cancelled=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_cancelled' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_cancelled' AND o.active=1)
  ELSE is_cancelled END,
 is_rescheduled=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_rescheduled' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_rescheduled' AND o.active=1)
  ELSE is_rescheduled END,
 is_confirmed=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_confirmed' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_confirmed' AND o.active=1)
  ELSE is_confirmed END,
 lead_days=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='lead_days' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='lead_days' AND o.active=1)
  ELSE lead_days END,
 rating_gap=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='rating_gap' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='rating_gap' AND o.active=1)
  ELSE rating_gap END
 WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_admin_override_update_grp_06
AFTER UPDATE ON qbo_records
WHEN EXISTS (SELECT 1 FROM qbo_admin_field_overrides o
 WHERE o.record_id=NEW.id AND o.active=1 AND (
  (o.field_name='is_approved' AND NEW.is_approved IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_show' AND NEW.is_show IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_no_show' AND NEW.is_no_show IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_cancelled' AND NEW.is_cancelled IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_rescheduled' AND NEW.is_rescheduled IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='is_confirmed' AND NEW.is_confirmed IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='lead_days' AND NEW.lead_days IS NOT json_extract(o.value_json,'$')) OR
  (o.field_name='rating_gap' AND NEW.rating_gap IS NOT json_extract(o.value_json,'$'))
 ))
BEGIN
 UPDATE qbo_records SET
 is_approved=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_approved' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_approved' AND o.active=1)
  ELSE is_approved END,
 is_show=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_show' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_show' AND o.active=1)
  ELSE is_show END,
 is_no_show=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_no_show' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_no_show' AND o.active=1)
  ELSE is_no_show END,
 is_cancelled=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_cancelled' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_cancelled' AND o.active=1)
  ELSE is_cancelled END,
 is_rescheduled=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_rescheduled' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_rescheduled' AND o.active=1)
  ELSE is_rescheduled END,
 is_confirmed=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_confirmed' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='is_confirmed' AND o.active=1)
  ELSE is_confirmed END,
 lead_days=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='lead_days' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='lead_days' AND o.active=1)
  ELSE lead_days END,
 rating_gap=CASE WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='rating_gap' AND o.active=1)
  THEN (SELECT json_extract(o.value_json,'$') FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.field_name='rating_gap' AND o.active=1)
  ELSE rating_gap END
 WHERE id=NEW.id;
END;

-- Retire the obsolete, oversize expressions only AFTER replacement triggers exist.
DROP TRIGGER IF EXISTS trg_qbo_admin_override_on_insert;
DROP TRIGGER IF EXISTS trg_qbo_admin_override_on_update;
