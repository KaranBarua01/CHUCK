// Viktor v2 identity gate. No AI, remote lookup, or inferred identity.
// The sender's RID is a claim. Only canonical meeting records can validate it.
import {calculateQboMeetingTime} from './meetingTime.js';
const normalize=v=>String(v??'').trim().toLowerCase();
const validRid=v=>Number.isSafeInteger(v)&&v>0;
const parsedEvents=row=>{try{const v=JSON.parse(row.journey_events_json||'[]');return Array.isArray(v)?v.map(x=>x?.data).filter(Boolean):[]}catch{return []}};
const slot=(date,time,zone)=>{try{return calculateQboMeetingTime(date,time,zone).utc_iso}catch{return null}};
function matchesAttempt(row,event){
 if(slot(row.actual_date,row.meeting_time,row.time_zone)===event.meeting_at_utc)return true;
 return parsedEvents(row).some(e=>
  e.event_type==='RESCHEDULED'&&(e.old_meeting_utc===event.meeting_at_utc||slot(e.new?.date,e.new?.time,e.new?.timezone)===event.meeting_at_utc));
}
function knownCalendarRef(row,event){
 return event.source==='CALENDAR'&&parsedEvents(row).some(e=>
  e.event_type==='VIKTOR_MEETING_UPDATE'&&e.source==='CALENDAR'&&e.source_ref===event.source_ref||
  e.event_type==='RESCHEDULED'&&e.source==='VIKTOR_CALENDAR'&&e.source_ref===event.source_ref);
}
const eligible=row=>Number(row.is_approved)===1&&row.approval_status==='APPROVED'&&row.qbo_type==='Meeting';
export function decideViktorIdentity(rows,event,identity){
 if(identity.legacy)return {ok:false,reason:'legacy-unverified-match'};
 if(!validRid(event.response_id))return {ok:false,reason:identity.match==='ambiguous'?'sender-ambiguous':'sender-unmatched'};
 // A shared textual client label must not bridge distinct canonical IDs.
 const ids=new Set(rows.map(r=>r.client_id).filter(x=>x!=null));
 if(ids.size>1)return {ok:false,reason:'ambiguous-client'};
 const candidates=rows.filter(r=>Number(r.is_approved)===1);
 const target=candidates.find(r=>r.id===event.response_id&&eligible(r));
 if(!target)return {ok:false,reason:'client-prospect-rid-not-approved-or-mismatch'};
 if(candidates.length===1)return {ok:true,reason:'identity-verified'};
 // Match labels are not evidence. Historical candidates require an
 // independently corroborating unique calendar reference or meeting slot.
 const refs=candidates.filter(r=>knownCalendarRef(r,event));
 if(refs.length)return refs.length===1&&refs[0].id===target.id?{ok:true,reason:'verified-calendar-history'}:{ok:false,reason:'ambiguous-or-conflicting-calendar-history'};
 const attempts=candidates.filter(r=>matchesAttempt(r,event));
 if(attempts.length===1&&attempts[0].id===target.id)return {ok:true,reason:'verified-unique-attempt'};
 return {ok:false,reason:'ambiguous-client-prospect'};
}
export async function checkViktorIdentity(db,event,identity){
 if(identity.legacy||!validRid(event.response_id))return decideViktorIdentity([],event,identity);
 // Prefer canonical client links, including approved aliases. Exact normalized
 // card labels are a fallback for older records without a linked Client ID.
 const client=normalize(identity.client);
 const rows=await db.prepare("SELECT q.id,q.client_id,q.account,q.prospect_email,q.actual_date,q.meeting_time,q.time_zone,q.is_approved,q.updated_at,a.version,a.approval_status,a.qbo_type,a.journey_events_json FROM qbo_records q LEFT JOIN qbo_activity a ON a.response_id=q.id WHERE q.qbo='Meeting' AND q.record_type='Meeting' AND LOWER(TRIM(q.prospect_email))=? AND (LOWER(TRIM(q.account))=? OR q.client_id IN (SELECT client_id FROM client_registry WHERE LOWER(TRIM(account_key))=? OR LOWER(TRIM(display_name))=? UNION SELECT client_id FROM client_verified_aliases WHERE normalized_alias=? UNION SELECT DISTINCT client_id FROM qbo_records WHERE LOWER(TRIM(account))=? AND client_id IS NOT NULL)) AND NOT EXISTS(SELECT 1 FROM qbo_admin_archives ar WHERE ar.record_id=q.id AND ar.restored_at IS NULL) AND LOWER(TRIM(COALESCE(q.account,'')))<>'test manufacturing' AND LOWER(TRIM(COALESCE(q.company_name,'')))<>'test' AND NOT(COALESCE(q.refresh_run_id,'')='CHUCK_SLACK' AND COALESCE(q.workflow_source_channel_id,'')='C0CGFMA9E4E')").bind(normalize(identity.prospect),client,client,client,client,client).all();
 const matches=rows.results||[];
 const decision=decideViktorIdentity(matches,event,identity);
 if(!decision.ok)return decision;
 const target=matches.find(r=>r.id===event.response_id);
 return {...decision,masterUpdatedAt:target.updated_at,activityVersion:target.version};
}
export function inboxPayload(record,identity){
 // Slack publication fallback changes on delivery retries, not on the event.
 const e={...record};
 if(e.observation_basis==='SLACK_REPORTED')delete e.observed_at_utc;
 return JSON.stringify({record:e,identity});
}
export async function claimViktorInbox(db,event,record,identity,{dryRun=false}={}){
 if(dryRun)return {ok:true,status:'pending'};
 const payload=inboxPayload(record,identity),at=new Date().toISOString();
 // Immutable event identity. If persistence is unavailable, fail closed
 // before any QBO or canonical update. Never silently accept a conflicting ID.
 await db.prepare("INSERT INTO viktor_sync_inbox(event_id,payload_json,claimed_response_id,status,reason,channel_id,message_ts,observed_at_utc,created_at_utc,updated_at_utc) VALUES(?,?,?,'pending','awaiting-validation',?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING").bind(record.event_id,payload,record.response_id,event.channel,String(event.ts||''),record.observed_at_utc,at,at).run();
 const row=await db.prepare("SELECT payload_json,status,reason,applied FROM viktor_sync_inbox WHERE event_id=?").bind(record.event_id).first();
 if(!row)throw Error('Viktor inbox claim unavailable');
 if(row.payload_json!==payload)return {ok:false,status:'conflict',reason:'event-id-conflict'};
 return {ok:true,status:row.status,reason:row.reason,applied:Number(row.applied)===1};
}
export async function finishViktorInbox(db,record,result){
 const status=result.ok?'stored':'unresolved';
 const r=await db.prepare("UPDATE viktor_sync_inbox SET status=?,reason=?,applied=?,updated_at_utc=? WHERE event_id=? AND status='pending'").bind(status,result.reason||'stored',result.applied?1:0,new Date().toISOString(),record.event_id).run();
 if(Number(r?.meta?.changes??r?.changes??0)!==1){
  // Concurrent delivery may have finalized the immutable event already.
  const row=await db.prepare("SELECT status,reason,applied FROM viktor_sync_inbox WHERE event_id=?").bind(record.event_id).first();
  if(!row||row.status==='pending')throw Error('Viktor inbox finalization unavailable');
  return {...result,ok:row.status==='stored',retained:true,reason:row.reason,applied:Number(row.applied)===1};
 }
 return {...result,retained:true};
}
