// OPS reporting only. One row per Response ID, with time-scoped attendance evidence.
import {calculateQboMeetingTime} from '../features/qbo-intake/meetingTime.js';
import {opsBusinessDate} from '../infrastructure/dailyOpsThreads.js';
import {compareSdrViktor} from '../features/qbo-intake/viktorSyncContract.js';
import {meetingAttendanceVerdict,NEEDS_RESCHEDULING_LABEL} from '../features/qbo-intake/meetingOutcomeRule.js';

const clean=x=>String(x??'').trim();
const dateOf=x=>/^\d{4}-\d{2}-\d{2}/.test(clean(x))?clean(x).slice(0,10):'';
const ctDay=x=>Number.isFinite(Date.parse(x||''))?opsBusinessDate(x):'';
const safe=x=>(clean(x)||'Not provided').replace(/[\r\n\t|]+/g,' ').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/[*_~\x60]/g,'');
const json=(x,fallback)=>{try{return typeof x==='string'?JSON.parse(x):x??fallback;}catch{return fallback;}};
const currentDay=r=>dateOf(r.meeting_datetime_ct)||dateOf(r.actual_date);
const norm=x=>clean(x).toLowerCase().replace(/[-_]+/g,' ').replace(/\s+/g,' ');
const yes=x=>x===true||x===1||x==='1'||norm(x)==='yes';
const no=x=>x===false||x===0||x==='0'||norm(x)==='no';
const label=d=>d?new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(new Date(d+'T12:00:00Z')):'date unavailable';
const time=x=>{const m=clean(x).match(/(?:T|\s)(\d{2}):(\d{2})/);return m?(Number(m[1])%12||12)+':'+m[2]+' '+(Number(m[1])<12?'AM':'PM')+' CT':'Time unavailable';};
const rating=x=>Number.isInteger(Number(x))&&Number(x)>=1&&Number(x)<=10?Number(x):null;
function snapshotDay(s){
 if(!s)return '';
 if(dateOf(s.ct))return dateOf(s.ct);
 if(s.date&&s.time&&s.timezone)try{return dateOf(calculateQboMeetingTime(s.date,s.time,s.timezone).meeting_datetime_ct);}catch{}
 // Legacy QFR dates are the stored report date where no verified CT time exists.
 return dateOf(s.date);
}
function masterStatus(r){
 const verdict=norm(r.verdict),event=norm(r.event),status=norm(r.canonical_status);
 if(Number(r.is_cancelled)===1||[verdict,event,status].some(x=>['cancelled','canceled'].includes(x)))return 'Cancelled';
 if([verdict,event,status].includes('declined'))return 'Declined';
 if(Number(r.is_show)===1||['show','showed','attended','completed'].includes(verdict))return 'Show';
 if(Number(r.is_no_show)===1||['no show','no showed'].includes(verdict))return 'No Show';
 return '';
}
function eventStatus(e){
 if((yes(e.prospect_showed)||no(e.prospect_showed))&&(yes(e.client_showed)||no(e.client_showed)))
   return meetingAttendanceVerdict(yes(e.prospect_showed),yes(e.client_showed));
 const v=norm(e.verdict);
 return v==='show'?'Show':v==='no show'?'No Show':'';
}
// Old migrated intake events nest the original payload in details_json;
// QFR outcomes have explicit schedule snapshots, not the mutable master date.
export function meetingEvidence(row,cutoff){
 const entries=json(row.journey_events_json,[]);
 const seen=new Set(),moves=[],outcomes=[];
 for(const entry of Array.isArray(entries)?entries:[]){
  const original=entry?.data;
  if(!original)continue;
  const e=entry.origin==='qbo_intake_events'?{...json(original.details_json,{}),...original}:original;
  const stamp=e.happened_at_utc||e.recorded_at_utc||e.happened_at||e.observed_at_utc;
  const at=Date.parse(stamp||'');
  if(!Number.isFinite(at)||at>cutoff)continue;
  const id=clean(e.event_id);
  if(id&&seen.has(id))continue;
  if(id)seen.add(id);
  if(['RESCHEDULED','QFR_SCHEDULE_OBSERVED'].includes(e.event_type)&&e.old&&e.new){
    const oldDay=snapshotDay(e.old),newDay=snapshotDay(e.new);
    if(oldDay&&newDay)moves.push({id,at,day:ctDay(stamp),oldDay,newDay,
      old:e.old,new:e.new,observed:e.event_type==='QFR_SCHEDULE_OBSERVED'});
  }
  if(['OPS_MEETING_OUTCOME','OPS_QFR_OUTCOME'].includes(e.event_type)||entry.origin==='meeting_outcome_ledger'){
    const day=snapshotDay(e.meeting||{date:e.meeting_date_snapshot,time:e.meeting_time_snapshot,timezone:e.time_zone_snapshot});
    const status=eventStatus(e);
    if(day&&status)outcomes.push({id,attempt:clean(e.attempt_key)||id,day,at,recordedDay:ctDay(stamp),
      status,rating:rating(e.rating??e.ops_rating),needsRescheduling:status==='Show'&&yes(e.prospect_showed)&&no(e.client_showed)});
  }
 }
 moves.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
 outcomes.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
 // Corrections supersede only the same attempt, never another scheduled attempt.
 const byAttempt=new Map();
 for(const o of outcomes)byAttempt.set(o.day+'|'+o.attempt,o);
 return {moves,outcomes:[...byAttempt.values()].sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id))};
}
const currentScheduleMatches=(r,m)=>m.newDay===currentDay(r)&&
 (!m.new.ct||!r.meeting_datetime_ct||clean(m.new.ct).slice(0,16)===clean(r.meeting_datetime_ct).slice(0,16));
