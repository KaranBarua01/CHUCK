// Meeting outcome reminders: one message per meeting attempt 30 minutes after it ends, one
// list 30 minutes before the Ops EOD, and edits to both whenever an outcome, reschedule or
// assignment changes. Runs on the existing five-minute cron and the existing queue.
import {postSlackMessage,updateSlackMessage} from '../../integrations/slack/client.js';
import {OPS_EOD_TIME_CT,isOpsEodTime,isWeekendCtDate} from '../../scheduling/parallelReports.js';
import {calculateQboMeetingTime} from './meetingTime.js';
import {qboNotificationTarget} from './notificationRouting.js';
import {definite,findOwnSlackMessages} from './meetingUpdateNotices.js';
import {OUTCOME_GRACE_MS,outcomeReminderSettings,meetingWindow,reminderAttemptIdentity,
  outcomeState,replacementDateMissing,resolveOutcomeOwner} from './outcomeReminderRules.js';
import {RECEIPT_PREFIX,loadMeetingsBetween,loadMeeting,loadOwnership,swapReceipt,runKey,readRun,openRuns,
  claimRun,swapRun,loadAssignmentDms} from './outcomeReminderStore.js';
import {buildIndividualReminder,buildConsolidatedReminder,buildEodPendingAttachment,buildResolvedDm} from './outcomeReminderViews.js';

const clean=v=>String(v??'').trim();
const iso=n=>new Date(n).toISOString();
const MINUTE=60000,LEASE_MS=5*MINUTE,PRE_EOD_MS=30*MINUTE;
// A reminder this late no longer helps; the pre-EOD list carries the meeting instead.
const MAX_LATE_MS=24*60*MINUTE,VERIFY_WINDOW_MS=2*60*MINUTE;
const MAX_SENDS_PER_RUN=15,MAX_ATTEMPTS=6,MAX_VERIFY=4;
const validChannel=v=>/^[CD][A-Z0-9]{8,}$/.test(clean(v));
const validTs=v=>/^\d{10,}\.\d{6}$/.test(clean(v));
const refused=e=>definite(e)||['invalid_blocks','invalid_blocks_format','invalid_attachments'].includes(e?.slackError);
const GONE=new Set(['message_not_found','channel_not_found','cant_update_message','is_archived']);
const log=(event,data)=>console.log(JSON.stringify({event,...data}));
const errorText=e=>clean(e?.slackError||e?.message).slice(0,120);

