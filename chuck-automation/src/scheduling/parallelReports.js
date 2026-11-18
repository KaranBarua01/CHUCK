// Parallel read-only reporting pilot. Never changes QBO/QFR source records.
// All times are UTC Cloudflare cron expressions; reports use IST / CT business dates.
import { postSlackMessage } from '../integrations/slack/client.js';

export const REPORT_CRONS = Object.freeze({
  '30 20 * * *': 'qbo',      // 02:00 IST
  '30 22 * * *': 'outcomes', // 04:00 IST
  '30 10 * * *': 'meetings'  // 16:00 IST
});
const DESTINATION = 'C0BH0D13GQK';
const TZ_IST = 'Asia/Kolkata';
const TZ_CT = 'America/Chicago';

export function pilotReportSlot(cron) { return REPORT_CRONS[String(cron || '').trim()] || ''; }

function keyInZone(date, zone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const get = key => parts.find(item => item.type === key)?.value || '';
  return get('year') + '-' + get('month') + '-' + get('day');
}
function priorKey(key) {
  return new Date(Date.parse(key + 'T00:00:00Z') - 86400000).toISOString().slice(0,10);
}
function shortDate(key) {
  const parts = String(key).split('-');
  return Number(parts[1]) + '/' + Number(parts[2]) + '/' + parts[0].slice(-2);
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
  WHERE (q.qbo <> 'Meeting' OR q.is_approved=1)
`;
const QBO_COLS = `
  q.id, q.qbo, q.source, q.account, q.company_name, q.email,
  q.achievement_date, q.booked_date,
  s.name AS sdr_name, s.member_id AS sdr_member_id,
  c.name AS coe_name, c.member_id AS coe_member_id
`;
function dateExpression() { return 'COALESCE(NULLIF(q.achievement_date,\'\'),q.booked_date)'; }
async function qboBetween(db, first, last) {
  return rows(db, 'SELECT ' + QBO_COLS + QBO_BASE +
    ' AND ' + dateExpression() + ' BETWEEN ? AND ? ORDER BY q.id ASC', first, last);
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
function topThree(data, type) {
  const rank = countActors(data,type).slice(0,3);
  return rank.length ? rank.map(x => actor(x.name,x.id) + ' — ' + x.n).join(' | ') : 'No QBOs';
}
function periodBounds(key) {
  const d = new Date(key + 'T00:00:00Z');
  const sunday = new Date(d.getTime() - d.getUTCDay()*86400000);
  const saturday = new Date(sunday.getTime()+6*86400000);
  return {
    weekStart: sunday.toISOString().slice(0,10),
    weekEnd: saturday.toISOString().slice(0,10),
    monthStart: key.slice(0,7)+'-01',
    monthEnd: key.slice(0,7)+'-31'
  };
}
export async function buildQboPilotMessage(db, key) {
  const b = periodBounds(key);
  const [daily, weekly, monthly] = await Promise.all([
    qboBetween(db,key,key),
    qboBetween(db,b.weekStart,b.weekEnd),
    qboBetween(db,b.monthStart,b.monthEnd)
  ]);
  const lines = ['*QBO\'s - ' + shortDate(key) + '*', ''];
  for(const [index, q] of daily.entries()) {
    lines.push((index+1) + '. *' + safeText(q.qbo) + ' for ' + safeText(q.account) +
      ' <> ' + safeText(q.company_name) + '*');
    lines.push('Via: ' + safeText(q.source) + ' SDR: ' +
      actor(q.sdr_name,q.sdr_member_id) + ' COE: ' + actor(q.coe_name,q.coe_member_id));
    lines.push('');
  }
  if (!daily.length) lines.push('No eligible QBOs found for this date.', '');
  lines.push('--------------------------------','',
    '*CHUCK\'S SHOP-FLOOR SCOREBOARD*',
    '*SDR Crew — ' + daily.length + '*', crewText(daily,'sdr'),
    '*COE Crew — ' + daily.length + '*', crewText(daily,'coe'),'',
    '*WEEKLY TOP 3 — ' + shortDate(b.weekStart) + '–' + shortDate(b.weekEnd) +
    ' (Total QBOs — ' + weekly.length + ')*',
    '*SDR:* ' + topThree(weekly,'sdr'),
    '*COE:* ' + topThree(weekly,'coe'), '',
    '*MONTHLY TOP 3 — ' + longDate(b.monthStart).split(' ')[0] +
    ' (Total QBOs — ' + monthly.length + ')*',
    '*SDR:* ' + topThree(monthly,'sdr'),
    '*COE:* ' + topThree(monthly,'coe'),'',
    '_Pilot / D1 snapshot — parallel verification; Power Automate remains authoritative._'
  );
  return lines.join('\n');
}

const MEETING_SQL = `
  SELECT q.id, q.account, q.company_name, q.actual_date,
         q.meeting_datetime_ct, q.meeting_datetime_ist,
         q.verdict, q.event, q.canonical_status,
         s.name AS sdr_name
  FROM qbo_records q
  LEFT JOIN org_people s ON lower(trim(s.email))=lower(trim(q.email)) AND s.active=1
  WHERE q.qbo='Meeting' AND q.is_approved=1 AND q.actual_date=?
  ORDER BY COALESCE(q.meeting_datetime_ct,''), q.id
`;
function status(row) {
  const verdict = String(row.verdict || '').trim();
  if (verdict && !['NA','N/A','Pending','Not Updated'].includes(verdict)) return verdict;
  return '';
}
export async function buildMeetingPilotMessage(db, key, mode) {
  const data = await rows(db, MEETING_SQL, key);
  const done = data.filter(row => status(row));
  const pending = data.filter(row => !status(row));
  const lines = ['*Today\'s Meetings - ' + longDate(key) + ' (CT)*',
    '*Total approved meetings: ' + data.length + '*', '',
    '*1. Meeting Status Updates ('+done.length+')*'];
  if (!done.length) lines.push('No meeting verdicts updated yet.');
  done.forEach((row,i) => {
    const times = '*' + formatTime(row.meeting_datetime_ct) + ' CT*';
    const additional = mode === 'meetings'
      ? ' / ' + formatTime(row.meeting_datetime_ist) + ' IST - SDR: ' + safeText(row.sdr_name)
      : '';
    lines.push((i+1) + '. [' + row.id + '] ' + safeText(row.account) + ' <> ' +
      safeText(row.company_name) + ' - ' + times + additional + ' - ' + status(row));
  });
  lines.push('', '*2. Verdict Updates Pending ('+pending.length+')*');
  if(pending.length) lines.push('The following meetings still need a Verdict update:');
  else lines.push('No pending verdict updates.');
  pending.forEach((row,i)=>{
    const times = '*' + formatTime(row.meeting_datetime_ct) + ' CT*';
    const extra = mode === 'meetings'
      ? ' / ' + formatTime(row.meeting_datetime_ist) + ' IST - SDR: ' + safeText(row.sdr_name)
      : '';
    const event = row.event && String(row.event).trim() ? ' (Event: ' + safeText(row.event) + ')' : '';
    lines.push((i+1) + '. [' + row.id + '] ' + safeText(row.account) + ' <> ' +
      safeText(row.company_name) + ' - ' + times + extra + ' - Verdict not updated' + event);
  });
  lines.push('', '_Pilot / D1 snapshot — parallel verification; no source records modified._');
  return lines.join('\n');
}

export async function runScheduledPilotReport(event, env, deps={}) {
  const type=pilotReportSlot(event?.cron);
  if (!type) return {status:'outside-report-window'};
  if (String(env?.CHUCK_REPORT_PILOT_ENABLED||'').toLowerCase() !== 'true') {
    return {status:'disabled',type};
  }
  const target=String(env?.CHUCK_REPORT_PILOT_CHANNEL_ID||'');
  if (target !== DESTINATION) throw new Error('Report pilot destination does not match approved bridge channel');
  if (!env?.SLACK_BOT_TOKEN) throw new Error('Slack bot token missing');
  const date = new Date(Number(event?.scheduledTime));
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid scheduled time');
  const key = type==='qbo' ? priorKey(keyInZone(date,TZ_IST)) : keyInZone(date,TZ_CT);
  const unique = type + ':' + key;
  const db=getDb(env);
  const claim=await db.prepare(
    "INSERT OR IGNORE INTO chuck_report_pilot_runs (report_key, report_type, business_date, status, created_at_utc) VALUES (?,?,?,'claim',?)"
  ).bind(unique,type,key,new Date().toISOString()).run();
  if (!claim?.meta?.changes) return {status:'duplicate',type,date:key};
  try {
    const message = type==='qbo' ? await buildQboPilotMessage(db,key)
      : await buildMeetingPilotMessage(db,key,type);
    // A durable 'posting' state protects against ambiguous Slack success/retry duplication.
    await db.prepare("UPDATE chuck_report_pilot_runs SET status='posting' WHERE report_key=? AND status='claim'").bind(unique).run();
    const post=deps.post || postSlackMessage;
    const slack=await post(env.SLACK_BOT_TOKEN,DESTINATION,message);
    await db.prepare(
      "UPDATE chuck_report_pilot_runs SET status='posted', slack_ts=?, posted_at_utc=? WHERE report_key=?"
    ).bind(String(slack.ts||''),new Date().toISOString(),unique).run();
    console.log(JSON.stringify({event:'chuck_report_pilot',type,business_date:key,channel:DESTINATION,status:'posted'}));
    return {status:'posted',type,date:key,slackTs:slack.ts};
  } catch(error) {
    await db.prepare("UPDATE chuck_report_pilot_runs SET status='failed', error_message=? WHERE report_key=? AND status IN ('claim','posting')")
      .bind(String(error?.message||error).slice(0,240),unique).run().catch(()=>{});
    console.error('CHUCK report pilot failed', {type,date:key,reason:String(error?.message||error).slice(0,200)});
    throw error;
  }
}
