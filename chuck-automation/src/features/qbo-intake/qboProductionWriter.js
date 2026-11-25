// CHUCK Slack -> official 51-column qbo_records projection (A or YYMMDD-n).
// Persist valid PENDING / APPROVED / REJECTED source records; is_approved protects achievement metrics.
//
// This is a guarded, atomic D1 UPSERT assembled exclusively from the existing
// canonical CHUCK intake + test mirror + approval audit; no additional table,
// calendar invite or official QFR Response ID is fabricated.
// Legacy QFR / HISTORICAL rows are NEVER overwritten. The QBO pilot source
// channel and explicit activation gate must both match.
import {QBO_COLUMNS} from '../../data/qfr/sync/d1Sync.js';
import {qboCompanyRolloutEnabled,qboSdrTeamChannelIds} from './commandAccess.js';

export const CHUCK_QBO_PRODUCTION_SOURCE='CHUCK_SLACK';
const clean=value=>String(value??'').trim();
export const qboProductionWriteEnabled=env=>
  String(env?.CHUCK_QBO_PRODUCTION_WRITE_ENABLED||'').toLowerCase()==='true'&&
  Boolean(clean(env?.CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID));

const fields={
  record_type:"CASE WHEN i.qbo_type='Meeting' THEN 'Meeting' ELSE 'NonMeeting' END",
  id:'i.response_id',
  email:"COALESCE(NULLIF(m.sdr_email,''),t.email)",
  booked_date:'i.booked_date',account:'i.account',
  prospect_name:'i.prospect_name',prospect_email:'i.prospect_email',
  job_title:'i.job_title',phone_number:'i.phone_number',
  company_name:'i.company_name',
  os_update:'t.os_update',source:'i.source',qbo:'i.qbo_type',
  actual_date:'i.actual_date',meeting_time:'i.meeting_time',time_zone:'i.time_zone',
  material:'i.material',volume:'i.volume',commodity_offered:'i.commodity_offered',
  specific_part:'i.specific_part',urgency:'i.urgency',
  call_summary:'i.call_summary',
  call_recording:"COALESCE(NULLIF(i.call_recording_url,''),NULLIF(i.call_recording_file_id,''))",
  sdr_rating:'i.sdr_rating',
  atl:"COALESCE(NULLIF(m.atl_name,''),t.atl,i.atl_member_id)",
  team_lead:"COALESCE(NULLIF(m.tl_name,''),t.team_lead,i.tl_member_id)",
  tl_rating:"CAST(json_extract(d.details_json,'$.rating') AS REAL)",
  approved:"CASE WHEN i.approval_status='APPROVED' THEN 'Yes' "+
    "WHEN i.approval_status='REJECTED' THEN 'No' ELSE NULL END",
  client_invited:"CASE json_extract(d.details_json,'$.client_invited') "+
    "WHEN 'YES' THEN 'Yes' WHEN 'NO' THEN 'No' "+
    "WHEN 'PM_WILL_DECIDE' THEN 'PM Will Decide' ELSE t.client_invited END",
  invite_accepted:'t.invite_accepted',
  verdict:'t.verdict',event:'t.event',qt_msop:'t.qt_msop',
  slack_update:'t.slack_update',
  meeting_datetime_ist:'t.meeting_datetime_ist',
  meeting_datetime_ct:'t.meeting_datetime_ct',
  canonical_status:'t.canonical_status',
  achievement_date:'i.booked_date',
  month_key:'SUBSTR(i.booked_date,1,7)',
  week_start:"DATE(i.booked_date,'-'||STRFTIME('%w',i.booked_date)||' days')",
  slot_ct:'t.slot_ct',
  // The live test tracker is a historical CTAS clone with nullable INT
  // flags. Normalize every production NOT NULL flag inside the SELECT; D1
  // must never depend on staging defaults to satisfy official constraints.
  is_approved:"CASE WHEN i.approval_status='APPROVED' THEN 1 ELSE 0 END",is_show:'COALESCE(t.is_show,0)',is_no_show:'COALESCE(t.is_no_show,0)',
  is_cancelled:'COALESCE(t.is_cancelled,0)',is_rescheduled:'COALESCE(t.is_rescheduled,0)',
  is_confirmed:'COALESCE(t.is_confirmed,0)',
  lead_days:"CASE WHEN i.actual_date IS NOT NULL AND i.booked_date IS NOT NULL "+
    "THEN CAST(JULIANDAY(i.actual_date)-JULIANDAY(i.booked_date) AS INTEGER) ELSE NULL END",
  rating_gap:"CASE WHEN i.sdr_rating IS NOT NULL AND "+
    "json_extract(d.details_json,'$.rating') IS NOT NULL "+
    "THEN ROUND(i.sdr_rating-CAST(json_extract(d.details_json,'$.rating') AS REAL),6) ELSE NULL END",
  refresh_run_id:"'CHUCK_SLACK'",
  updated_at:'COALESCE(t.updated_at,i.updated_at)'
};
const missing=QBO_COLUMNS.filter(col=>!Object.hasOwn(fields,col));
const extra=Object.keys(fields).filter(col=>!QBO_COLUMNS.includes(col));
if(missing.length||extra.length)
  throw Error('CHUCK production QBO column mapping mismatch: '+[...missing,...extra].join(','));
