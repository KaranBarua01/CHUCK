/**
 * CHUCK-owned D1 QBO audit. Schema and anonymous aggregate counts only.
 * No raw client, prospect, employee, call-summary or recording values escape.
 * All SQL is fixed SELECT with bound values, never request-provided SQL.
 */
const TABLES=Object.freeze(['qbo_records','qfr_refresh_runs','org_people','sdr_reporting_mapping','account_team_mapping']);
const HEADERS={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
function json(data,status=200){return Response.json(data,{status,headers:HEADERS});}
function count(x){return Number.isFinite(Number(x))?Number(x):0;}
function validDate(value){
 const x=String(value||'');
 return /^\d{4}-\d{2}-\d{2}$/.test(x) &&
  !Number.isNaN(Date.parse(x+'T00:00:00Z')) &&
  new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
}
function dbFrom(env){
 if(typeof env?.CHUCK_DATA_DB?.prepare!=='function')throw Error('CHUCK_DATA_DB D1 binding unavailable');
 return env.CHUCK_DATA_DB;
}
async function rows(db,sql,params=[]){
 if(!/^\s*SELECT\b/i.test(sql))throw Error('Only SELECT is permitted');
 const result=await db.prepare(sql).bind(...params).all();
 return Array.isArray(result?.results)?result.results:[];
}
async function first(db,sql,params=[]){return (await rows(db,sql,params))[0]||null;}
function sanitizeRun(row){
 if(!row)return null;
 return {
  status:String(row.status||''),startedAt:row.started_at||null,
  completedAt:row.completed_at||null,meetingRows:count(row.meeting_rows_seen),
  nonmeetingRows:count(row.nonmeeting_rows_seen),
  inserted:count(row.rows_inserted),updated:count(row.rows_updated),failed:count(row.rows_failed)
 };
}
function secureMatch(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||
    a.length>256||b.length>256)return false;
 const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b);
 let difference=x.length^y.length;
 for(let i=0;i<Math.max(x.length,y.length);i++)difference|=(x[i]||0)^(y[i]||0);
 return difference===0;
}
export async function readQboAudit(env,{asOf=new Date().toISOString().slice(0,10)}={}){
 if(!validDate(asOf))throw Error('Invalid audit date');
 const db=dbFrom(env),schema={};
 for(const table of TABLES){
  const columns=await rows(db,'SELECT name,type FROM pragma_table_info(?)',[table]);
  if(!columns.length)throw Error('Missing expected CHUCK table: '+table);
  schema[table]=columns.map(c=>({name:String(c.name),type:String(c.type||'')}));
 }
 const a=await first(db,[
  'SELECT COUNT(*) total_rows,COUNT(DISTINCT id) unique_response_ids,',
  "SUM(CASE WHEN record_type='Meeting' THEN 1 ELSE 0 END) meetings,",
  "SUM(CASE WHEN record_type='Meeting' AND is_approved=1 THEN 1 ELSE 0 END) approved_meetings,",
  "SUM(CASE WHEN qbo='NDA' THEN 1 ELSE 0 END) ndas,",
  "SUM(CASE WHEN qbo='RFQ' THEN 1 ELSE 0 END) rfqs,",
  "SUM(CASE WHEN email IS NULL OR TRIM(email)='' THEN 1 ELSE 0 END) missing_email,",
  "SUM(CASE WHEN account IS NULL OR TRIM(account)='' THEN 1 ELSE 0 END) missing_account,",
  "SUM(CASE WHEN atl IS NULL OR TRIM(atl)='' THEN 1 ELSE 0 END) missing_atl,",
  "SUM(CASE WHEN team_lead IS NULL OR TRIM(team_lead)='' THEN 1 ELSE 0 END) missing_tl,",
  "SUM(CASE WHEN call_summary IS NULL OR TRIM(call_summary)='' THEN 1 ELSE 0 END) missing_summary,",
  "SUM(CASE WHEN is_no_show=1 AND is_rescheduled=1 THEN 1 ELSE 0 END) overlap,",
  "SUM(CASE WHEN achievement_date IS NULL OR TRIM(achievement_date)='' THEN 1 ELSE 0 END) missing_achievement_date,",
  "SUM(CASE WHEN record_type='Meeting' AND (achievement_date IS NULL OR TRIM(achievement_date)='') THEN 1 ELSE 0 END) missing_meeting_date,",
  "SUM(CASE WHEN qbo IN ('NDA','RFQ') AND (achievement_date IS NULL OR TRIM(achievement_date)='') THEN 1 ELSE 0 END) missing_nonmeeting_date,",
  "SUM(CASE WHEN refresh_run_id LIKE 'HISTORICAL_%' THEN 1 ELSE 0 END) historical_rows,",
  "SUM(CASE WHEN (achievement_date IS NULL OR TRIM(achievement_date)='') AND booked_date IS NOT NULL AND TRIM(booked_date)<>'' THEN 1 ELSE 0 END) recoverable_booked_date,",
  "SUM(CASE WHEN (achievement_date IS NULL OR TRIM(achievement_date)='') AND (booked_date IS NULL OR TRIM(booked_date)='') AND actual_date IS NOT NULL AND TRIM(actual_date)<>'' THEN 1 ELSE 0 END) actual_only_date,",
  "SUM(CASE WHEN (achievement_date IS NULL OR TRIM(achievement_date)='') AND (booked_date IS NULL OR TRIM(booked_date)='') AND (actual_date IS NULL OR TRIM(actual_date)='') THEN 1 ELSE 0 END) no_known_date,",
  "SUM(CASE WHEN refresh_run_id LIKE 'HISTORICAL_%' AND email IS NULL OR refresh_run_id LIKE 'HISTORICAL_%' AND TRIM(COALESCE(email,''))='' THEN 1 ELSE 0 END) historical_missing_email,",
  "MIN(CASE WHEN refresh_run_id LIKE 'HISTORICAL_%' THEN booked_date END) historical_earliest_booked,",
  "MAX(CASE WHEN refresh_run_id LIKE 'HISTORICAL_%' THEN booked_date END) historical_latest_booked,",
  "SUM(CASE WHEN record_type='Meeting' AND LOWER(TRIM(COALESCE(approved,'')))='no' THEN 1 ELSE 0 END) rejected_meetings,",
  "SUM(CASE WHEN record_type='Meeting' AND TRIM(COALESCE(approved,''))='' THEN 1 ELSE 0 END) pending_meetings,",
  'SUM(CASE WHEN is_no_show=1 AND actual_date>? THEN 1 ELSE 0 END) future_no_show,',
  'MIN(achievement_date) earliest,MAX(achievement_date) latest FROM qbo_records'
 ].join(' '),[asOf]);
 const firstMonth=new Date(asOf.slice(0,7)+'-01T00:00:00Z');
 firstMonth.setUTCMonth(firstMonth.getUTCMonth()-11);
 const monthly=await rows(db,[
  'SELECT substr(achievement_date,1,7) month,COUNT(*) total,',
  "SUM(CASE WHEN record_type='Meeting' THEN 1 ELSE 0 END) meetings,",
  "SUM(CASE WHEN record_type='Meeting' AND is_approved=1 THEN 1 ELSE 0 END) approved_meetings,",
  "SUM(CASE WHEN qbo='NDA' THEN 1 ELSE 0 END) ndas,",
  "SUM(CASE WHEN qbo='RFQ' THEN 1 ELSE 0 END) rfqs",
  'FROM qbo_records WHERE achievement_date>=? AND achievement_date<=?',
  'GROUP BY substr(achievement_date,1,7) ORDER BY month DESC LIMIT 12'
 ].join(' '),[firstMonth.toISOString().slice(0,10),asOf]);
 const success=await first(db,[
  'SELECT run_id,status,started_at,completed_at,',
  'meeting_rows_seen,nonmeeting_rows_seen,rows_inserted,rows_updated,rows_failed',
  "FROM qfr_refresh_runs WHERE status='Success'",
  'ORDER BY completed_at DESC LIMIT 1'
 ].join(' '));
 const attempt=await first(db,[
  'SELECT status,started_at,completed_at,',
  'meeting_rows_seen,nonmeeting_rows_seen,rows_inserted,rows_updated,rows_failed',
  'FROM qfr_refresh_runs ORDER BY started_at DESC LIMIT 1'
 ].join(' '));
 const published=success?.run_id
  ?await first(db,'SELECT COUNT(*) published FROM qbo_records WHERE refresh_run_id=?',[success.run_id])
  :null;
 const mapping=await first(db,[
  'SELECT (SELECT COUNT(*) FROM org_people) people,',
  '(SELECT COUNT(*) FROM sdr_reporting_mapping) reporting_mappings,',
  '(SELECT COUNT(*) FROM account_team_mapping) account_mappings'
 ].join(' '));
 return {
  ok:true,source:'CHUCK-owned D1 binding',database:'CHUCK_DATA_DB',asOf,schema,
  qbo:{
   totalRows:count(a?.total_rows),uniqueResponseIds:count(a?.unique_response_ids),
   meetings:count(a?.meetings),approvedMeetings:count(a?.approved_meetings),
   ndas:count(a?.ndas),rfqs:count(a?.rfqs),
   missingEmail:count(a?.missing_email),missingAccount:count(a?.missing_account),
   missingAtl:count(a?.missing_atl),missingTl:count(a?.missing_tl),
   missingCallSummary:count(a?.missing_summary),noShowRescheduledOverlap:count(a?.overlap),
   missingAchievementDate:count(a?.missing_achievement_date),
   missingMeetingAchievementDate:count(a?.missing_meeting_date),
   missingNonmeetingAchievementDate:count(a?.missing_nonmeeting_date),
   historicalRows:count(a?.historical_rows),
   missingDateWithBookedDate:count(a?.recoverable_booked_date),
   missingDateWithActualOnly:count(a?.actual_only_date),
   missingAllDates:count(a?.no_known_date),
   historicalMissingEmail:count(a?.historical_missing_email),
   historicalEarliestBookedDate:a?.historical_earliest_booked||null,
   historicalLatestBookedDate:a?.historical_latest_booked||null,
   rejectedMeetings:count(a?.rejected_meetings),
   pendingMeetings:count(a?.pending_meetings),
   futureNoShow:count(a?.future_no_show),earliestAchievementDate:a?.earliest||null,
   latestAchievementDate:a?.latest||null
  },
  months:monthly.map(row=>({month:row.month,total:count(row.total),meetings:count(row.meetings),
   approvedMeetings:count(row.approved_meetings),
   eligibleQbos:count(row.approved_meetings)+count(row.ndas)+count(row.rfqs),
   ndas:count(row.ndas),rfqs:count(row.rfqs)})),
  refresh:{lastSuccess:sanitizeRun(success),lastAttempt:sanitizeRun(attempt),
   publishedRows:count(published?.published)},
  mappings:{people:count(mapping?.people),reportingMappings:count(mapping?.reporting_mappings),
   accountMappings:count(mapping?.account_mappings)}
 };
}
export async function servePrivateQboAudit(request,env){
 if(String(env?.CHUCK_QBO_AUDIT_ENABLED||'').toLowerCase()!=='true'||
    !secureMatch(request.headers.get('x-chuck-qbo-audit-token'),env?.CHUCK_QBO_AUDIT_TOKEN))
  return json({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
 try{
  if(Number(request.headers.get('content-length')||0)>256)throw Error('Too large');
  const raw=await request.text();
  if(raw.length>256)throw Error('Too large');
  const body=JSON.parse(raw);
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)
   throw Error('Unexpected input');
 }catch{return json({ok:false,error:'Invalid request'},400);}
 try{return json(await readQboAudit(env),200);}
 catch{return json({ok:false,error:'Private QBO audit unavailable'},503);}
}
