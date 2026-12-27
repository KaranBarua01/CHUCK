// Parallel read-only reporting pilot. Never changes QBO/QFR source records.
// Cron triggers use UTC. Every report uses America/Chicago as its business date.
import { postSlackMessage } from '../integrations/slack/client.js';
import {buildManagementEod} from './managementEod.js';
import {refreshQfrToD1} from './qfrReconciliation.js';
import {qboD1PrimaryEnabled} from '../data/db/qbo/meetingFinder.js';
import {loadCompactMeetingRows,formatCompactMeetingReport,countCompactOutcomeRows} from './compactMeetingReports.js';
import {qboNotificationTarget} from '../features/qbo-intake/notificationRouting.js';

export const REPORT_CRONS = Object.freeze({
  '30 20 * * *': 'qbo',      // 02:00 IST
  '0 22,23 * * *': 'outcomes', // 5 PM America/Chicago; local-time gate below
  '30 10 * * *': 'meetings'  // Internal morning snapshot ONLY; no SOD Slack update
});
const DESTINATION = 'C0BH0D13GQK'; // private bridge / operator previews
const MANAGEMENT_EOD_DESTINATION = 'C0AGVLF0RC2'; // #all-insidejob, approved scheduled EOD
const TZ_CT = 'America/Chicago';

