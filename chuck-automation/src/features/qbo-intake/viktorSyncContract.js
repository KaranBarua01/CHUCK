// MIS v1: strict, deterministic, opt-in Viktor evidence ingestion. No AI or title inference.
// Both a metadata payload and a fenced CHUCK_SYNC_V1 JSON footer are supported.
// All timestamps are explicit UTC; every record must contain its own numeric RID.
export const SYNC_SCHEMA='CHUCK_SYNC_V1';
export const SYNC_METADATA='chuck_meeting_sync_v1';
const allowed=Object.freeze({
 INVITATION:['INVITED','ACCEPTED','DECLINED','TENTATIVE','NO_RSVP','UNKNOWN'],
 MEETING:['CONFIRMED','CANNOT_ATTEND','CANCEL_REQUESTED','CANCELLED','RESCHEDULE_REQUESTED','RESCHEDULED','LINK_UPDATED'],
 COMMUNICATION:['DRAFTED','APPROVED','SENT','REPLY_RECEIVED','SKIPPED','FAILED','HELD','FOLLOWUP_PLANNED','FOLLOWUP_STOPPED'],
 VERIFICATION:['CONFLICT','UNVERIFIED','RESOLVED','CORRECTED']
});
const VIKTOR_USER='U0C0FJBDRGC',VIKTOR_BOT='B0BVAHNA1C7';
const validId=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const string=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
const utc=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v.replace(/Z$/,v.includes('.')?'Z':'.000Z');
const normalize=v=>new Date(v).toISOString();
const optional=['reason','attendee','calendar_event_id','proposed_availability','new_meeting_at_utc','meeting_link','email_status','crm_status','next_action','responsible_person','followup_at_utc','correction_event_id','source_actor','calendar_verified','confirmation_method'];
const required=['response_id','event_id','category','status','meeting_at_utc','observed_at_utc','source','source_ref','summary'];
export function syncMode(env){return ['dry-run','live'].includes(env?.CHUCK_VIKTOR_SYNC_MODE)?env.CHUCK_VIKTOR_SYNC_MODE:'off'}
export function isViktorSyncEvent(event,env){
 if(!event||!env?.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID||!['message','app_mention'].includes(event.type)||event.channel!==env?.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID||
    (event.subtype&&event.subtype!=='bot_message'))return false;
 if(event.user&&event.user!==VIKTOR_USER)return false;
 if(event.bot_id&&event.bot_id!==VIKTOR_BOT)return false;
 if(event.user!==VIKTOR_USER&&event.bot_id!==VIKTOR_BOT)return false;
 const chuck=env?.CHUCK_SLACK_BOT_USER_ID;
 if(!chuck||!String(event.text||'').includes('<@'+chuck+'>'))return false;
 return event.metadata?.event_type===SYNC_METADATA||String(event.text||'').includes(SYNC_SCHEMA);
}
export function validateSyncRecord(input,{now=Date.now()}={}){
 if(!input||typeof input!=='object'||Array.isArray(input))return null;
 if(!required.every(k=>Object.hasOwn(input,k))||Object.keys(input).some(k=>![...required,...optional,'party'].includes(k)))return null;
 if(!validId(input.response_id)||!string(input.event_id,200)||!Object.hasOwn(allowed,input.category)||!allowed[input.category].includes(input.status))return null;
 if(!utc(input.meeting_at_utc)||!utc(input.observed_at_utc)||Date.parse(input.observed_at_utc)>now+300000)return null;
 if(!['CALENDAR','EMAIL','HUMAN','CRM','SLACK'].includes(input.source)||!string(input.source_ref,500)||!string(input.summary,1200))return null;
 if(input.party!==undefined&&!['CLIENT','PROSPECT','BOTH'].includes(input.party))return null;
 if(['INVITATION','MEETING'].includes(input.category)&&!input.party)return null;
 if(input.source==='HUMAN'&&!string(input.source_actor,160))return null;
 for(const k of optional){
  if(!Object.hasOwn(input,k))continue;
  if(k==='calendar_verified'){if(typeof input[k]!=='boolean')return null;}
  else if(k.endsWith('_at_utc')){if(!utc(input[k]))return null;}
  else if(!string(input[k],k==='proposed_availability'?1200:500))return null;
 }
 if(input.status==='RESCHEDULED'&&(!utc(input.new_meeting_at_utc)||input.calendar_verified!==true||Date.parse(input.new_meeting_at_utc)===Date.parse(input.meeting_at_utc)))return null;
 if(input.status==='CONFIRMED'&&!['EMAIL','PHONE','HUMAN_EXPLICIT'].includes(input.confirmation_method))return null;
 if(input.category==='VERIFICATION'&&['CORRECTED','RESOLVED'].includes(input.status)&&!input.correction_event_id)return null;
 return {...input,meeting_at_utc:normalize(input.meeting_at_utc),observed_at_utc:normalize(input.observed_at_utc),
   ...(input.new_meeting_at_utc?{new_meeting_at_utc:normalize(input.new_meeting_at_utc)}:{}),
   ...(input.followup_at_utc?{followup_at_utc:normalize(input.followup_at_utc)}:{})};
}
export function readSyncEnvelope(event){
 let p;
 if(event.metadata?.event_type===SYNC_METADATA)p=event.metadata.event_payload;
 else {
  // The visible title stays natural. If metadata is unavailable, add a fenced JSON footer.
  const matches=[...String(event.text||'').matchAll(/\x60\x60\x60(?:json)?\s*(\{[\s\S]*?\})\s*\x60\x60\x60/g)];
  if(matches.length!==1)return null;
  try{p=JSON.parse(matches[0][1])}catch{return null}
 }
 if(p?.schema!==SYNC_SCHEMA||!Array.isArray(p.events)||p.events.length<1||p.events.length>20)return null;
 return p.events;
}
// Only incompatible statements about prospect availability conflict. A positive
// RSVP and no answer are compatible; a client-side decline does not contradict
// the SDR's prospect confirmation. Never infer actual attendance.
export function compareSdrViktor(events,scheduleKey){
 const rows=events.map(x=>x?.data).filter(Boolean).filter(e=>e.schedule_key===scheduleKey);
 const newest=(list,key)=>list.sort((a,b)=>String(b[key]).localeCompare(String(a[key]))||String(b.event_id).localeCompare(String(a.event_id)))[0];
 const sdr=newest(rows.filter(e=>e.event_type==='SDR_FOLLOWUP_UPDATE'&&['CONFIRMED','DECLINED','RESCHEDULE_REQUESTED'].includes(e.status)),'happened_at_utc');
 const corrected=new Set(rows.filter(e=>e.event_type==='VIKTOR_MEETING_UPDATE'&&e.category==='VERIFICATION'&&['CORRECTED','RESOLVED'].includes(e.status)).map(e=>e.correction_event_id));
 const vik=newest(rows.filter(e=>e.event_type==='VIKTOR_MEETING_UPDATE'&&['PROSPECT','BOTH'].includes(e.party)&&!corrected.has(e.external_event_id)&&
    ((e.category==='INVITATION'&&['DECLINED','ACCEPTED','TENTATIVE','NO_RSVP','UNKNOWN'].includes(e.status))||
     (e.category==='MEETING'&&['CONFIRMED','CANNOT_ATTEND','CANCEL_REQUESTED','CANCELLED','RESCHEDULE_REQUESTED','RESCHEDULED'].includes(e.status)))),'happened_at_utc');
 if(!sdr||!vik)return null;
 const negative=['DECLINED','CANNOT_ATTEND','CANCEL_REQUESTED','CANCELLED','RESCHEDULE_REQUESTED'].includes(vik.status);
 const conflict=sdr.status==='CONFIRMED'&&negative||
   ['DECLINED','RESCHEDULE_REQUESTED'].includes(sdr.status)&&vik.category==='MEETING'&&vik.status==='CONFIRMED';
 if(!conflict)return null;
 return {key:scheduleKey+'|'+sdr.event_id+'|'+vik.event_id,schedule_key:scheduleKey,sdr_event_id:sdr.event_id,viktor_event_id:vik.event_id,sdr_status:sdr.status,viktor_status:vik.status,status:'OPEN'};
}
