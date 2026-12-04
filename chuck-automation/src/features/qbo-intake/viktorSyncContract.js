// MIS v1: strict, deterministic, opt-in Viktor evidence ingestion. No AI or title inference.
// Metadata, fenced CHUCK_SYNC_V1 JSON, and the bounded Viktor compact footer are supported.
// All timestamps are explicit UTC. Unresolved compact observations never enter the numeric-RID record contract.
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
const optional=['reason','attendee','calendar_event_id','proposed_availability','new_meeting_at_utc','meeting_link','email_status','crm_status','next_action','responsible_person','followup_at_utc','correction_event_id','source_actor','calendar_verified','confirmation_method','observation_basis'];
const required=['response_id','event_id','category','status','meeting_at_utc','observed_at_utc','source','source_ref','summary'];
export function syncMode(env){return ['dry-run','live'].includes(env?.CHUCK_VIKTOR_SYNC_MODE)?env.CHUCK_VIKTOR_SYNC_MODE:'off'}
export function isViktorSyncEvent(event,env){
 if(!event||!env?.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID||!['message','app_mention'].includes(event.type)||event.channel!==env?.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID||
    (event.subtype&&event.subtype!=='bot_message'))return false;
 if(event.user&&event.user!==VIKTOR_USER)return false;
 if(event.bot_id&&event.bot_id!==VIKTOR_BOT)return false;
 if(event.user!==VIKTOR_USER&&event.bot_id!==VIKTOR_BOT)return false;
 const chuck=env?.CHUCK_SLACK_BOT_USER_ID;
 const text=String(event.text||'');
 if(!chuck||![...text.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>\r\n]*)?>/g)].some(m=>m[1]===chuck))return false;
 return event.metadata?.event_type===SYNC_METADATA||text.includes(SYNC_SCHEMA)||hasCompactSyncMarker(event);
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
 if(input.observation_basis!==undefined&&input.observation_basis!=='SLACK_REPORTED')return null;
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
// The sender cannot attach Slack metadata. Recognize its explicitly marked
// one-line footer before AI routing, including malformed/quoted examples.
// Quoted examples never become evidence. Viktor's agreed compact protocol
// is live by default, with optional observation time and one verified move type.
// Keep explicit legacy test copies read-only. The Worker-level gate still wins.
const mentionPrefix='(?:<@[UW][A-Z0-9]+(?:\\|[^>\\r\\n]*)?>[ \\t]+)?';
const compactMarker=new RegExp('^[ \\t]*(?:(?:>|&gt;)[ \\t]*)*'+mentionPrefix+'(?:\\x60)?chuck:');
const unquotedMarker=new RegExp('^[ \\t]*'+mentionPrefix+'(?:\\x60)?chuck:');
const stripMention=/^<@[UW][A-Z0-9]+(?:\|[^>\r\n]*)?>[ \t]+/;
// Production app_mention delivered the tagged code span inline with the
// operational description. Require the explicit real Chuck tag, a bounded
// final code span and the same trusted-sender/channel contract.
const inlineMarker=/<@([UW][A-Z0-9]+)(?:\|[^>\r\n]*)?>[ \t]+\x60chuck:/g;
const quoteLine=/^[ \t]*(?:>|&gt;)/;
function inlineFooters(line,event){
 const tags=[...line.matchAll(inlineMarker)];
 const target=String(event?.misChuckUserId||'U0BQ8FXEX0E');
 return tags.filter(m=>m[1]===target).map(m=>({footer:line.slice(m.index+m[0].length-'chuck:'.length-1).trim(),index:m.index}));
}
function markedLines(event){
 return String(event?.text||'').split(/\r?\n/).filter(line=>compactMarker.test(line)||inlineFooters(line,event).length);
}
function unquoted(line,event){
 return !quoteLine.test(line)&&(unquotedMarker.test(line)||inlineFooters(line,event).length>0);
}
const compactTypes=Object.freeze({
 declined:['INVITATION','DECLINED','Invitation declined'],
 accepted:['INVITATION','ACCEPTED','Invitation accepted'],
 invitation_accepted:['INVITATION','ACCEPTED','Invitation accepted'],
 sent:['COMMUNICATION','SENT','Follow-up email sent'],
 followup_sent:['COMMUNICATION','SENT','Follow-up email sent'],
 skipped:['COMMUNICATION','SKIPPED','Follow-up skipped'],
 followup_skipped:['COMMUNICATION','SKIPPED','Follow-up skipped'],
 replied:['COMMUNICATION','REPLY_RECEIVED','Reply received'],
 prospect_replied:['COMMUNICATION','REPLY_RECEIVED','Reply received'],
 cancelled:['MEETING','CANCELLED','Explicit whole-meeting cancellation'],
 rescheduled:['MEETING','RESCHEDULED','Same calendar event moved']
});
const compactKeys=new Set(['rid','evt','type','meeting','src','ref','party','mode','obs','new','client','prospect','actor','match','candidates']);
const ridToken=v=>/^[1-9]\d{0,15}$/.test(v||'')&&validId(Number(v));
const emailToken=v=>typeof v==='string'&&v.length<=254&&/^[^\s<>@,;"\x60]+@[A-Za-z0-9.-]+\.[A-Za-z0-9-]+$/.test(v);
const decodeSlack=v=>v.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
// Client names are JSON-quoted; all other fields are bounded, single tokens.
// Do not allow duplicate/unknown keys, partial matches, or extra prose.
function compactFields(body){
 const fields=Object.create(null);
 const tokens=/([a-z_]+)=("(?:[^"\\\x60\r\n]|\\["\\])*"|[^\s"\x60]+)(?:[ \t]+|$)/gy;
 let index=0;
 while(index<body.length){
  tokens.lastIndex=index;
  const m=tokens.exec(body);
  if(!m||!compactKeys.has(m[1])||Object.hasOwn(fields,m[1]))return null;
  const quoted=m[2].startsWith('"');
  if(quoted!==(m[1]==='client'))return null;
  try{fields[m[1]]=quoted?decodeSlack(JSON.parse(m[2])):m[2]}catch{return null}
  index=tokens.lastIndex;
 }
 return fields;
}
function compactIdentity(fields){
 const hasIdentity=['client','prospect','actor','candidates'].some(k=>Object.hasOwn(fields,k));
 const match=fields.match;
 if(!hasIdentity){
  if(!ridToken(fields.rid))return null;
  if(match===undefined)return {legacy:true};
  // The earlier mismatch flags lack independent client/email evidence.
  if(['date_mismatch','party_mismatch'].includes(match))return {legacy:true,match};
  return null;
 }
 if(!string(fields.client,300)||/[\x00-\x1f\x7f<>]/.test(fields.client)||!emailToken(fields.prospect)||!emailToken(fields.actor))return null;
 const identity={client:fields.client.trim(),prospect:fields.prospect.toLowerCase(),actor:fields.actor.toLowerCase(),match};
 if(ridToken(fields.rid)){
  if(!['single','history','date'].includes(match)||fields.candidates!==undefined)return null;
 }else if(fields.rid==='?'){
  if(match!=='ambiguous'||!fields.candidates)return null;
  const list=fields.candidates.split(',');
  if(list.length<2||list.length>20||!list.every(ridToken)||new Set(list).size!==list.length)return null;
  identity.candidates=list.map(Number).sort((a,b)=>a-b);
 }else if(fields.rid==='none'){
  if(match!=='none'||fields.candidates!==undefined)return null;
 }else return null;
 return identity;
}
const compactToken=/^[A-Za-z0-9._~:/@+%=-]+$/;
const compactId=/^[A-Za-z0-9._:-]{1,200}$/;
const normalizeCompactUtc=value=>{
 if(typeof value!=='string')return null;
 const expanded=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(value)?value.slice(0,-1)+':00Z':value;
 return utc(expanded)?normalize(expanded):null;
};
export function hasCompactSyncMarker(event){
 return markedLines(event).length>0;
}
export function hasUnquotedCompactSyncMarker(event){
 return markedLines(event).some(line=>unquoted(line,event));
}
export function slackMessageUtc(ts){
 const m=/^(\d{10,12})\.(\d{1,6})$/.exec(String(ts||''));
 if(!m)return null;
 const n=Number(m[1])*1000+Number(m[2].padEnd(3,'0').slice(0,3));
 return Number.isFinite(n)&&Number.isFinite(new Date(n).getTime())?new Date(n).toISOString():null;
}
export function readCompactSync(event){
 const text=String(event?.text||'');
 if(text.length>6000||event?.metadata?.event_type===SYNC_METADATA||text.includes(SYNC_SCHEMA)||text.includes('```'))return null;
 const lines=text.split(/\r?\n/).filter(l=>l.trim());
 const marked=markedLines(event);
 if(marked.length!==1||marked[0]!==lines.at(-1)||!unquoted(marked[0],event))return null;
 const line=marked[0],inline=inlineFooters(line,event);
 if(inline.length>1)return null;
 let footer;
 if(unquotedMarker.test(line)){
  footer=line.trim().replace(stripMention,'');
 }else{
  // The inline form is accepted only as a single terminal quoted code span.
  footer=inline[0]?.footer;
  if(!footer||!/^\x60chuck:[^\x60\r\n]+\x60$/.test(footer))return null;
 }
 if((footer.match(/chuck:/g)||[]).length!==1)return null;
 if(footer.startsWith('\x60')&&footer.endsWith('\x60'))footer=footer.slice(1,-1);
 if(!/^chuck: +/.test(footer)||footer.length>1800)return null;
 const fields=compactFields(footer.slice(6).trim());
 if(!fields)return null;
 const identity=compactIdentity(fields);
 if(!identity)return null;
 // Slack may encode literal angle brackets around an RFC message ID.
 let ref=fields.ref?.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&')||'';
 if(fields.src==='email'&&/^<[^<>]+@[^<>]+>$/.test(ref))ref=ref.slice(1,-1);
 if(!compactId.test(fields.evt||'')||!Object.hasOwn(compactTypes,fields.type)||
    !ref||ref.length>500||!compactToken.test(ref)||
    /^(unknown|none|null|n\/a|placeholder|tbd)$/i.test(ref))return null;
 const mode=fields.mode??'live';
 if(!['test','live'].includes(mode))return null;
 const meeting=normalizeCompactUtc(fields.meeting);
 const reported=fields.obs===undefined;
 const observed=reported?slackMessageUtc(event.ts):normalizeCompactUtc(fields.obs);
 if(!meeting||!observed||!['email','calendar','crm','slack'].includes(fields.src))return null;
 if(fields.party!==undefined&&!['client','prospect','both'].includes(fields.party))return null;
 const [category,status,summary]=compactTypes[fields.type];
 const move=status==='RESCHEDULED',cancelled=status==='CANCELLED';
 if(cancelled&&(identity.legacy||reported||fields.src!=='calendar'||fields.party!=='both'))return null;
 const next=move?normalizeCompactUtc(fields.new):null;
 // Only the authenticated sender's explicit same-event calendar move can
 // reach the canonical reschedule adapter. Never infer from an accepted invite.
 if(move&&(fields.src!=='calendar'||!next||next===meeting||!fields.party))return null;
 if(!move&&fields.new!==undefined)return null;
 // Validate the ordinary event fields independently of unresolved identity.
 const numericRid=ridToken(fields.rid)?Number(fields.rid):null;
 const record=validateSyncRecord({response_id:numericRid??1,event_id:fields.evt,category,status,
  ...(fields.party?{party:fields.party.toUpperCase()}:{}),meeting_at_utc:meeting,observed_at_utc:observed,
  ...(reported?{observation_basis:'SLACK_REPORTED'}:{}),
  source:fields.src.toUpperCase(),source_ref:ref,summary,
  ...(move?{new_meeting_at_utc:next,calendar_event_id:ref,calendar_verified:true}:cancelled?{calendar_event_id:ref,calendar_verified:true}:{})});
 if(!record)return null;
 if(identity.legacy&&!identity.match)return {mode,record};
 return {mode,record:{...record,response_id:numericRid},identity};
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
 const sdr=newest(rows.filter(e=>e.event_type==='SDR_FOLLOWUP_UPDATE'&&['CONFIRMED','DECLINED','CANCELLED','RESCHEDULE_REQUESTED'].includes(e.status)),'happened_at_utc');
 const corrected=new Set(rows.filter(e=>e.event_type==='VIKTOR_MEETING_UPDATE'&&e.category==='VERIFICATION'&&['CORRECTED','RESOLVED'].includes(e.status)).map(e=>e.correction_event_id));
 const vik=newest(rows.filter(e=>e.event_type==='VIKTOR_MEETING_UPDATE'&&['PROSPECT','BOTH'].includes(e.party)&&!corrected.has(e.external_event_id)&&
    ((e.category==='INVITATION'&&['DECLINED','ACCEPTED','TENTATIVE','NO_RSVP','UNKNOWN'].includes(e.status))||
     (e.category==='MEETING'&&['CONFIRMED','CANNOT_ATTEND','CANCEL_REQUESTED','CANCELLED','RESCHEDULE_REQUESTED','RESCHEDULED'].includes(e.status)))),'happened_at_utc');
 if(!sdr||!vik)return null;
 const negative=['DECLINED','CANNOT_ATTEND','CANCEL_REQUESTED','CANCELLED','RESCHEDULE_REQUESTED'].includes(vik.status);
 const conflict=sdr.status==='CONFIRMED'&&negative||
   ['DECLINED','CANCELLED','RESCHEDULE_REQUESTED'].includes(sdr.status)&&vik.category==='MEETING'&&vik.status==='CONFIRMED';
 if(!conflict)return null;
 return {key:scheduleKey+'|'+sdr.event_id+'|'+vik.event_id,schedule_key:scheduleKey,sdr_event_id:sdr.event_id,viktor_event_id:vik.event_id,sdr_status:sdr.status,viktor_status:vik.status,status:'OPEN'};
}