async function digest(text){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
export function uuidFrom(hex){
  const u=hex.slice(0,32).split('');u[12]='4';u[16]=((parseInt(u[16],16)&3)|8).toString(16);
  const h=u.join('');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}
const contentHash=async message=>(await digest(JSON.stringify(message.blocks))).slice(0,16);

/** A meeting as the reminders see it now: state, window, attempt reference and owner. */
export async function describeMeeting(env,row,ownership,settings=outcomeReminderSettings(env)){
  const identity=reminderAttemptIdentity(row,env);
  const hash=identity?await digest('outcome-reminder:v1:'+row.response_id+':'+identity):'';
  return {row,state:outcomeState(row,env),window:meetingWindow(row,env),ref:hash.slice(0,16),key:RECEIPT_PREFIX+hash.slice(0,32),
    owner:resolveOutcomeOwner(row,{...ownership,fallbackMemberId:settings.fallbackMemberId}),
    receipt:row.receipts[RECEIPT_PREFIX+hash.slice(0,32)]||null};
}

// ---- Schedule: everything derives from the Ops EOD time and its weekend rule. ----
const ctDate=now=>{
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'})
    .formatToParts(new Date(now)).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day;
};
export const shiftDate=(date,days)=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
/** The list's cut-off: 30 minutes before that CT day's Ops EOD, whatever the UTC offset. */
export const listCutoff=date=>calculateQboMeetingTime(date,OPS_EOD_TIME_CT,'America/Chicago').epoch_ms-PRE_EOD_MS;
export function previousBusinessDate(date){
  let d=shiftDate(date,-1);
  while(isWeekendCtDate(d))d=shiftDate(d,-1);
  return d;
}
/** The CT business date whose Ops EOD runs within the next 30 minutes, else ''. */
export function preEodDate(scheduledTime){
  const at=Number(scheduledTime);
  if(!Number.isFinite(at))return '';
  for(let lead=PRE_EOD_MS;lead>0;lead-=5*MINUTE)if(isOpsEodTime(at+lead)){
    const date=ctDate(at+lead);
    return isWeekendCtDate(date)?'':date;
  }
  return '';
}
// Each list covers meetings that ended since the previous list, so late-afternoon and
// weekend meetings are carried into the next one instead of being lost.
const listStart=(date,settings)=>Math.max(listCutoff(previousBusinessDate(date)),settings.activeFrom??Infinity);
const inPeriod=(item,date,settings,until=listCutoff(date))=>Boolean(item.window)&&
  item.window.end>listStart(date,settings)&&item.window.end<=until;
const listRange=date=>[shiftDate(previousBusinessDate(date),-1),shiftDate(date,1)];
async function describeAll(env,rows,settings){
  if(!rows.length)return [];
  const ownership=await loadOwnership(env);
  return Promise.all(rows.map(row=>describeMeeting(env,row,ownership,settings)));
}
/** Live pending meetings of one list period. `until` widens it to "ended by now". */
export async function pendingForDate(env,date,{until,settings=outcomeReminderSettings(env)}={}){
  const items=await describeAll(env,await loadMeetingsBetween(env,...listRange(date)),settings);
  return items.filter(i=>i.state==='PENDING'&&inPeriod(i,date,settings,until));
}

// ---- Individual reminders ----
const channelOf=env=>qboNotificationTarget(env,'ops');
const ownerFields=i=>({responsible_member_id:i.owner.memberId,responsible_source:i.owner.source,...(i.owner.reason?{responsible_reason:i.owner.reason}:{})});
const matchRef=ref=>m=>Array.isArray(m.blocks)&&m.blocks.some(b=>b.block_id==='outcome-reminder:'+ref);

/** Resolve a send whose result is unknown. Only a proven absence may be sent again. */
async function reconcile(env,prior,ref){
  try{
    const found=await findOwnSlackMessages(env,prior,matchRef(ref));
    if(found?.length)return {found:found[0].ts};
    if(found)return {absent:true};
  }catch(error){console.warn('Outcome reminder verification failed',errorText(error));}
  return {unknown:true};
}
async function sendIndividual(env,item,settings,now){
  const channel=channelOf(env);
  if(!validChannel(channel))throw Error('Ops channel is not configured');
  let prior=item.receipt;
  const id=item.row.response_id;
  if(prior){
    if(['SENT','SKIPPED','NEEDS_REVIEW'].includes(prior.status))return {status:'done'};
    if(prior.next_attempt_at&&Date.parse(prior.next_attempt_at)>now)return {status:'waiting'};
    if(['CLAIMED','RECONCILE'].includes(prior.status)){
      const check=await reconcile(env,prior,item.ref);
      if(check.found){
        const sent={...prior,status:'SENT',state:'ACTIVE',channel_id:prior.destination,ts:check.found,sent_at:prior.at,next_attempt_at:null};
        if(await swapReceipt(env,id,item.key,prior,sent))await refreshOutcomeReminders(env,id,{now});
        return {status:'reconciled'};
      }
      if(check.unknown){
        const tries=Number(prior.verify_attempts||0)+1,stuck=tries>=MAX_VERIFY;
        await swapReceipt(env,id,item.key,prior,{...prior,status:stuck?'NEEDS_REVIEW':'RECONCILE',verify_attempts:tries,
          next_attempt_at:stuck?null:iso(now+LEASE_MS*2**(tries-1))});
        if(stuck)console.error('Outcome reminder needs review: delivery unconfirmed',id,item.ref);
        return {status:'unconfirmed'};
      }
    }
  }
  const attempt=Number(prior?.attempt||0)+1;
  const claim={kind:'MEETING_OUTCOME_REMINDER',status:'CLAIMED',ref:item.ref,destination:channel,...ownerFields(item),
    due_at:iso(item.window.due),attempt,at:iso(now),first_attempt_at:prior?.first_attempt_at||iso(now),
    client_msg_id:uuidFrom(item.key.slice(RECEIPT_PREFIX.length)),next_attempt_at:iso(now+LEASE_MS)};
  // The claim also fails if the meeting or its assignment changed since it was judged pending.
  if(!await swapReceipt(env,id,item.key,prior,claim,item.row))return {status:'lost-claim'};
  const message=buildIndividualReminder(item,{notifyAm:settings.notifyAm});
  let posted;
  try{
    posted=await postSlackMessage(env.SLACK_BOT_TOKEN,channel,message.text,{blocks:message.blocks,clientMsgId:claim.client_msg_id});
    if(!validTs(posted?.ts))throw Error('Slack delivery receipt missing');
  }catch(error){
    const retry=refused(error),stop=retry&&attempt>=MAX_ATTEMPTS;
    const wait=Math.max(LEASE_MS*2**(attempt-1),(Number(error?.retryAfter)||0)*1000);
    await swapReceipt(env,id,item.key,claim,{...claim,status:stop?'NEEDS_REVIEW':retry?'RETRY_PENDING':'RECONCILE',
      error:errorText(error),next_attempt_at:stop?null:iso(now+Math.min(wait,6*60*MINUTE))});
    console.warn('Outcome reminder not delivered',id,item.ref,errorText(error));
    return {status:'failed',rateLimited:error?.status===429||/rate_?limited/.test(clean(error?.slackError))};
  }
  await swapReceipt(env,id,item.key,claim,{...claim,status:'SENT',state:'ACTIVE',channel_id:channel,ts:posted.ts,
    sent_at:iso(Date.now()),next_attempt_at:null,rendered:await contentHash(message)});
  // An outcome saved while the message was in flight had no message to edit yet.
  await refreshOutcomeReminders(env,id,{now}).catch(error=>console.warn('Outcome reminder recheck failed',id,errorText(error)));
  return {status:'sent'};
}

// ---- Pre-EOD list ----
const listMessage=async(items,date,key,settings)=>{
  const ref=(await digest(key)).slice(0,16),message=buildConsolidatedReminder(items,{date,ref,notifyAm:settings.notifyAm});
  return {message,ref,hash:await contentHash(message),
    counts:{pending:items.length,unassigned:items.filter(i=>!i.owner.assigned).length}};
};
export async function publishPendingList(env,date,{now=Date.now(),settings=outcomeReminderSettings(env)}={}){
  const channel=channelOf(env);
  if(!validChannel(channel))throw Error('Ops channel is not configured');
  const key=runKey(channel,date);
  if(!await claimRun(env,key,date,now)){
    const run=await readRun(env,key);
    if(!run||run.status==='posted')return {status:'exists',run};
    const age=now-Date.parse(run.created_at_utc);
    if(run.status!=='failed'&&age<LEASE_MS)return {status:'busy'};
    if(run.status==='posting'){
      const check=await reconcile(env,{destination:channel,first_attempt_at:run.created_at_utc,at:run.created_at_utc},(await digest(key)).slice(0,16));
      if(check.unknown)return {status:'busy'};
      if(check.found){
        await swapRun(env,run,{status:'posted',slack_ts:check.found,posted_at_utc:iso(now),note:{hash:'',pending:null}});
        await refreshPendingLists(env,{now,settings});
        return {status:'posted'};
      }
    }
    if(!await swapRun(env,run,{status:'claim',created_at_utc:iso(now),message:null}))return {status:'busy'};
  }
  let run=await readRun(env,key);
  const items=await pendingForDate(env,date,{settings});
  if(!items.length){
    await swapRun(env,run,{status:'posted',posted_at_utc:iso(now),message:'SKIPPED_NO_PENDING: every meeting outcome was already recorded'});
    return {status:'nothing-pending'};
  }
  const {message,hash,counts}=await listMessage(items,date,key,settings);
  if(!await swapRun(env,run,{status:'posting'}))return {status:'busy'};
  run={...run,status:'posting'};
  let posted;
  try{
    posted=await postSlackMessage(env.SLACK_BOT_TOKEN,channel,message.text,{blocks:message.blocks,clientMsgId:uuidFrom(await digest(key))});
    if(!validTs(posted?.ts))throw Error('Slack delivery receipt missing');
  }catch(error){
    // A refusal can be retried at once; an unknown result stays 'posting' until verified.
    if(refused(error))await swapRun(env,run,{status:'failed',message:errorText(error)});
    console.warn('Pending outcome list not delivered',date,errorText(error));
    return {status:'failed'};
  }
  await swapRun(env,run,{status:'posted',slack_ts:posted.ts,posted_at_utc:iso(Date.now()),note:{hash,...counts,updated_at:iso(Date.now())}});
  await refreshPendingLists(env,{now,settings}).catch(error=>console.warn('Pending list recheck failed',errorText(error)));
  return {status:'posted',pending:items.length};
}

// ---- Edits ----
// Every edit renders from the database and is then checked against it again, so an edit
// based on an older read can never be the last one to stand.
async function edit(env,channel,ts,message){
  try{await updateSlackMessage(env.SLACK_BOT_TOKEN,channel,ts,message.text,{blocks:message.blocks});return true;}
  catch(error){if(GONE.has(error?.slackError))return false;throw error;}
}
export async function refreshPendingLists(env,{now=Date.now(),days=14,settings=outcomeReminderSettings(env),force=false}={}){
  let edits=0;
  for(const seen of await openRuns(env,shiftDate(ctDate(now),-days))){
    let run=seen;
    for(let pass=0;pass<4;pass++){
      const {message,hash,counts}=await listMessage(await pendingForDate(env,run.business_date,{settings}),run.business_date,run.report_key,settings);
      if(hash===run.note.hash&&!(force&&pass===0))break;
      const alive=await edit(env,run.channel,run.slack_ts,message);
      edits++;
      await swapRun(env,run,{note:{...counts,hash,updated_at:iso(Date.now()),...(alive?{}:{gone:true})}});
      if(!alive)break;
      // Re-read: another worker may have edited, or another outcome may have been saved.
      const fresh=await readRun(env,run.report_key);
      if(!fresh)break;
      run={...fresh,note:{...fresh.note,hash}};
    }
  }
  return edits;
}
async function refreshIndividuals(env,responseId,settings,force=false){
  let edits=0;
  const written=new Map();
  for(let pass=0;pass<4;pass++){
    const row=await loadMeeting(env,responseId);
    if(!row)return edits;
    const item=await describeMeeting(env,row,await loadOwnership(env),settings);
    let changed=false;
    for(const [key,receipt] of Object.entries(row.receipts)){
      const active=receipt.state==='ACTIVE';
      // Once resolved a reminder stays resolved, unless this run's own edit may have raced past it.
      if(receipt.status!=='SENT'||!validTs(receipt.ts)||receipt.state==='GONE'||!active&&!written.has(key)&&!force)continue;
      const state=!active?receipt.state:key!==item.key?'RESCHEDULED':item.state==='PENDING'?'PENDING':
        ['COMPLETED','CANCELLED','DECLINED'].includes(item.state)?'UPDATED':'CLOSED';
      const message=buildIndividualReminder({...item,ref:receipt.ref},{state,notifyAm:settings.notifyAm}),hash=await contentHash(message);
      if(written.has(key)?written.get(key)===hash:!force&&hash===receipt.rendered)continue;
      const alive=await edit(env,receipt.channel_id,receipt.ts,message);
      written.set(key,hash);edits++;changed=true;
      await swapReceipt(env,responseId,key,receipt,{...receipt,rendered:hash,refreshed_at:iso(Date.now()),
        ...(state==='PENDING'?ownerFields(item):{}),
        ...(state==='PENDING'&&alive?{}:{state:alive?state:'GONE',resolved_at:iso(Date.now())})});
    }
    if(!changed)break;
  }
  return edits;
}
async function refreshAssignmentDms(env,responseId,settings){
  const row=await loadMeeting(env,responseId);
  if(!row)return;
  const item=await describeMeeting(env,row,await loadOwnership(env),settings);
  for(const dm of await loadAssignmentDms(env,responseId)){
    const mine=clean(row.assigned_pm_member_id)===dm.assigned_pm_member_id;
    if(item.state==='PENDING'&&mine)continue;
    const label=item.state==='PENDING'?'Reassigned':['COMPLETED','CANCELLED','DECLINED'].includes(item.state)?'Updated':'No longer active';
    await edit(env,dm.slack_channel_id,dm.slack_message_ts,buildResolvedDm(item,label));
  }
}
/** Bring every reminder about this meeting in line with the database. Safe to repeat.
 * `force` re-sends edits even when the stored state looks current (used after a crashed attempt). */
export async function refreshOutcomeReminders(env,responseId,{now=Date.now(),force=false}={}){
  const settings=outcomeReminderSettings(env);
  if(!settings.active||settings.dryRun||!env.SLACK_BOT_TOKEN)return {status:'inactive'};
  const failures=[];
  for(const step of [()=>refreshIndividuals(env,responseId,settings,force),()=>refreshPendingLists(env,{now,settings,force}),
    ()=>refreshAssignmentDms(env,responseId,settings)])
    await step().catch(error=>failures.push(error));
  if(failures.length){
    const error=failures.find(e=>e?.status===429)||failures[0];
    error.retryAfterSeconds=Number(error.retryAfter)||60;
    throw error;
  }
  return {status:'ok'};
}
/** Called after any committed outcome, cancellation, reschedule or assignment. */
export async function requestOutcomeReminderRefresh(env,responseId){
  const settings=outcomeReminderSettings(env);
  if(!settings.active||settings.dryRun||!clean(responseId))return;
  if(env.CHUCK_REQUEST_PIPELINE?.send)
    return env.CHUCK_REQUEST_PIPELINE.send({schema:'chuck-request-pipeline-v1',type:'QBO_OUTCOME_REMINDER_REFRESH',
      requestId:'outcome-refresh:'+clean(responseId)+':'+crypto.randomUUID(),responseId:clean(responseId)});
  await refreshOutcomeReminders(env,responseId);
}

// ---- Existing five-minute cron ----
export async function runOutcomeReminderSweep(event,env,{now=Date.now()}={}){
  const settings=outcomeReminderSettings(env);
  if(!settings.individual&&!settings.consolidated)return {status:'disabled'};
  const at=Number(event?.scheduledTime)||now,today=ctDate(now);
  let date=settings.consolidated?preEodDate(at):'';
  if(settings.dryRun)return dryRun(env,settings,today,date,now);
  // An unconfirmed send is still verified for a while after the EOD.
  if(!date&&settings.consolidated&&!isWeekendCtDate(today)&&now>listCutoff(today)&&now-listCutoff(today)<VERIFY_WINDOW_MS&&
    (await readRun(env,runKey(channelOf(env),today)))?.status==='posting')date=today;
  const list=date?await publishPendingList(env,date,{now,settings}).catch(error=>{
    console.error('Pending outcome list failed',date,errorText(error));return {status:'failed'};}):null;
  const items=await describeAll(env,await loadMeetingsBetween(env,shiftDate(today,-4),shiftDate(today,1)),settings);
  const out={checked:items.length,sent:0,skipped:0,failed:0,edited:0,...(list?{list:list.status}:{})};
  // Safety net for changes that reached the database without the refresh event.
  const stale=items.filter(i=>Object.entries(i.row.receipts).some(([key,r])=>r.status==='SENT'&&r.state==='ACTIVE'&&
    (key!==i.key||i.state!=='PENDING'||r.responsible_member_id!==i.owner.memberId||r.responsible_source!==i.owner.source)));
  for(const item of stale)out.edited+=await refreshIndividuals(env,item.row.response_id,settings).catch(()=>0);
  out.edited+=await refreshPendingLists(env,{now,days:4,settings}).catch(()=>0);
  if(settings.individual){
    const covered=await listCovering(env,settings,today,now);
    for(const item of items){
      if(!isDue(item,settings,now)||['SENT','SKIPPED','NEEDS_REVIEW'].includes(item.receipt?.status))continue;
      const listed=covered(item);
      if(listed==='UNCONFIRMED')continue;
      if(listed&&!item.receipt){
        if(await swapReceipt(env,item.row.response_id,item.key,null,{kind:'MEETING_OUTCOME_REMINDER',status:'SKIPPED',reason:'IN_PRE_EOD_LIST',
          ref:item.ref,...ownerFields(item),due_at:iso(item.window.due),at:iso(now)},item.row))out.skipped++;
        continue;
      }
      if(out.sent+out.failed>=MAX_SENDS_PER_RUN)break;
      const result=await sendIndividual(env,item,settings,now).catch(error=>{console.error('Outcome reminder failed',item.row.response_id,errorText(error));return {status:'failed'};});
      if(result.status==='sent')out.sent++;
      if(result.status==='failed')out.failed++;
      if(result.rateLimited)break;
    }
  }
  const noDate=items.filter(i=>['PENDING'].includes(i.state)&&(!i.window||replacementDateMissing(i.row)&&i.window.end<=now)).map(i=>i.row.response_id);
  if(out.sent||out.skipped||out.failed||out.edited||list)log('meeting_outcome_reminders',{...out,...(noDate.length?{reschedule_or_date_missing:noDate.slice(0,20)}:{})});
  return {status:'ok',...out,dateIssues:noDate};
}
const isDue=(item,settings,now)=>item.state==='PENDING'&&Boolean(item.window)&&item.window.end>=settings.activeFrom&&
  now>=item.window.due&&now-item.window.due<=MAX_LATE_MS;
/** Meetings already shown in a published list do not also get their own message. While a
 * list's delivery is unconfirmed, its meetings wait for the next run. */
async function listCovering(env,settings,today,now){
  if(!settings.consolidated)return ()=>'';
  const lists=[];
  for(const date of [today,previousBusinessDate(today)].filter(d=>!isWeekendCtDate(d))){
    const run=await readRun(env,runKey(channelOf(env),date));
    if(run?.status==='posted'&&run.slack_ts)lists.push([date,'LISTED']);
    else if(['claim','posting'].includes(run?.status)&&now-listCutoff(date)<VERIFY_WINDOW_MS)lists.push([date,'UNCONFIRMED']);
  }
  return item=>lists.find(([date])=>inPeriod(item,date,settings))?.[1]||'';
}
async function dryRun(env,settings,today,date,now){
  const items=await describeAll(env,await loadMeetingsBetween(env,shiftDate(today,-4),shiftDate(today,1)),settings);
  const due=items.filter(i=>isDue(i,settings,now)&&!i.receipt);
  const out={status:'dry-run',due:due.map(i=>({id:i.row.response_id,to:i.owner.memberId,source:i.owner.source})),
    ...(date?{list:(await pendingForDate(env,date,{settings})).length}:{})};
  if(due.length||date)log('meeting_outcome_reminders_dry_run',out);
  return out;
}

/** Compact summary for the Ops EOD, counted live. Never blocks the report: null on any failure. */
export async function eodPendingAttachment(env,date,now=Date.now()){
  const settings=outcomeReminderSettings(env);
  if(!settings.consolidated||settings.dryRun)return null;
  try{return buildEodPendingAttachment(await pendingForDate(env,date,{until:now,settings}),date);}
  catch(error){console.warn('EOD pending summary unavailable',errorText(error));return null;}
}