// Management EOD and Ops EOD skip any run whose covered CT business day is a
// Saturday or Sunday (Karan, 26 Dec 2026). Keyed on the CT date, never the
// IST clock, so the rule survives US daylight-saving changes. Monday's runs
// carry the weekend instead.
const ctWeekday=key=>new Date(key+'T12:00:00Z').getUTCDay();
export const isWeekendCtDate=key=>[0,6].includes(ctWeekday(key));
const shiftCtDate=(key,days)=>{const d=new Date(key+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
export const WEEKEND_SKIP_MARKER='SKIPPED_WEEKEND';
export function pilotReportSlot(cron) { return REPORT_CRONS[String(cron || '').trim()] || ''; }

function keyInZone(date, zone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const get = key => parts.find(item => item.type === key)?.value || '';
  return get('year') + '-' + get('month') + '-' + get('day');
}
export function reportDateCt(date) { return keyInZone(date,TZ_CT); }
// Cloudflare crons are UTC; only one of the two UTC candidates is 17:00 CT.
// Gate before claiming the business-date journal so the other cannot block delivery.
// The Ops EOD business time. The pre-EOD outcome reminder derives its own time from this.
export const OPS_EOD_TIME_CT='17:00';
export function isOpsEodTime(scheduledTime) {
  if(scheduledTime===null||scheduledTime===undefined||scheduledTime==='')return false;
  const date=new Date(Number(scheduledTime));
  if(!Number.isFinite(date.getTime()))return false;
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:TZ_CT,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);
  return parts.find(x=>x.type==='hour')?.value+':'+parts.find(x=>x.type==='minute')?.value===OPS_EOD_TIME_CT;
}
function longDate(key) {
  return new Date(key + 'T12:00:00Z').toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  });
}
function formatTime(value) {
  const matched = String(value || '').match(/(?:T|\s)(\d{2}):(\d{2})/);
  if (!matched) return 'Time not provided';
  const hours = Number(matched[1]), minutes = matched[2];
  return String(hours % 12 || 12) + ':' + minutes + ' ' + (hours < 12 ? 'AM' : 'PM');
}
function value(input, fallback = 'Not Provided') {
  const result = String(input ?? '').replace(/[\r\n\t]+/g,' ').trim();
  return result && !['#N/A','NA','N/A','null','undefined','0'].includes(result) ? result : fallback;
}
function safeText(input) {
  return value(input).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function actor(name, memberId) {
  const id = String(memberId || '').trim();
  return /^U[A-Z0-9]{8,}$/.test(id) ? '<@' + id + '>' : safeText(name);
}
function getDb(env) {
  if (!env?.CHUCK_DATA_DB || typeof env.CHUCK_DATA_DB.prepare !== 'function') {
    throw new Error('CHUCK_DATA_DB is required for report pilot');
  }
  return env.CHUCK_DATA_DB;
}
async function rows(db, query, ...params) {
  const statement = db.prepare(query);
  const result = params.length ? await statement.bind(...params).all() : await statement.all();
  return result?.results || [];
}

const QBO_BASE = `
  FROM qbo_records q
  LEFT JOIN org_people s ON lower(trim(s.email)) = lower(trim(q.email)) AND s.active=1
  LEFT JOIN account_team_mapping a ON lower(trim(a.account)) = lower(trim(q.account)) AND a.active=1
  LEFT JOIN org_people c ON c.member_id=a.coe_member_id
  WHERE q.qbo IN ('Meeting','NDA','RFQ')
`;
const QBO_COLS = `
  q.id, q.qbo, q.source, q.account, q.company_name, q.email,
  q.booked_date, q.is_approved,
  s.name AS sdr_name, s.member_id AS sdr_member_id,
  c.name AS coe_name, c.member_id AS coe_member_id
`;
// Stage 3 numeric report path. It reads canonical IDs but displays names.
// Historic source email is a CURRENT directory candidate, never a claim that
// today's reporting hierarchy was also the historical reporting hierarchy.
const QBO_BASE_NUMERIC = `
  FROM qbo_records q
  JOIN v_identity_daily_qbo_current d ON d.response_id=q.id
  LEFT JOIN user_registry su ON su.user_id=COALESCE(d.recorded_sdr_user_id,d.current_email_candidate_user_id)
  LEFT JOIN org_people s ON s.member_id=su.slack_member_id AND s.active=1
  LEFT JOIN org_people c ON c.member_id=d.current_coe_slack_member_id
  WHERE q.qbo IN ('Meeting','NDA','RFQ')
`;


// CAN Stage 2: all organizational joins now read numeric canonical tables.
// Source QBO time, recorded attribution, outcomes and display names remain intact.
const QBO_BASE_CANONICAL = `
  FROM qbo_records q
  JOIN v_canonical_daily_qbo_current d ON d.response_id=q.id
  LEFT JOIN user_registry su ON su.user_id=COALESCE(d.recorded_sdr_user_id,d.current_email_candidate_user_id)
  LEFT JOIN v_canonical_org_people_current s ON s.user_id=su.user_id AND s.active=1
  LEFT JOIN v_canonical_org_people_current c ON c.user_id=d.current_coe_user_id
  WHERE q.qbo IN ('Meeting','NDA','RFQ')
`;

function dateExpression() { return 'q.booked_date'; }
async function qboBetween(db, first, last, { numeric = false, canonical = false } = {}) {
  return rows(db, 'SELECT ' + QBO_COLS + (canonical ? QBO_BASE_CANONICAL : numeric ? QBO_BASE_NUMERIC : QBO_BASE) +
    ' AND ' + dateExpression() + ' BETWEEN ? AND ? GROUP BY q.id ORDER BY q.id ASC', first, last);
}
function countActors(data, type) {
  const result = new Map();
  for(const item of data) {
    const id = type === 'sdr' ? item.sdr_member_id : item.coe_member_id;
    const name = type === 'sdr' ? item.sdr_name : item.coe_name;
    const key = id || name || 'Not Provided';
    const old = result.get(key);
    result.set(key, { name: name || 'Not Provided', id, n: (old?.n || 0) + 1 });
  }
  return [...result.values()].sort((a,b) => b.n - a.n || a.name.localeCompare(b.name));
}
function crewText(data, type) {
  const rank = countActors(data,type);
  return rank.length ? rank.map(x => actor(x.name,x.id) + ' — ' + x.n).join(' | ') : 'No QBOs';
}
export async function buildQboPilotMessage(db, key, { numeric = false, canonical = false } = {}) {
  const daily=await qboBetween(db,key,key,{numeric,canonical});
  const byType=Object.fromEntries(['Meeting','NDA','RFQ'].map(type=>[
    type,daily.filter(item=>item.qbo===type).length
  ]));
  const meetingApproved=daily.filter(item=>item.qbo==='Meeting'&&Number(item.is_approved)===1).length;
  const lines = ['*MANAGEMENT EOD — QBOs Generated Today — ' + longDate(key) + ' (CT)*',
    '*Total QBOs generated today: ' + daily.length + '*',
    'Meetings: ' + byType.Meeting + ' | NDAs: ' + byType.NDA + ' | RFQs: ' + byType.RFQ,
    'Meeting approvals: ' + meetingApproved + ' approved | ' +
      (byType.Meeting-meetingApproved) + ' not approved', ''];
  for(const [index, q] of daily.entries()) {
    lines.push((index+1) + '. [' + safeText(q.id) + '] *' + safeText(q.qbo) + ' for ' + safeText(q.account) +
      ' <> ' + safeText(q.company_name) + '*');
    lines.push('Via: ' + safeText(q.source) + ' SDR: ' +
      actor(q.sdr_name,q.sdr_member_id) + ' COE: ' + actor(q.coe_name,q.coe_member_id));
    lines.push('');
  }
  if (!daily.length) lines.push('No Meeting, NDA or RFQ records generated on this CT date.', '');
  lines.push('', '*By SDR:* ' + crewText(daily,'sdr'),
    '*By COE:* ' + crewText(daily,'coe'), '',
    '_All three QBO types counted by booked_date (CT), not actual_date or achievement_date._',
    '_Pilot / D1 snapshot; no QBO source records modified._');
  return lines.join('\n');
}

const MEETING_SQL = `
  SELECT q.id, q.account, q.company_name, q.actual_date,
         q.meeting_datetime_ct, q.meeting_datetime_ist,
         q.verdict, q.event, q.canonical_status, q.is_approved,
         q.is_show, q.is_no_show, q.is_cancelled, q.is_rescheduled,
         s.name AS sdr_name
  FROM qbo_records q
  LEFT JOIN org_people s ON lower(trim(s.email))=lower(trim(q.email)) AND s.active=1
  WHERE q.qbo='Meeting' AND q.actual_date=?
  ORDER BY COALESCE(q.meeting_datetime_ct,''), q.id
`;
// Current canonical user ID lookup for today's meeting reports; names stay visible.
const MEETING_SQL_NUMERIC = `
  SELECT q.id, q.account, q.company_name, q.actual_date,
         q.meeting_datetime_ct, q.meeting_datetime_ist,
         q.verdict, q.event, q.canonical_status, q.is_approved,
         q.is_show, q.is_no_show, q.is_cancelled, q.is_rescheduled,
         s.name AS sdr_name
    FROM qbo_records q
    JOIN v_identity_daily_qbo_current d ON d.response_id=q.id
    LEFT JOIN user_registry su
      ON su.user_id=COALESCE(d.recorded_sdr_user_id,d.current_email_candidate_user_id)
    LEFT JOIN org_people s ON s.member_id=su.slack_member_id AND s.active=1
   WHERE q.qbo='Meeting' AND q.actual_date=?
   ORDER BY COALESCE(q.meeting_datetime_ct,''), q.id
`;
const MEETING_SQL_CANONICAL = `
  SELECT q.id, q.account, q.company_name, q.actual_date,
         q.meeting_datetime_ct, q.meeting_datetime_ist,
         q.verdict, q.event, q.canonical_status, q.is_approved,
         q.is_show, q.is_no_show, q.is_cancelled, q.is_rescheduled,
         s.name AS sdr_name
    FROM qbo_records q
    JOIN v_canonical_daily_qbo_current d ON d.response_id=q.id
    LEFT JOIN user_registry su
      ON su.user_id=COALESCE(d.recorded_sdr_user_id,d.current_email_candidate_user_id)
    LEFT JOIN v_canonical_org_people_current s ON s.user_id=su.user_id AND s.active=1
   WHERE q.qbo='Meeting' AND q.actual_date=?
   ORDER BY COALESCE(q.meeting_datetime_ct,''), q.id
`;
// SOD snapshot keeps meetings in the correct CT day's EOD even if the
// source actual_date changes on reschedule. It never modifies QBO records.
const SOD_SNAPSHOT_SQL = `
  SELECT snap.meeting_id AS id,
         COALESCE(q.account,snap.account) AS account,
         COALESCE(q.company_name,snap.company_name) AS company_name,
         q.actual_date, COALESCE(q.meeting_datetime_ct,snap.meeting_datetime_ct) AS meeting_datetime_ct,
         COALESCE(q.meeting_datetime_ist,snap.meeting_datetime_ist) AS meeting_datetime_ist,
         q.verdict,q.event,q.canonical_status,q.is_approved,
         q.is_show,q.is_no_show,q.is_cancelled,q.is_rescheduled,
         COALESCE(o.name,snap.sdr_name) AS sdr_name
  FROM chuck_report_sod_meetings snap
  LEFT JOIN qbo_records q ON q.id=snap.meeting_id
  LEFT JOIN org_people o ON lower(trim(o.email))=lower(trim(q.email)) AND o.active=1
  WHERE snap.business_date=?
  ORDER BY snap.meeting_datetime_ct,snap.meeting_id
`;
const SOD_SNAPSHOT_SQL_NUMERIC = `
  SELECT snap.meeting_id AS id,
         COALESCE(q.account,snap.account) AS account,
         COALESCE(q.company_name,snap.company_name) AS company_name,
         q.actual_date,COALESCE(q.meeting_datetime_ct,snap.meeting_datetime_ct) AS meeting_datetime_ct,
         COALESCE(q.meeting_datetime_ist,snap.meeting_datetime_ist) AS meeting_datetime_ist,
         q.verdict,q.event,q.canonical_status,q.is_approved,
         q.is_show,q.is_no_show,q.is_cancelled,q.is_rescheduled,
         COALESCE(s.name,snap.sdr_name) AS sdr_name
    FROM chuck_report_sod_meetings snap
    LEFT JOIN qbo_records q ON q.id=snap.meeting_id
    LEFT JOIN v_identity_daily_qbo_current d ON d.response_id=q.id
    LEFT JOIN user_registry su ON su.user_id=COALESCE(d.recorded_sdr_user_id,d.current_email_candidate_user_id)
    LEFT JOIN org_people s ON s.member_id=su.slack_member_id AND s.active=1
   WHERE snap.business_date=?
   ORDER BY snap.meeting_datetime_ct,snap.meeting_id
`;
const SOD_SNAPSHOT_SQL_CANONICAL = `
  SELECT snap.meeting_id AS id,
         COALESCE(q.account,snap.account) AS account,
         COALESCE(q.company_name,snap.company_name) AS company_name,
         q.actual_date,COALESCE(q.meeting_datetime_ct,snap.meeting_datetime_ct) AS meeting_datetime_ct,
         COALESCE(q.meeting_datetime_ist,snap.meeting_datetime_ist) AS meeting_datetime_ist,
         q.verdict,q.event,q.canonical_status,q.is_approved,
         q.is_show,q.is_no_show,q.is_cancelled,q.is_rescheduled,
         COALESCE(s.name,snap.sdr_name) AS sdr_name
    FROM chuck_report_sod_meetings snap
    LEFT JOIN qbo_records q ON q.id=snap.meeting_id
    LEFT JOIN v_canonical_daily_qbo_current d ON d.response_id=q.id
    LEFT JOIN user_registry su ON su.user_id=COALESCE(d.recorded_sdr_user_id,d.current_email_candidate_user_id)
    LEFT JOIN v_canonical_org_people_current s ON s.user_id=su.user_id AND s.active=1
   WHERE snap.business_date=?
   ORDER BY snap.meeting_datetime_ct,snap.meeting_id
`;
async function saveSodSnapshot(db,ctDate,meetings) {
  if(!meetings.length)return;
  if(typeof db.batch!=='function')throw new Error('D1 batch required to store SOD lineup');
  const statement=`INSERT OR IGNORE INTO chuck_report_sod_meetings
    (business_date,meeting_id,account,company_name,meeting_datetime_ct,
     meeting_datetime_ist,sdr_name,captured_at_utc) VALUES (?,?,?,?,?,?,?,?)`;
  const time=new Date().toISOString();
  await db.batch(meetings.map(row=>db.prepare(statement).bind(
    ctDate,String(row.id),String(row.account||''),String(row.company_name||''),
    String(row.meeting_datetime_ct||''),String(row.meeting_datetime_ist||''),
    String(row.sdr_name||''),time
  )));
}
function cleanOutcome(value) {
  return String(value??'').trim().toLowerCase().replace(/[-_]+/g,' ').replace(/\s+/g,' ');
}
export function meetingOutcomeForDay(row,ctDate) {
  const verdict=cleanOutcome(row.verdict),event=cleanOutcome(row.event);
  const canonical=cleanOutcome(row.canonical_status);
  if(Number(row.is_cancelled)===1||['cancelled','canceled'].includes(verdict)||
     ['cancelled','canceled'].includes(event)||['cancelled','canceled'].includes(canonical))
    return 'Cancelled';
  if(['show','showed','attended','completed'].includes(verdict)||Number(row.is_show)===1)
    return 'Show';
  if(['no show','no showed'].includes(verdict)||Number(row.is_no_show)===1)
    return 'No Show';
  if((row.actual_date&&row.actual_date!==ctDate)||
     Number(row.is_rescheduled)===1||event==='rescheduled'||verdict==='rescheduled')
    return 'Rescheduled';
  return 'Pending';
}
function meetingLine(row,i,day,verdict='') {
  const base=(i+1)+'. ['+safeText(row.id)+'] '+safeText(row.account)+
    ' <> '+safeText(row.company_name)+' — '+formatTime(row.meeting_datetime_ct)+
    ' CT — SDR: '+safeText(row.sdr_name);
  if(!verdict)return base+(Number(row.is_approved)===1?'':' (Not approved)');
  const moved=row.actual_date&&row.actual_date!==day?' (New date: '+safeText(row.actual_date)+')':'';
  return base+' — '+verdict+moved+(Number(row.is_approved)===1?'':' (Not approved)');
}
export async function buildMeetingPilotMessage(db, ctDate, mode, { numeric = false, canonical = false } = {}) {
  const aligned=await rows(db,canonical ? MEETING_SQL_CANONICAL : numeric ? MEETING_SQL_NUMERIC : MEETING_SQL,ctDate);
  if(mode==='meetings') {
    await saveSodSnapshot(db,ctDate,aligned);
    const approved=aligned.filter(row=>Number(row.is_approved)===1).length;
    const lines=['*OPS SOD — Meetings Aligned Today — '+longDate(ctDate)+' (CT)*',
      '*Total meetings aligned today: '+aligned.length+'*',
      'Approved: '+approved+' | Not approved: '+(aligned.length-approved),''];
    if(!aligned.length)lines.push('No meetings aligned for this CT date.');
    aligned.forEach((row,i)=>lines.push(meetingLine(row,i,ctDate)));
    lines.push('','_Source: Meeting records with actual_date equal to the CT business date._');
    return lines.join('\n');
  }
  if(mode!=='outcomes')throw new Error('Unknown meeting report mode');
  const sod=await rows(db,canonical ? SOD_SNAPSHOT_SQL_CANONICAL : numeric ? SOD_SNAPSHOT_SQL_NUMERIC : SOD_SNAPSHOT_SQL,ctDate);
  const sodIds=new Set(sod.map(row=>String(row.id)));
  const merged=new Map(aligned.map(row=>[String(row.id),row]));
  for(const row of sod)merged.set(String(row.id),row);
  const data=[...merged.values()];
  const totals={Show:0,'No Show':0,Rescheduled:0,Cancelled:0,Pending:0};
  const results=data.map(row=>({row,status:meetingOutcomeForDay(row,ctDate)}));
  for(const item of results)totals[item.status]++;
  const added=aligned.filter(row=>!sodIds.has(String(row.id))).length;
  const lines=['*OPS EOD — Outcomes of Today\'s Aligned Meetings — '+longDate(ctDate)+' (CT)*',
    '*Total meetings aligned / due for outcome: '+data.length+'*',
    'Show: '+totals.Show+' | No Show: '+totals['No Show'],
    'Rescheduled: '+totals.Rescheduled+' | Cancelled: '+totals.Cancelled+
      ' | Outcome pending: '+totals.Pending,''];
  if(!data.length)lines.push('No Meeting records for this CT date.');
  results.forEach((item,i)=>lines.push(meetingLine(item.row,i,ctDate,item.status)));
  lines.push('','Morning lineup: '+sod.length+' | Added later today: '+added);
  if(!sod.length)lines.push('_No SOD snapshot available: some previously rescheduled meetings may be missing._');
  lines.push('_Source: actual_date (CT) plus saved SOD meeting IDs; QBO source records unchanged._');
  return lines.join('\n');
}


// Reuse the existing QFR lease and import pipeline, immediately before EOD.
// A concurrent manual refresh may satisfy the freshness requirement only if
// it started close to this scheduled slot and completed successfully.
async function refreshBeforeManagementEod(event,env,key,deps,previewId=''){
  const refresh=deps.refreshQfr||refreshQfrToD1;
  const result=await refresh(env,{mode:previewId?'manual':'scheduled',runId:(previewId?'EOD_PREVIEW_':'EOD_')+key.replace(/-/g,'')+(previewId?'_'+previewId:'')});
  if(result?.status==='Success'&&result?.d1Sync?.status==='Success'&&Number(result.d1Sync.failedRows)===0)return;
  if(result?.status==='Skipped'){
    const threshold=new Date(Number(event.scheduledTime)-5*60*1000).toISOString();
    const sleep=deps.sleep||((ms)=>new Promise(resolve=>setTimeout(resolve,ms)));
    for(let attempt=0;attempt<=6;attempt++){
      const latest=(await rows(getDb(env),"SELECT status,completed_at,rows_failed FROM qfr_refresh_runs WHERE started_at >= ? ORDER BY started_at DESC LIMIT 1",threshold))[0];
      if(latest?.status==='Success'&&latest.completed_at&&Number(latest.rows_failed)===0)return;
      if(latest?.status!=='Running'||attempt===6)break;
      await sleep(10000);
    }
  }
  throw new Error('Management EOD withheld: no successful fresh QFR publication');
}

export async function runScheduledPilotReport(event, env, deps={}) {
  const type=pilotReportSlot(event?.cron);
  if(type==='outcomes'&&!isOpsEodTime(event?.scheduledTime))return {status:'outside-report-window'};
  if (!type) return {status:'outside-report-window'};
  return runPilotReport(type,event,env,deps);
}

// Private queue-only operator preview. No public endpoint, no arbitrary
// destination, no Slack user impersonation, no synthetic scheduled event.
// Each request has its own journal key and refresh lease; regular cron intact.
export async function runManagementEodPreview(env,job,deps={}){
  const now=deps.now?.()??Date.now();
  const id=String(job?.requestId||'');
  const stamp=job?.requestedAt;
  const match=id.match(/^management-eod-preview:(\d{4}-\d{2}-\d{2}):([a-f0-9]{12})$/);
  if(!match||!Number.isSafeInteger(stamp)||stamp>now+60000||now-stamp>15*60000||
     reportDateCt(new Date(stamp))!==match[1]||reportDateCt(new Date(now))!==match[1])
    return {status:'invalid-or-expired-preview'};
  return runPilotReport('qbo',{scheduledTime:stamp},env,deps,match[2]);
}

async function runPilotReport(type,event,env,deps,previewId=''){
  if (String(env?.CHUCK_REPORT_PILOT_ENABLED||'').toLowerCase() !== 'true') {
    return {status:'disabled',type};
  }
  const target=String(env?.CHUCK_REPORT_PILOT_CHANNEL_ID||'');
  if (target !== DESTINATION) throw new Error('Report pilot destination does not match approved bridge channel');
  if (!env?.SLACK_BOT_TOKEN) throw new Error('Slack bot token missing');
  const date = new Date(Number(event?.scheduledTime));
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid scheduled time');
  const key = reportDateCt(date);
  // Management EOD retains its separately approved company destination;
  // operational meeting EOD is a standalone top-level message in Ops.
  // Internal morning snapshots do not have a Slack destination.
  const ops=qboNotificationTarget(env,'ops');
  const destination=type==='qbo'&&!previewId?MANAGEMENT_EOD_DESTINATION:
    type==='outcomes'?ops:DESTINATION;
  if(type==='outcomes'&&!/^C[A-Z0-9]{8,}$/.test(destination))
    throw new Error('Ops EOD destination is not configured');
  const unique = previewId ? 'qbo:preview:'+key+':'+previewId : type + ':' + key;
  const db=getDb(env);
  const claim=await db.prepare(
    "INSERT OR IGNORE INTO chuck_report_pilot_runs (report_key, report_type, business_date, status, created_at_utc) VALUES (?,?,?,'claim',?)"
  ).bind(unique,type,key,new Date().toISOString()).run();
  if (!claim?.meta?.changes) return {status:'duplicate',type,date:key};
  try {
    if((type==='qbo'||type==='outcomes')&&!previewId&&isWeekendCtDate(key)){
      // The status CHECK allows only claim/posting/posted/failed: a skip is a
      // completed run with no Slack receipt and an explicit marker.
      await db.prepare("UPDATE chuck_report_pilot_runs SET status='posted',posted_at_utc=?,slack_ts=NULL,error_message=? WHERE report_key=? AND status='claim'")
        .bind(new Date().toISOString(),WEEKEND_SKIP_MARKER+': covered CT day is '+(ctWeekday(key)===6?'Saturday':'Sunday')+'; included in the Monday CT report',unique).run();
      console.log(JSON.stringify({event:'chuck_report_pilot',type,business_date:key,status:'skipped',reason:'weekend-ct'}));
      return {status:'skipped-weekend',type,date:key};
    }
    // Management EOD and OPS reports remain independently routed.
    let message;
    let detailReplies=[];
    if(type==='meetings'){
      // Preserve the morning lineup for accurate EOD reschedule/outcome
      // reconciliation, but stop ALL SOD Slack notifications.
      const data=await loadCompactMeetingRows(db,key,'meetings',String(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID||''));
      await saveSodSnapshot(db,key,data);
      await db.prepare("UPDATE chuck_report_pilot_runs SET status='posted',posted_at_utc=? WHERE report_key=? AND status='claim'")
        .bind(new Date().toISOString(),unique).run();
      console.log(JSON.stringify({event:'chuck_report_snapshot',type:'morning-lineup',business_date:key,status:'captured',slack_posted:false}));
      return {status:'captured',type,date:key};
    }
    if(type==='qbo'){
      // With D1 authoritative, buildManagementEod reads the same canonical
      // eligibility view directly. Do not refresh, wait for, or fabricate QFR
      // publication. Failure of the actual D1 read still fails closed.
      const primary=qboD1PrimaryEnabled(env);
      if(!primary)await refreshBeforeManagementEod(event,env,key,deps,previewId);
      const report=await buildManagementEod(db,key);
      const previewNote=primary
        ? ' (CT)\n_Manual preview — live D1 snapshot; scheduled EOD remains separate._\n'
        : ' (CT)\n_Manual preview — fresh QFR publication; scheduled EOD remains separate._\n';
      message=previewId?report.message.replace(' (CT)\n',previewNote):report.message;
      detailReplies=report.replies;
    }else if(type==='outcomes'){
      // No daily parent thread: one directly visible EOD message per CT day.
      const data=await loadCompactMeetingRows(db,key,type,String(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID||''));
      const snapshotCaptured=(await rows(db,"SELECT report_key FROM chuck_report_pilot_runs WHERE report_key=? AND status='posted'",'meetings:'+key)).length>0;
      message=formatCompactMeetingReport(data,key,type,+date,{sodPosted:snapshotCaptured});
      if(ctWeekday(key)===1){
        const weekend=[];
        for(const day of [shiftCtDate(key,-2),shiftCtDate(key,-1)]){
          const rowsForDay=await loadCompactMeetingRows(db,day,type,String(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID||''));
          if(!countCompactOutcomeRows(rowsForDay,day,+date))continue;
          const snap=(await rows(db,"SELECT report_key FROM chuck_report_pilot_runs WHERE report_key=? AND status='posted'",'meetings:'+day)).length>0;
          weekend.push(formatCompactMeetingReport(rowsForDay,day,type,+date,{sodPosted:snap}));
        }
        if(weekend.length)message+='\n\n━━━━━━━━━━━━━━━━━━\n*WEEKEND MEETINGS — Saturday and Sunday CT (weekend reports are skipped)*\n\n'+weekend.join('\n\n');
      }
    }else throw new Error('Unknown report type');
    // A durable 'posting' state protects against ambiguous Slack success/retry duplication.
    await db.prepare("UPDATE chuck_report_pilot_runs SET status='posting' WHERE report_key=? AND status='claim'").bind(unique).run();
    const post=deps.post || postSlackMessage;
    // The outcome summary sits under the unchanged report and can never hold it back.
    const pending=type==='outcomes'?await import('../features/qbo-intake/outcomeReminders.js')
      .then(m=>m.eodPendingAttachment(env,key,+date)).catch(()=>null):null;
    const slack=pending?await post(env.SLACK_BOT_TOKEN,destination,message,{attachments:[pending]}).catch(error=>{
      if(!/^invalid_(blocks|attachments)/.test(String(error?.slackError||'')))throw error;
      return post(env.SLACK_BOT_TOKEN,destination,message);
    }):await post(env.SLACK_BOT_TOKEN,destination,message);
    if(type==='qbo'){
      const parentTs=String(slack?.ts||'');
      if(!parentTs)throw new Error('Management EOD parent receipt missing');
      // Save the parent receipt before any reply. If a reply fails, the run
      // stays failed with the existing parent timestamp for manual review;
      // a repeated cron cannot create a duplicate top-level message.
      await db.prepare("UPDATE chuck_report_pilot_runs SET slack_ts=? WHERE report_key=? AND status='posting'").bind(parentTs,unique).run();
      for(const reply of detailReplies){
        const receipt=await post(env.SLACK_BOT_TOKEN,destination,reply,{threadTs:parentTs});
        if(!receipt?.ts)throw new Error('Management EOD detail reply receipt missing');
      }
    }
    await db.prepare(
      "UPDATE chuck_report_pilot_runs SET status='posted', slack_ts=?, posted_at_utc=? WHERE report_key=?"
    ).bind(String(slack.ts||''),new Date().toISOString(),unique).run();
    console.log(JSON.stringify({event:'chuck_report_pilot',type,business_date:key,channel:destination,status:'posted'}));
    return {status:'posted',type,date:key,slackTs:slack.ts};
  } catch(error) {
    await db.prepare("UPDATE chuck_report_pilot_runs SET status='failed', error_message=? WHERE report_key=? AND status IN ('claim','posting')")
      .bind(String(error?.message||error).slice(0,240),unique).run().catch(()=>{});
    console.error('CHUCK report pilot failed', {type,date:key,reason:String(error?.message||error).slice(0,200)});
    throw error;
  }
}
