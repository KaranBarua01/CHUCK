// The official 51-column qbo_records row is authoritative for existing
// approved CHUCK production meetings. Intake only supplies ownership and
// submission identity; append-only qbo_intake_events holds attempt history.
// Do not use the old qbo_tracker_test CTAS clone as a production read source.
import {qboCompanyRolloutEnabled,qboIsTestOrigin} from './commandAccess.js';

const text=value=>String(value??'').trim();
export const canonicalMeetingEnabled=(env,sourceChannel)=>Boolean(
  qboCompanyRolloutEnabled(env)&&
  String(env?.CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED||'').toLowerCase()==='true'&&
  text(sourceChannel)&&!qboIsTestOrigin(env,sourceChannel)&&
  text(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID)
);
export const CANONICAL_MEETING_FIELDS=Object.freeze([
  'account','company_name','prospect_name','prospect_email',
  'actual_date','meeting_time','time_zone',
  'meeting_datetime_ct','meeting_datetime_ist',
  'canonical_status','verdict','is_show','is_no_show',
  'is_cancelled','is_rescheduled','slot_ct'
]);
export const canonicalMeetingColumns=(alias='q')=>
  CANONICAL_MEETING_FIELDS.map(field=>alias+'.'+field+' AS official_'+field).join(', ')+
  ', '+alias+'.updated_at AS canonical_updated_at';
export function hydrateCanonicalMeeting(row){
  if(!row)return null;
  if(!text(row.canonical_updated_at))throw Error('Official QBO meeting has no version timestamp.');
  const hydrated={...row};
  for(const field of CANONICAL_MEETING_FIELDS)
    hydrated[field]=row['official_'+field];
  // Current Ops sessions use tracker_updated_at as their version token.
  // In production this version comes from qbo_records and no tracker is read.
  hydrated.tracker_updated_at=row.canonical_updated_at;
  return hydrated;
}
export function canonicalMeetingOriginClause(env,alias='i'){
  if(!text(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID))
    throw Error('QBO test source ID is required to exclude synthetic QBOs.');
  return alias+'.source_channel_id<>?';
}
export function canonicalMeetingSourceId(env){
  const id=text(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID);
  if(!id)throw Error('Test-channel origin must be configured.');
  return id;
}
// SQL-level data contract for row identity. Historical QFR and numeric IDs
// must never become mutable through the CHUCK A-series commands.
export const CANONICAL_OWNERSHIP_SQL=
  "q.refresh_run_id='CHUCK_SLACK' AND q.record_type='Meeting' AND q.qbo='Meeting' AND q.is_approved=1";