const protectedOnUpdate=new Set([
  // These fields can be amended by Vik/OS or PM independently. Never
  // silently reset their later external changes when a meeting is edited.
  'os_update','invite_accepted','event','qt_msop','slack_update'
]);
export function buildQboProductionUpsertSql({bulk=false,sourceMode='pilot',teamChannelCount=0,canonical=false}={}){
  if(!['pilot','production'].includes(sourceMode))throw Error('Unsupported QBO source mode.');
  if(!Number.isInteger(teamChannelCount)||teamChannelCount<0||teamChannelCount>100)
    throw Error('Invalid SDR channel count.');
  // The owner-only historical BACKFILL retains its original exact pilot SQL.
  // Live production writes exclude the QBO test channel and require an active
  // SDR mapping. The signed Slack intake has already verified the role.
  const sourceClause=sourceMode==='pilot'?'AND i.source_channel_id=?':
    "AND i.source_channel_id<>? AND m.active=1 AND ("+
    "i.source_channel_id LIKE 'D%'"+
    (teamChannelCount?' OR i.source_channel_id IN ('+
      Array(teamChannelCount).fill('?').join(',')+')':'')+
    ')';
  const columns=QBO_COLUMNS.join(', ');
  const projection=QBO_COLUMNS.map(col=>fields[col]).join(',\n    ');
  const update=QBO_COLUMNS.filter(c=>c!=='id'&&!protectedOnUpdate.has(c))
    .map(c=>c+'=excluded.'+c).join(',\n    ');
  return `INSERT INTO qbo_records (${columns})
SELECT
    ${projection}
FROM qbo_intake_submissions AS i
JOIN qbo_tracker_test AS t ON t.id=i.response_id
LEFT JOIN ${canonical?'v_canonical_sdr_reporting_current':'sdr_reporting_mapping'} AS m ON m.sdr_member_id=i.sdr_member_id
LEFT JOIN qbo_intake_events AS d ON d.event_id='qbo-decision-v1:'||i.submission_id
WHERE i.approval_status IN ('PENDING','APPROVED','REJECTED')
  AND (
    (i.response_id GLOB 'A[1-9]*'
      AND SUBSTR(i.response_id,2) NOT GLOB '*[^0-9]*'
      AND LENGTH(i.response_id)<=16)
    OR
    (i.qbo_type IN ('Meeting','NDA','RFQ')
      AND i.response_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]-[1-9]*'
      AND SUBSTR(i.response_id,8) NOT GLOB '*[^0-9]*'
      AND LENGTH(i.response_id) BETWEEN 8 AND 22)
  )
  ${sourceClause}
  ${bulk?'':'AND i.submission_id=?'}
ON CONFLICT(id) DO UPDATE SET
    ${update}
WHERE qbo_records.refresh_run_id='CHUCK_SLACK'`;
}
export function qboProductionUpsertStatement(env,db,submissionId){
  if(!qboProductionWriteEnabled(env))return null;
  const id=clean(submissionId);
  if(!id)throw Error('QBO production projection requires a submission_id.');
  if(qboCompanyRolloutEnabled(env)){
    const channels=qboSdrTeamChannelIds(env);
    const excluded=clean(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID);
    if(!excluded)throw Error('Cannot exclude test-channel QBOs without an explicit test channel.');
    return db.prepare(buildQboProductionUpsertSql({
      sourceMode:'production',teamChannelCount:channels.length,
      canonical:env.CHUCK_CANONICAL_OPS_READS_ENABLED==='true'
    })).bind(excluded,...channels,id);
  }
  const channel=clean(env.CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID);
  return db.prepare(buildQboProductionUpsertSql()).bind(channel,id);
}
export async function readQboProductionMirror(env,responseId){
  if(!env?.CHUCK_DATA_DB?.prepare)return null;
  return env.CHUCK_DATA_DB.prepare(
    "SELECT id,record_type,qbo,approved,is_approved,canonical_status,verdict,"+
    "meeting_datetime_ct,meeting_datetime_ist,refresh_run_id,updated_at "+
    "FROM qbo_records WHERE id=? LIMIT 1"
  ).bind(clean(responseId)).first();
}
