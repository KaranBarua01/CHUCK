// Daily Viktor report is unverified Slack-reported RSVP evidence, NOT attendance,
// call confirmation, approval, cancellation, or authority to move a meeting.
import {calculateQboMeetingTime} from './meetingTime.js';
import {slackMessageUtc,syncMode} from './viktorSyncContract.js';
const BOT='B0BVAHNA1C7', USER='U0C0FJBDRGC';
const HEAD=/^\*?Today['’]s meetings:\s*who has accepted,\s*(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{1,2})\/(\d{1,2})\*?\s*\((\d{1,2}) meetings?\)\*?$/i;
const MAX_ROWS=40;
const clean=v=>String(v??'').trim();
const decode=v=>clean(v).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
const lower=v=>clean(v).toLowerCase();
const norm=v=>lower(v).replace(/[^a-z0-9]+/g,' ').trim();
const company=v=>norm(v).replace(/\b2\b/g,'two').replace(/\b(?:incorporated|inc|corporation|corp|llc|ltd|limited|co)\b/g,' ').replace(/\s+/g,' ').trim();
// These are explicitly observed calendar labels for existing canonical clients,
// not fuzzy aliases and never used to change client identity or master fields.
const reportAliases=Object.freeze({
 'mamco precision molding':'mamco','mamco precision moldings':'mamco',
 'sigma corporation':'sigma','vanderhulst associates':'vanderhulst',
 'intrawest':'intrawest machine and fabricating',
 'astro machine tool works':'astro machine tool works llc'
});
const flat=x=>{
 if(!x||typeof x!=='object')return '';
 if(x.type==='emoji')return ':'+clean(x.name)+':';
 if(typeof x.text==='string')return x.text;
 if(x.text&&typeof x.text==='object')return flat(x.text);
 if(Array.isArray(x.elements))return x.elements.map(flat).join('');
 return '';
};
function tableBlocks(event){
 const blocks=[...(Array.isArray(event.blocks)?event.blocks:[]),...(Array.isArray(event.attachments)?event.attachments.flatMap(a=>Array.isArray(a.blocks)?a.blocks:[]):[])];
 return blocks;
}
function header(event){
 const lines=[...String(event.text||'').split(/\r?\n/),...tableBlocks(event).filter(b=>b.type!=='table').flatMap(b=>flat(b).split(/\r?\n/))];
 return lines.map(decode).find(l=>HEAD.test(l))||'';
}
export function isViktorDailyRsvp(event,env){
 if(!event||!['message','app_mention'].includes(event.type)||event.channel!==env?.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID||!event.channel||
  (event.subtype&&event.subtype!=='bot_message')||(event.user&&event.user!==USER)||(event.bot_id&&event.bot_id!==BOT)||
  (event.user!==USER&&event.bot_id!==BOT))return false;
 return Boolean(header(event));
}
const statuses={white_check_mark:'ACCEPTED',hourglass_flowing_sand:'NO_RSVP',hourglass:'NO_RSVP',x:'DECLINED',negative_squared_cross_mark:'DECLINED',question:'UNKNOWN',grey_question:'UNKNOWN',heavy_minus_sign:'UNKNOWN',warning:'TENTATIVE','✅':'ACCEPTED','⏳':'NO_RSVP','⌛':'NO_RSVP','❌':'DECLINED','❓':'UNKNOWN','⚠':'TENTATIVE','⚠️':'TENTATIVE'};
function side(value){
 const raw=decode(value);
 if(/^(?:our avatar only|none|n\/a|unknown|—|-|no attendees)$/i.test(raw))return {status:'UNKNOWN',participants:[],raw};
 const by=new Map();let status='';
 for(const segment of raw.split(',')){
  const v=clean(segment);
  const m=/^(?::([a-z_]+):|([✅⏳⌛❌❓⚠]\uFE0F?))\s*(.*)$/u.exec(v);
  let name=v;
  if(m){status=statuses[m[1]||m[2]]||'';name=clean(m[3]);}
  name=name.replace(/^<mailto:([^>|]+)(?:\|[^>]+)?>$/i,'$1');
  if(!status||!name||name.length>254||!/^[a-z0-9._%+@-]+$/i.test(name))return null;
  const key=lower(name);if(!by.has(key))by.set(key,new Set());by.get(key).add(status);
 }
 if(!by.size||by.size>40)return null;
 const participants=[...by].map(([attendee,values])=>({attendee,states:[...values].sort(),status:values.size===1?[...values][0]:'CONFLICT'}));
 const kinds=new Set(participants.map(p=>p.status));
 return {status:kinds.has('CONFLICT')?'CONFLICT':kinds.size===1?[...kinds][0]:'MIXED',participants,raw};
}
function cells(event){
 const lines=String(event.text||'').split(/\r?\n/).map(decode).filter(l=>l.startsWith('|')&&l.endsWith('|'));
 if(lines.length)return lines.map(l=>l.slice(1,-1).split('|').map(clean)).filter(a=>!a.every(c=>/^:?-{3,}:?$/.test(c)));
 const blocks=tableBlocks(event).filter(b=>b.type==='table');
 if(blocks.length!==1||!Array.isArray(blocks[0].rows))return null;
 return blocks[0].rows.map(r=>Array.isArray(r)?r.map(c=>decode(flat(c))):[]);
}
export function parseViktorDailyRsvp(event,env){
 if(!isViktorDailyRsvp(event,env))return null;
 const observed=slackMessageUtc(event.ts),m=HEAD.exec(header(event));
 if(!observed||!m||Date.parse(observed)>Date.now()+300000)return null;
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short'}).formatToParts(new Date(observed)).map(p=>[p.type,p.value]));
 if(Number(parts.month)!==Number(m[2])||Number(parts.day)!==Number(m[3])||lower(parts.weekday)!==lower(m[1]))return null;
 const date=parts.year+'-'+parts.month+'-'+parts.day,count=Number(m[4]);
 if(count<1||count>MAX_ROWS)return null;
 const table=cells(event);
 if(!table||table.length!==count+1||table[0].map(norm).join('|')!=='time ct|meeting|atl|client side|prospect side')return null;
 const rows=[];
 for(const [index,c] of table.slice(1).entries()){
  if(c.length!==5||c.some(v=>v.length>3000))return null;
  const pair=c[1].split(/\s*<>\s*/);
  if(pair.length!==2||pair.some(x=>!clean(x)||x.length>250)||!c[2]||c[2].length>100)return null;
  let slot;try{slot=calculateQboMeetingTime(date,c[0],'America/Chicago').utc_iso;}catch{return null}
  const client=side(c[3]),prospect=side(c[4]);
  if(!client||!prospect)return null;
  rows.push({index:index+1,date,slot,client:clean(pair[0]),prospect_company:clean(pair[1]),atl:c[2],client_rsvp:client,prospect_rsvp:prospect});
 }
 return {channel:event.channel,ts:event.ts,observed_at_utc:observed,date,source_ref:'https://insidejob-ai.slack.com/archives/'+event.channel+'/p'+event.ts.replace('.',''),rows};
}
function rowSlot(r){try{return calculateQboMeetingTime(r.actual_date,r.meeting_time,r.time_zone).utc_iso}catch{return null}}
function clientMatches(r,label){
 const wanted=norm(label),mapped=reportAliases[wanted]||wanted;
 let aliases=[];try{aliases=JSON.parse(r.aliases_json||'[]')}catch{}
 const known=[r.account,r.client_account,r.client_name,...aliases].map(norm).filter(Boolean);
 return known.includes(wanted)||known.includes(mapped);
}
function emailMatch(r,p){
 const email=lower(r.prospect_email);
 if(!/^[^@\s]+@[^@\s]+$/.test(email))return false;
 return p.attendee.includes('@')?p.attendee===email:p.attendee===email.split('@')[0];
}
export function matchViktorDailyRsvp(row,candidates){
 const possible=candidates.filter(r=>clientMatches(r,row.client)&&rowSlot(r)===row.slot);
 if(!possible.length)return {ok:false,reason:'no-client-slot-match'};
 const byIdentity=possible.filter(r=>row.prospect_rsvp.participants.some(p=>emailMatch(r,p)));
 if(byIdentity.length!==1)return {ok:false,reason:byIdentity.length?'ambiguous-prospect':'prospect-not-matched',candidateIds:possible.map(r=>r.id)};
 const target=byIdentity[0],email=lower(target.prospect_email),domain=email.split('@')[1]?.split('.')[0]||'';
 // Username alone is not a full identity proof: require the exact client+slot
 // AND a corroborating company label or booked email domain.
 const nameMatches=company(target.company_name)===company(row.prospect_company);
 const domainMatches=company(row.prospect_company).replace(/\s/g,'')===company(domain).replace(/\s/g,'')&&Boolean(domain);
 const fullEmail=row.prospect_rsvp.participants.some(p=>p.attendee===email);
 if(!nameMatches&&!domainMatches&&!fullEmail)return {ok:false,reason:'company-not-corroborated',candidateIds:[target.id]};
 if(Number(target.is_approved)!==1||target.approval_status!=='APPROVED'||target.qbo_type!=='Meeting'||Number(target.is_cancelled)===1||
  [target.verdict,target.canonical_status].some(v=>/^(declined|cancelled|canceled|show|no show|completed)$/i.test(clean(v)))||target.pm_update_date_utc)
  return {ok:false,reason:'meeting-not-open-approved',candidateIds:[target.id]};
 return {ok:true,target,basis:fullEmail?'client+email+current-slot':nameMatches?'client+username+company+current-slot':'client+username+email-domain+current-slot'};
}
export function dailyRsvpEventId(report,row){return 'viktor-daily-rsvp:'+report.channel+':'+report.ts+':'+row.index;}
export function buildViktorDailySnapshot(report,row,match,recordedAt){
 return {event_id:dailyRsvpEventId(report,row),event_type:'VIKTOR_RSVP_SNAPSHOT',source_system:'VIKTOR',source:'SLACK',observation_basis:'SLACK_REPORTED',
  actor_member_id:USER,response_id:match.target.id,happened_at_utc:report.observed_at_utc,observed_at_utc:report.observed_at_utc,recorded_at_utc:recordedAt,
  schedule_key:row.slot,source_ref:report.source_ref,match_basis:match.basis,client:row.client,prospect_company:row.prospect_company,atl:row.atl,
  client_rsvp:row.client_rsvp,prospect_rsvp:row.prospect_rsvp};
}
export function mergeViktorDailySnapshot(target,snapshot){
 const events=JSON.parse(target.journey_events_json||'[]');
 if(!Array.isArray(events))throw Error('Invalid RSVP journey');
 if(events.some(x=>x?.data?.event_id===snapshot.event_id))return {duplicate:true};
 const prior=JSON.parse(target.invitation_state_json||'{}');
 if(!prior||typeof prior!=='object'||Array.isArray(prior))throw Error('Invalid invitation state');
 const state=prior.schedule_key===snapshot.schedule_key?prior:{schedule_key:snapshot.schedule_key};
 const last=state.latest_rsvp_snapshot;
 if(!last||String(last.observed_at_utc)<snapshot.observed_at_utc)state.latest_rsvp_snapshot=snapshot;
 return {events:[...events,{origin:'CHUCK_RUNTIME',data:snapshot}],state};
}
const candidateSql="SELECT q.id,q.client_id,q.account,q.company_name,q.prospect_email,q.actual_date,q.meeting_time,q.time_zone,q.meeting_datetime_ct,q.updated_at,q.is_approved,q.is_cancelled,q.verdict,q.canonical_status,a.qbo_type,a.approval_status,a.pm_update_date_utc,a.version,a.journey_events_json,a.invitation_state_json,c.account_key client_account,c.display_name client_name,(SELECT json_group_array(v.normalized_alias) FROM client_verified_aliases v WHERE v.client_id=q.client_id) aliases_json FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id LEFT JOIN client_registry c ON c.client_id=q.client_id WHERE q.qbo='Meeting' AND q.record_type='Meeting' AND SUBSTR(COALESCE(NULLIF(q.meeting_datetime_ct,''),q.actual_date),1,10)=? AND NOT EXISTS(SELECT 1 FROM qbo_admin_archives ar WHERE ar.record_id=q.id AND ar.restored_at IS NULL) AND LOWER(TRIM(COALESCE(q.account,'')))<>'test manufacturing' AND LOWER(TRIM(COALESCE(q.company_name,'')))<>'test' AND NOT(COALESCE(q.refresh_run_id,'')='CHUCK_SLACK' AND COALESCE(q.workflow_source_channel_id,'')='C0CGFMA9E4E') LIMIT 501";
const changed=r=>Number(r?.meta?.changes??r?.changes??0);
export async function ingestViktorDailyRsvp(db,report,{dryRun=false,now=new Date().toISOString()}={}){
 const candidates=(await db.prepare(candidateSql).bind(report.date).all()).results||[];
 if(candidates.length>500)throw Error('RSVP candidate limit exceeded');
 const matches=report.rows.map(row=>({row,match:matchViktorDailyRsvp(row,candidates)}));
 const counts=new Map();
 for(const x of matches)if(x.match.ok)counts.set(x.match.target.id,(counts.get(x.match.target.id)||0)+1);
 for(const x of matches)if(x.match.ok&&counts.get(x.match.target.id)>1)x.match={ok:false,reason:'duplicate-meeting-in-report',candidateIds:[x.match.target.id]};
 const items=matches.map(({row,match})=>({row,match,id:dailyRsvpEventId(report,row),payload:JSON.stringify({kind:'DAILY_RSVP',source_ref:report.source_ref,observed_at_utc:report.observed_at_utc,row})}));
 const result=items.map(x=>({index:x.row.index,id:x.match.ok?x.match.target.id:null,candidateIds:x.match.candidateIds||[],reason:x.match.ok?'rsvp-snapshot-stored':x.match.reason,client:x.row.client_rsvp.status,prospect:x.row.prospect_rsvp.status}));
 if(dryRun)return result;
 await db.batch(items.map(x=>db.prepare("INSERT INTO viktor_sync_inbox(event_id,payload_json,claimed_response_id,status,reason,channel_id,message_ts,observed_at_utc,created_at_utc,updated_at_utc) VALUES(?,?,NULL,'pending','daily-rsvp-awaiting-validation',?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING").bind(x.id,x.payload,report.channel,report.ts,report.observed_at_utc,now,now)));
 const inbox=(await db.prepare("SELECT event_id,payload_json,status,reason,claimed_response_id FROM viktor_sync_inbox WHERE event_id IN ("+items.map(()=>'?').join(',')+")").bind(...items.map(x=>x.id)).all()).results||[];
 let pending=false;
 const statements=[],checks=[];
 for(const [i,x] of items.entries()){
  const prior=inbox.find(v=>v.event_id===x.id);
  if(!prior||prior.payload_json!==x.payload){result[i].reason='event-id-conflict';continue;}
  if(prior.status!=='pending'){result[i].reason=prior.reason;result[i].id=prior.claimed_response_id;result[i].duplicate=true;continue;}
  if(!x.match.ok){
   const reason=x.match.reason+(x.match.candidateIds?.length?':'+x.match.candidateIds.join(','):'');
   checks.push({i,at:statements.length});
   statements.push(db.prepare("UPDATE viktor_sync_inbox SET status='unresolved',reason=?,updated_at_utc=? WHERE event_id=? AND status='pending' AND payload_json=?").bind(reason,now,x.id,x.payload));
   continue;
  }
  const target=x.match.target,snapshot=buildViktorDailySnapshot(report,x.row,x.match,now),merged=mergeViktorDailySnapshot(target,snapshot);
  if(merged.duplicate){
   checks.push({i,at:statements.length});
   statements.push(db.prepare("UPDATE viktor_sync_inbox SET status='stored',reason='rsvp-snapshot-stored',claimed_response_id=?,updated_at_utc=? WHERE event_id=? AND status='pending' AND payload_json=? AND EXISTS(SELECT 1 FROM qbo_activity a,json_each(a.journey_events_json) j WHERE a.response_id=? AND json_extract(j.value,'$.data.event_id')=?)").bind(target.id,now,x.id,x.payload,target.id,x.id));
   continue;
  }
  statements.push(db.prepare("UPDATE qbo_activity SET journey_events_json=?,invitation_state_json=?,external_sync_at_utc=?,updated_at_utc=?,version=version+1 WHERE response_id=? AND version=? AND approval_status='APPROVED' AND qbo_type='Meeting' AND pm_update_date_utc IS NULL AND EXISTS(SELECT 1 FROM viktor_sync_inbox v WHERE v.event_id=? AND v.status='pending' AND v.payload_json=?) AND EXISTS(SELECT 1 FROM qbo_records q WHERE q.id=qbo_activity.response_id AND q.updated_at IS ? AND q.actual_date IS ? AND q.meeting_time IS ? AND q.time_zone IS ? AND q.meeting_datetime_ct IS ? AND q.client_id IS ? AND q.prospect_email IS ? AND q.is_approved=1 AND COALESCE(q.is_cancelled,0)=0 AND NOT EXISTS(SELECT 1 FROM qbo_admin_archives ar WHERE ar.record_id=q.id AND ar.restored_at IS NULL))").bind(JSON.stringify(merged.events),JSON.stringify(merged.state),now,now,target.id,target.version,x.id,x.payload,target.updated_at,target.actual_date,target.meeting_time,target.time_zone,target.meeting_datetime_ct,target.client_id,target.prospect_email));
  checks.push({i,at:statements.length});
  statements.push(db.prepare("UPDATE viktor_sync_inbox SET status='stored',reason='rsvp-snapshot-stored',claimed_response_id=?,updated_at_utc=? WHERE event_id=? AND status='pending' AND payload_json=? AND changes()=1").bind(target.id,now,x.id,x.payload));
 }
 if(statements.length){
  const written=await db.batch(statements);
  for(const c of checks)if(changed(written[c.at])!==1){result[c.i].reason='concurrent-change-retry';pending=true;}
 }
 if(pending)throw Error('Concurrent daily RSVP observation; retry delivery');
 return result;
}
export async function handleViktorDailyRsvp(event,env){
 if(!isViktorDailyRsvp(event,env))return false;
 const mode=syncMode(env);
 if(mode==='off')return true;
 const report=parseViktorDailyRsvp(event,env);
 if(!report){console.warn('Viktor daily RSVP: malformed or unsupported report');return true;}
 const result=await ingestViktorDailyRsvp(env.CHUCK_DATA_DB,report,{dryRun:mode!=='live'});
 console.info('Viktor daily RSVP',JSON.stringify({date:report.date,count:report.rows.length,mode,rows:result.map(r=>({index:r.index,id:r.id,reason:r.reason}))}));
 return true;
}