function scheduleAnnotation(row,evidence,day){
 const m=evidence.moves.filter(m=>m.newDay===day&&currentScheduleMatches(row,m)).at(-1);
 if(m){
   if(m.oldDay===day){
     const incoming=evidence.moves.filter(x=>x.at<=m.at&&x.newDay===day&&x.oldDay!==day).at(-1);
     if(incoming)return {kind:'rescheduled',text:'Rescheduled from '+label(incoming.oldDay)+(incoming.observed?' (QFR observed)':'')+'; time changed'};
     return {kind:'changed',text:'Time changed (same date)'};
   }
   return {kind:'rescheduled',text:'Rescheduled from '+label(m.oldDay)+(m.observed?' (QFR observed)':'')};
 }
 if(Number(row.is_rescheduled)===1||norm(row.event)==='rescheduled'||norm(row.verdict)==='rescheduled')
   return {kind:'rescheduled',text:'Rescheduled for today (previous date unavailable)'};
 return {kind:'regular',text:''};
}
// External observations are displayed separately; never classify attendance or count
// a reschedule request as an actual replacement booking.
function viktorAnnotation(row,day,cutoff){
 if(currentDay(row)!==day)return '';
 let key;try{key=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone).utc_iso;}catch{return '';}
 const entries=json(row.journey_events_json,[]);
 const events=(Array.isArray(entries)?entries:[]).filter(x=>x?.data?.schedule_key===key&&Number.isFinite(Date.parse(x.data.happened_at_utc))&&Date.parse(x.data.happened_at_utc)<=cutoff);
 const vk=events.map(x=>x.data).filter(e=>e.event_type==='VIKTOR_MEETING_UPDATE'&&e.source_system==='VIKTOR'&&e.actor_member_id==='U0C0FJBDRGC');
 const corrected=new Set(vk.filter(e=>e.category==='VERIFICATION'&&['CORRECTED','RESOLVED'].includes(e.status)).map(e=>e.correction_event_id));
 const current=vk.filter(e=>!corrected.has(e.external_event_id));
 const last=list=>list.sort((a,b)=>Date.parse(b.happened_at_utc)-Date.parse(a.happened_at_utc)||clean(b.event_id).localeCompare(clean(a.event_id)))[0];
 const daily=last(events.map(x=>x.data).filter(e=>e.event_type==='VIKTOR_RSVP_SNAPSHOT'&&e.source_system==='VIKTOR'&&e.actor_member_id==='U0C0FJBDRGC'));
 const meeting=last(current.filter(e=>e.category==='MEETING'&&e.status!=='LINK_UPDATED'));
 const verification=last(current.filter(e=>e.category==='VERIFICATION'));
 const discrepancy=compareSdrViktor(events,key);
 const resolved=discrepancy&&events.some(x=>x.data.event_type==='VIKTOR_SDR_DISCREPANCY_RESOLVED'&&x.data.conflict_key===discrepancy.key);
 const labels=[];
 if(discrepancy&&!resolved)labels.push('Viktor/SDR discrepancy — verify');
 else if(verification&&['CONFLICT','UNVERIFIED'].includes(verification.status))labels.push('Viktor: verification needed');
 const cancelled=masterStatus(row)==='Cancelled';
 if(meeting){
  if(meeting.status==='RESCHEDULE_REQUESTED')labels.push('Viktor: rebooking requested (not rescheduled)');
  if(['CANCEL_REQUESTED','CANCELLED','CANNOT_ATTEND'].includes(meeting.status)&&!(cancelled&&meeting.status==='CANCELLED'))labels.push('Viktor: '+norm(meeting.status)+' — verify master status');
  if(meeting.status==='RESCHEDULED')labels.push('Viktor: new slot reported — verify master schedule');
  if(meeting.status==='CONFIRMED')labels.push('Viktor: confirmation reported');
 }
 // Keep the latest RSVP independently for each side. An RSVP is not an
 // attendance result, and an email reply is not proof of a new booking.
 for(const party of ['PROSPECT','CLIENT']){
  const invitation=last(current.filter(e=>e.category==='INVITATION'&&[party,'BOTH'].includes(e.party)));
  const snapshotStatus=daily?.[party==='CLIENT'?'client_rsvp':'prospect_rsvp']?.status;
  if(snapshotStatus&&(!invitation||Date.parse(daily.happened_at_utc)>Date.parse(invitation.happened_at_utc)))labels.push('Viktor: '+norm(party)+' RSVP '+norm(snapshotStatus)+' (daily report)');
  else if(invitation)labels.push('Viktor: '+norm(party)+' RSVP '+norm(invitation.status));
  const communication=last(current.filter(e=>e.category==='COMMUNICATION'&&['SENT','REPLY_RECEIVED','SKIPPED','FAILED','HELD'].includes(e.status)&&[party,'BOTH'].includes(e.party||'PROSPECT')));
  if(!communication)continue;
  const side=party==='CLIENT'?'client ':'';
  const after=x=>x&&Date.parse(x.happened_at_utc)>=Date.parse(communication.happened_at_utc);
  if(communication.status==='SENT'){
   const waiting=!cancelled&&!after(invitation)&&!after(meeting);
   labels.push('Viktor: '+side+'follow-up sent'+(waiting?' — awaiting reply':''));
  }else if(communication.status==='REPLY_RECEIVED'){
   const confirmed=after(meeting)&&['CONFIRMED','RESCHEDULED'].includes(meeting.status)||after(invitation)&&invitation.status==='ACCEPTED';
   labels.push('Viktor: '+side+'reply received'+(!cancelled&&!confirmed?' — replacement not verified':''));
  }else if(communication.status==='SKIPPED')labels.push('Viktor: '+side+'follow-up skipped');
  else if(communication.status==='FAILED')labels.push('Viktor: '+side+'follow-up failed — review');
  else labels.push('Viktor: '+side+'follow-up held');
 }
 return [...new Set(labels)].join(' | ');
}
const base=r=>'\x60'+safe(r.id)+'\x60 | '+safe(r.account)+' | '+safe(r.company_name);
const approval=r=>Number(r.is_approved)===1?'':' | Not approved';
// Report only explicitly approved, consistent meeting records. Approval is
// independent of meeting outcomes (including Pending, Declined, Cancelled).
export const approvedMeetingReportSql="lower(trim(coalesce(q.approved,'')))='yes' AND q.is_approved=1 AND a.approval_status='APPROVED'";
const approvedForEod=r=>clean(r.approved).toLowerCase()==='yes'&&Number(r.is_approved)===1&&r.approval_status==='APPROVED';
const icons={Declined:'↘️',Show:'✅','No Show':'❌',Rescheduled:'📅',Cancelled:'🚫',Pending:'⏳',Upcoming:'🕒'};
const outcomeOrder=['Pending','Show','No Show','Rescheduled','Declined','Cancelled','Upcoming'];
// EOD presentation only. Keep full names and response IDs for traceability;
// avoid repeating a section's outcome or per-row warning icons.
const pmName=r=>clean(r.assigned_pm_member_id)?(clean(r.assigned_pm_name)?safe(r.assigned_pm_name):'Name unavailable'):'Unassigned';
const eodBase=r=>'\x60'+safe(r.id)+'\x60 '+safe(r.account)+' × '+safe(r.company_name);
const pmLabel=r=>'PM: '+pmName(r);
const isExternalDetail=x=>/^Viktor(?:\/SDR discrepancy|: )/.test(x);
function compactContext(details){
 return details.flatMap(d=>d.split(' | ')).map(d=>{
  const s=d.replace(/^Viktor: /,'');
  return s.charAt(0).toUpperCase()+s.slice(1);
 }).join(' · ');
}
function formatEodRow(x){
 const regular=x.details.filter(d=>!isExternalDetail(d)).map(d=>d
  .replace(/^Time changed \(same date\) · /,'Time changed to ')
  .replace(/^Rescheduled for /,x.status==='Rescheduled'?'New: ':'Rescheduled for '));
 const parts=[eodBase(x.row),...regular];
 if(Number(x.row.is_approved)!==1)parts.push('Not approved');
 parts.push(pmLabel(x.row));
 const context=compactContext(x.details.filter(isExternalDetail));
 return parts.join(' · ')+(context?'\n    ↳ '+context:'');
}
export function classifyMeetingDay(row,day,cutoff,evidence=meetingEvidence(row,cutoff)){
 const current=currentDay(row),sod=Boolean(row.sod_id);
 const moves=evidence.moves.filter(m=>m.day===day);
 const touched=moves.some(m=>m.oldDay===day||m.newDay===day);
 const attempts=evidence.outcomes.filter(o=>o.day===day);
 if(!sod&&current!==day&&!touched&&!attempts.length)return null;
 const attendance=attempts.at(-1);
 // A saved PM outcome for this business date beats a later schedule or a stale QFR verdict.
 let status=attendance?.status;
 let pmRating=attendance?.rating;
 const departed=current&&current!==day;
 const exitMove=moves.filter(m=>m.oldDay===day&&m.newDay!==day).at(-1);
 // The QFR refresh records an old schedule snapshot. Only a dated old verdict
 // actually associated with today's schedule can serve as fallback evidence.
 if(!status&&departed&&exitMove?.observed){
   const old=masterStatus(exitMove.old);
   if(['Show','No Show','Declined','Cancelled'].includes(old))status=old;
 }
 if(!status&&current===day)status=masterStatus(row);
 if(!status&&!current&&sod&&['Cancelled','Declined'].includes(masterStatus(row)))status=masterStatus(row);
 if(!status&&departed)status='Rescheduled';
 if(!status&&current===day&&row.meeting_datetime_ct){
   // CT local timestamps are converted in their own timezone, not as UTC.
   const m=clean(row.meeting_datetime_ct).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
   if(m)try{if(calculateQboMeetingTime(m[1],m[2]+':'+m[3],'America/Chicago').epoch_ms>cutoff)status='Upcoming';}catch{}
 }
 if(!status)status='Pending';
 const details=[];
 if(status==='Show'&&attendance?.needsRescheduling)details.push(NEEDS_RESCHEDULING_LABEL);
 if(pmRating)details.push(pmRating+'/10');
 if(departed)details.push((status==='Rescheduled'?'Rescheduled for ':'Next meeting: Rescheduled for ')+label(current)+' '+time(row.meeting_datetime_ct));
 else if(current===day){
   const ann=scheduleAnnotation(row,evidence,day);
   if(ann.text)details.push(ann.text+' · '+time(row.meeting_datetime_ct));
 }
 if(attempts.length>1)details.push('Earlier attempt(s): '+attempts.slice(0,-1).map(o=>o.status+(o.rating?' '+o.rating+'/10':'')).join(', '));
 if(['Pending','Upcoming','Declined','Cancelled'].includes(status)){const ann=viktorAnnotation(row,day,cutoff);if(ann)details.push(ann);}
 if(!current&&status==='Pending')details.push('Schedule unavailable');
 if(!sod)details.push('Added Today');
 return {row,status,details,sod,attempts};
}
export function countCompactOutcomeRows(data,day,cutoff){
 return data.filter(approvedForEod).map(r=>classifyMeetingDay(r,day,cutoff)).filter(Boolean).length;
}
export function formatCompactMeetingReport(data,day,mode,cutoff,{sodPosted=false}={}){
 if(mode==='outcomes')data=data.filter(approvedForEod);
 const evidence=new Map(data.map(r=>[String(r.id),meetingEvidence(r,cutoff)]));
 const tag='#'+day.slice(2).replaceAll('-','');
 const heading=(mode==='meetings'?'🌅 *SOD MEETING REPORT':'📋 *EOD MEETING REPORT')+' — '+label(day).toUpperCase()+'*'+(mode==='meetings'?' '+tag:'\n'+tag+' · 5:00 PM CT');
 if(mode==='meetings'){
   const aligned=data.filter(r=>currentDay(r)===day);
   const annotated=aligned.map(r=>({r,...scheduleAnnotation(r,evidence.get(String(r.id)),day)}));
   const regular=annotated.filter(x=>x.kind==='regular').length;
   const rescheduled=annotated.filter(x=>x.kind==='rescheduled').length;
   const changed=annotated.length-regular-rescheduled;
   return [heading,'*Total: '+aligned.length+' | Regular: '+regular+' | Rescheduled: '+rescheduled+
      (changed?' | Time changed: '+changed:'')+'*','',
      ...annotated.map((x,i)=>{const external=viktorAnnotation(x.r,day,cutoff);return (i+1)+'. '+base(x.r)+' | '+time(x.r.meeting_datetime_ct)+(x.text?' | 🔄 '+x.text:'')+(external?' | '+external:'')+approval(x.r);}),
      ...(!aligned.length?['No meetings aligned for this CT date.']:[]),'','_Static SOD snapshot._'].join('\n');
 }
 if(mode!=='outcomes')throw Error('Unknown meeting report mode');
 const results=data.map(r=>classifyMeetingDay(r,day,cutoff,evidence.get(String(r.id)))).filter(Boolean);
 const totals={Show:0,'No Show':0,Rescheduled:0,Declined:0,Cancelled:0,Pending:0,Upcoming:0};
 for(const r of results)totals[r.status]++;
 const sod=results.filter(x=>x.sod).length;
 const late=data.flatMap(r=>evidence.get(String(r.id)).outcomes
   .filter(o=>o.recordedDay===day&&o.day<day).map(o=>({r,o})));
 const lines=[heading,'*SOD: '+sod+' | Added: '+(results.length-sod)+' | Total: '+results.length+'*',
  icons.Show+' Show: '+totals.Show+' | '+icons['No Show']+' No Show: '+totals['No Show']+' | '+icons.Rescheduled+' Rescheduled: '+totals.Rescheduled+
  (totals.Declined?' | '+icons.Declined+' Declined: '+totals.Declined:'')+' | '+icons.Cancelled+' Cancelled: '+totals.Cancelled+' | '+icons.Pending+' Pending: '+totals.Pending+(totals.Upcoming?' | '+icons.Upcoming+' Upcoming: '+totals.Upcoming:'')];
 const unassigned=results.filter(x=>!['Declined','Cancelled'].includes(x.status)&&!clean(x.row.assigned_pm_member_id)).length;
 const unresolved=results.filter(x=>!['Declined','Cancelled'].includes(x.status)&&clean(x.row.assigned_pm_member_id)&&!clean(x.row.assigned_pm_name)).length;
 const actions=[];
 if(totals.Pending)actions.push(totals.Pending+' outcome'+(totals.Pending===1?'':'s')+' pending');
 if(unassigned)actions.push(unassigned+' meeting'+(unassigned===1?'':'s')+' without assigned PM');
 if(unresolved)actions.push(unresolved+' assigned PM name'+(unresolved===1?'':'s')+' unavailable — verify directory');
 if(actions.length)lines.push('⚠️ *Action required:* '+actions.join(' · '));
 for(const status of outcomeOrder){
  const group=results.filter(x=>x.status===status);
  if(!group.length)continue;
  lines.push('', '*'+icons[status]+' '+status.toUpperCase()+' ('+group.length+')*');
  for(const x of group)lines.push(formatEodRow(x));
 }
 if(!results.length)lines.push('','No Meeting records for this CT date.');
 if(late.length){
   lines.push('','*Prior-day outcome updates (excluded from today’s attendance): '+late.length+'*');
   for(const {r,o} of late)lines.push(eodBase(r)+' · '+label(o.day)+' · '+o.status+(o.rating?' · '+o.rating+'/10':'')+' · '+pmLabel(r));
 }
 if(!sodPosted)lines.push('','_Morning lineup snapshot unavailable; previously rescheduled meetings may be missing._');
 lines.push('','<https://lynx.injindiaops.workers.dev/|View full meeting details in LYNX>');
 return lines.join('\n');
}
const SELECT='SELECT q.id,q.account,q.company_name,q.actual_date,q.meeting_datetime_ct,q.meeting_datetime_ist,q.meeting_time,q.time_zone,q.verdict,q.event,q.canonical_status,q.approved,q.is_approved,a.approval_status,q.is_show,q.is_no_show,q.is_cancelled,q.is_rescheduled,q.refresh_run_id,q.updated_at,a.journey_events_json,a.assigned_pm_member_id,pm.name AS assigned_pm_name,snap.meeting_id AS sod_id,snap.sdr_name '+
 'FROM qbo_records q LEFT JOIN qbo_activity a ON a.response_id=q.id LEFT JOIN org_people pm ON pm.member_id=a.assigned_pm_member_id LEFT JOIN chuck_report_sod_meetings snap ON snap.meeting_id=q.id AND snap.business_date=? '+
 "WHERE q.qbo='Meeting' AND (?='' OR COALESCE(q.workflow_source_channel_id,'')<>?) ";
export async function loadCompactMeetingRows(db,day,mode,testChannel=''){
 const where=mode==='meetings'?"AND substr(COALESCE(NULLIF(q.meeting_datetime_ct,''),q.actual_date),1,10)=? ":
 "AND (substr(COALESCE(NULLIF(q.meeting_datetime_ct,''),q.actual_date),1,10)=? OR snap.meeting_id IS NOT NULL OR COALESCE(a.journey_events_json,'[]')<>'[]') ";
 const r=await db.prepare(SELECT+where+(mode==='outcomes'?'AND '+approvedMeetingReportSql+' ':'')+"ORDER BY COALESCE(q.meeting_datetime_ct,''),q.id").bind(day,testChannel,testChannel,day).all();
 return r.results||[];
}
