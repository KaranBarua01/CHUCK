/** Private CHUCK ATL bridge. LYNX authenticates the browser; CHUCK independently
 * verifies its revocable OTP session, real current cluster and exact QBO owner.
 * No public recording URLs or arbitrary external media fetches. */
import {getMappingDb} from '../../data/db/organization/store.js';
import {loadSlackRecordingInfo,streamRecordingToR2} from './recordingTransport.js';
import {refreshAtlQboCards} from './approvalWorkflow.js';
import {readRecordingReferences} from './recordingReferences.js';
export function atlQboScopeSql(){
 // Used against qbo_records in both the preflight SELECT and the guarded
 // transactional UPDATE. The final CAS rechecks the current hierarchy.
 return "EXISTS(SELECT 1 FROM user_registry manager "+
  "JOIN org_people mp ON mp.member_id=manager.slack_member_id "+
  "JOIN user_reporting_lines r ON r.manager_user_id=manager.user_id AND r.relation_scope='SDR_ATL' AND r.effective_to_utc IS NULL AND r.evidence_status<>'CONFLICT_REVIEW' "+
  "JOIN user_registry owner ON owner.user_id=r.user_id "+
  "JOIN org_people op ON op.member_id=owner.slack_member_id "+
  "JOIN v_canonical_qbo_evidence e ON e.response_id=qbo_records.id "+
  "WHERE manager.slack_member_id=? AND manager.operational_active=1 AND manager.primary_role_code='ATL' AND manager.operational_team='SDR' "+
  "AND mp.active=1 AND mp.role='ATL' AND mp.team='SDR' "+
  "AND owner.operational_active=1 AND owner.primary_role_code='SDR' AND owner.operational_team='SDR' "+
  "AND op.active=1 AND op.role='SDR' AND op.team='SDR' "+
  "AND NOT EXISTS(SELECT 1 FROM user_reporting_lines x WHERE x.user_id=owner.user_id AND x.relation_scope='SDR_ATL' AND x.effective_to_utc IS NULL AND (x.manager_user_id<>manager.user_id OR x.evidence_status='CONFLICT_REVIEW')) "+
  "AND e.sdr_evidence<>'DUPLICATE_INTAKE_REFERENCE' "+
  "AND (e.historically_recorded_sdr_user_id IS NULL OR e.historically_recorded_sdr_user_id=owner.user_id) "+
  "AND (qbo_records.workflow_sdr_member_id=owner.slack_member_id OR (trim(coalesce(qbo_records.workflow_sdr_member_id,''))='' AND coalesce(qbo_records.refresh_run_id,'')<>'CHUCK_SLACK' AND (e.historically_recorded_sdr_user_id=owner.user_id OR (e.current_email_candidate_user_id=owner.user_id AND EXISTS(SELECT 1 FROM sdr_reporting_mapping m WHERE m.sdr_member_id=owner.slack_member_id AND m.atl_member_id=manager.slack_member_id AND m.active=1 AND trim(coalesce(m.sdr_email,''))<>'' AND lower(trim(m.sdr_email))=lower(trim(qbo_records.email))))))) "+
  "AND (trim(coalesce(qbo_records.workflow_atl_member_id,''))='' OR qbo_records.workflow_atl_member_id=manager.slack_member_id) "+
  "AND ((qbo_records.record_type='Meeting' AND qbo_records.qbo='Meeting') OR (qbo_records.record_type='NonMeeting' AND qbo_records.qbo IN ('NDA','RFQ'))) "+
  "AND lower(trim(coalesce(qbo_records.account,'')))<>'test manufacturing' AND lower(trim(coalesce(qbo_records.company_name,'')))<>'test' "+
  "AND NOT (coalesce(qbo_records.refresh_run_id,'')='CHUCK_SLACK' AND (coalesce(qbo_records.workflow_source_channel_id,'')=? OR ?='')))"
}

const clean=v=>String(v??'').trim();
const fileId=v=>/^F[A-Z0-9]{6,127}$/.test(clean(v))?clean(v):null;
const obj=v=>{try{const x=typeof v==='string'?JSON.parse(v):v;return x&&typeof x==='object'&&!Array.isArray(x)?x:{}}catch{return{}}};
const reply=(status,data)=>Response.json({ok:status===200,...data},{status,headers:{'Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff'}});
const fail=(status,error)=>reply(status,{error});
const validId=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
const scopeArgs=(env,actor)=>[actor,env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID||'',env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID||''];
const allowedAudio=type=>/^audio\/[a-z0-9.+-]+$/.test(type)||['video/mp4','video/webm','application/ogg'].includes(type);
const mediaType=(type,name='')=>{
 const mime=clean(type).toLowerCase().split(';')[0];
 if(allowedAudio(mime))return mime;
 if(mime&&mime!=='application/octet-stream')return null;
 return ({mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',mp4:'video/mp4',ogg:'audio/ogg',webm:'audio/webm',aac:'audio/aac'})[clean(name).toLowerCase().split('.').at(-1)]||null;
};
export function parseAtlAudioRange(range,size){
 if(!range)return {offset:0,length:size,partial:false};
 const m=/^bytes=(\d*)-(\d*)$/.exec(range);
 if(!m||(!m[1]&&!m[2])||!Number.isSafeInteger(size)||size<=0)return null;
 const first=m[1]?Number(m[1]):null,last=m[2]?Number(m[2]):null;
 if(first!==null&&!Number.isSafeInteger(first)||last!==null&&!Number.isSafeInteger(last))return null;
 const start=first===null?Math.max(0,size-last):first,end=first===null?size-1:last===null?size-1:Math.min(last,size-1);
 return start>=0&&start<size&&end>=start?{offset:start,length:end-start+1,partial:true}:null;
}
async function currentRow(db,env,input){
 return db.prepare('SELECT * FROM qbo_records WHERE id=? AND '+atlQboScopeSql()).bind(input.id,...scopeArgs(env,input.actor)).first();
}
async function currentActor(db,input,now){
 if(!/^[UW][A-Z0-9]{8,16}$/.test(clean(input.actor))||typeof input.publicId!=='string'||input.publicId.length>100||typeof input.sessionHash!=='string'||input.sessionHash.length>128)return null;
 return db.prepare("SELECT s.created_ms FROM lynx_otp_sessions s JOIN lynx_otp_identities i USING(public_id) JOIN org_people p ON p.member_id=i.slack_member_id AND p.active=1 AND p.role='ATL' AND p.team='SDR' WHERE s.token_hash=? AND s.public_id=? AND i.slack_member_id=? AND i.active=1 AND i.verified_at_utc IS NOT NULL AND s.revoked_ms IS NULL AND s.idle_expires_ms>? AND s.absolute_expires_ms>? LIMIT 1").bind(input.sessionHash,input.publicId,input.actor,now,now).first();
}
const fresh=(actor,now)=>Number.isSafeInteger(actor?.created_ms)&&actor.created_ms<=now&&now-actor.created_ms<=600000;
function audioResponse(body,type,length,range,size){
 const headers={'Content-Type':type,'Content-Length':String(length),'Accept-Ranges':'bytes','Content-Disposition':'inline','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff'};
 if(range.partial)headers['Content-Range']='bytes '+range.offset+'-'+(range.offset+length-1)+'/'+size;
 return new Response(body,{status:range.partial?206:200,headers});
}
async function playRecording(env,row,range){
 const refs=readRecordingReferences({...row,call_recording_url:row.call_recording}),id=fileId(refs.call_recording_file_id);
 if(!id)return fail(404,'No private audio source is recorded');
 const archive=obj(obj(row.workflow_delivery_json).R2_RECORDING),bucket=env.CHUCK_QBO_RECORDINGS;
 if(archive.status==='SENT'&&archive.source_file_id===id&&typeof archive.object_key==='string'&&bucket?.head&&bucket?.get){
  const h=await bucket.head(archive.object_key);
  // Stable submission identity survives integer Response ID migration.
  if(h&&h.customMetadata?.source_slack_file_id===id&&
     (row.workflow_submission_id?h.customMetadata?.submission_id===row.workflow_submission_id:h.customMetadata?.response_id===String(row.id))&&
     h.size===Number(archive.size)&&(!archive.etag||h.etag===archive.etag)){
   const type=mediaType(h.httpMetadata?.contentType,archive.filename),parsed=parseAtlAudioRange(range,h.size);
   if(!type)return fail(415,'Unsupported recording type');
   if(!parsed)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+h.size,'Cache-Control':'no-store'}});
   const audio=await bucket.get(archive.object_key,parsed.partial?{range:{offset:parsed.offset,length:parsed.length}}:{});
   if(audio?.body)return audioResponse(audio.body,type,parsed.length,parsed,h.size);
  }
 }
 // Fall back only to the exact stored Slack file, never an arbitrary URL.
 const file=await loadSlackRecordingInfo(env.SLACK_BOT_TOKEN,id),type=mediaType(file.mimetype,file.name);
 if(!type||file.id!==id)return fail(415,'Unsupported recording type');
 const size=Number(file.size),parsed=parseAtlAudioRange(range,size);
 if(!parsed)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size,'Cache-Control':'no-store'}});
 const u=new URL(file.url_private_download||file.url_private);
 if(u.protocol!=='https:'||u.username||u.password||!(u.hostname==='slack.com'||u.hostname.endsWith('.slack.com')))return fail(404,'Private recording unavailable');
 const res=await fetch(u.href,{headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,...(parsed.partial?{Range:'bytes='+parsed.offset+'-'+(parsed.offset+parsed.length-1)}:{})},redirect:'error'});
 if(!res.ok||!res.body)return fail(503,'Private recording unavailable');
 const actual=mediaType(res.headers.get('Content-Type'),file.name);
 if(!actual)return fail(415,'Unsupported recording response');
 if(parsed.partial&&res.status!==206)return fail(503,'Recording source does not support this range');
 if(parsed.partial&&res.headers.get('Content-Range')!=='bytes '+parsed.offset+'-'+(parsed.offset+parsed.length-1)+'/'+size)return fail(503,'Recording range could not be verified');
 return audioResponse(res.body,type,parsed.length,parsed,size);
}
export function parseAtlRecordingReplacement(value){
 const s=clean(value);
 if(fileId(s))return {fileId:s,url:null};
 try{const u=new URL(s);
  if(u.protocol!=='https:'||u.username||u.password||s.length>2000||/[<>|]/.test(s))return null;
  if(u.hostname==='slack.com'||u.hostname.endsWith('.slack.com')){
   const ids=u.pathname.split('/').map(fileId).filter(Boolean);
   if(ids.length===1)return {fileId:ids[0],url:null};
   if(u.hostname==='files.slack.com')return null;
  }
  return {fileId:null,url:u.href};
 }catch{return null}
}
async function replaceRecording(db,env,input,row,now){
 const version=input.expectedUpdatedAt,reason=input.reason,requestId=input.requestId;
 if(row.qbo!=='Meeting'||row.record_type!=='Meeting'||typeof version!=='string'||version.length>75||typeof reason!=='string'||reason.trim()!==reason||!/^[^\u0000-\u001f]{12,500}$/.test(reason)||typeof requestId!=='string'||!/^[0-9a-f]{32}$/.test(requestId)||input.confirmation!=='REPLACE_RECORDING')return fail(400,'Invalid replacement request');
 const existing=await db.prepare('SELECT record_id,actor_member_id,action FROM qbo_admin_action_audit WHERE request_id=?').bind(requestId).first();
 if(existing)return String(existing.record_id)===input.id&&existing.actor_member_id===input.actor&&existing.action==='edit'?reply(200,{applied:true,already:true}):fail(409,'Request already used');
 if(row.updated_at!==version)return fail(409,'Record changed; reload first');
 const replacement=parseAtlRecordingReplacement(input.replacement);
 if(!replacement)return fail(400,'Supply a trusted Slack audio file ID or an HTTPS recording link');
 const old=readRecordingReferences({...row,call_recording_url:row.call_recording}),delivery=obj(row.workflow_delivery_json);
 const next=replacement.fileId||replacement.url;
 if(next===row.call_recording&&(replacement.fileId||null)===(old.call_recording_file_id||null))return fail(400,'Recording is unchanged');
 let archive=null;
 if(replacement.fileId){
  const file=await loadSlackRecordingInfo(env.SLACK_BOT_TOKEN,replacement.fileId);
  if(file.id!==replacement.fileId||file.is_external||!mediaType(file.mimetype,file.name)||![input.actor,row.workflow_sdr_member_id].filter(Boolean).includes(file.user))return fail(403,'Use an audio file uploaded by you or the verified submitting SDR');
  const duplicate=await db.prepare('SELECT 1 used FROM qbo_records WHERE id<>? AND (call_recording_file_id=? OR call_recording=?) LIMIT 1').bind(input.id,replacement.fileId,replacement.fileId).first();
  if(duplicate)return fail(409,'This recording is already attached to another QBO');
  if(!row.workflow_submission_id)return fail(409,'Historical records can replace external links; private file replacement requires a verified CHUCK submission identity');
  if(env.CHUCK_QBO_R2_ARCHIVE_ENABLED!=='true'||!env.CHUCK_QBO_RECORDINGS)return fail(503,'Private recording archive unavailable');
  const saved=await streamRecordingToR2(env.SLACK_BOT_TOKEN,file,env.CHUCK_QBO_RECORDINGS,{responseId:input.id,submissionId:row.workflow_submission_id,prefix:'Recordings/Revisions/'+input.id+'/'+requestId+'/'});
  archive={status:'SENT',object_key:saved.object_key,filename:saved.filename,size:saved.size,etag:saved.etag,source_file_id:file.id};
 }
 const at=new Date(Math.max(now,Number.isFinite(Date.parse(version))?Date.parse(version)+1:now)).toISOString();
 const marker={status:'PENDING',request_id:requestId,actor_member_id:input.actor,at};
 const revision={request_id:requestId,at,source_file_id:replacement.fileId||null};
 const previous={call_recording:row.call_recording,call_recording_file_id:row.call_recording_file_id,R2_RECORDING:delivery.R2_RECORDING??null};
 const after={call_recording:next,call_recording_file_id:replacement.fileId||null,R2_RECORDING:archive};
 try{
  await db.batch([
   db.prepare("INSERT INTO qbo_admin_field_overrides(record_id,field_name,value_json,active,actor_member_id,reason,modified_at) VALUES(?,'call_recording',?,1,?,?,?) ON CONFLICT(record_id,field_name) DO UPDATE SET value_json=excluded.value_json,active=1,actor_member_id=excluded.actor_member_id,reason=excluded.reason,modified_at=excluded.modified_at").bind(input.id,JSON.stringify(next),input.actor,reason,at),
   db.prepare("UPDATE qbo_records SET call_recording=?,call_recording_file_id=?,updated_at=?,workflow_delivery_json=json_set(coalesce(workflow_delivery_json,'{}'),'$.R2_RECORDING',json(?),'$.ATL_RECORDING_REVISION',json(?),'$.ATL_CONTENT_SYNC',json(?)) WHERE id=? AND updated_at IS ? AND qbo='Meeting' AND record_type='Meeting' AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM qbo_records other WHERE other.id<>qbo_records.id AND (other.call_recording_file_id=? OR other.call_recording=?))) AND "+atlQboScopeSql()).bind(next,replacement.fileId||null,at,JSON.stringify(archive),JSON.stringify(revision),JSON.stringify(marker),input.id,version,replacement.fileId,replacement.fileId,replacement.fileId,...scopeArgs(env,input.actor)),
   db.prepare("INSERT INTO qbo_admin_action_audit(event_id,request_id,record_id,action,actor_member_id,reason,before_json,after_json,recorded_at,guard) VALUES(?,?,?,'edit',?,?,?,?,?,changes())").bind(crypto.randomUUID(),requestId,input.id,input.actor,reason,JSON.stringify(previous),JSON.stringify(after),at)
  ]);
 }catch{return fail(409,'Replacement not committed; original recording remains current. Reload before retrying.')}
 // Recording changes reopen the indexed outbox in the same D1 transaction.
 // Dispatch only the revised QBO; the index protects against a missed enqueue.
 if(row.approved==='Yes'&&row.workflow_submission_id){
  try{const recovery=await import('./qboOpsDeliveryRecovery.js');await recovery.enqueueOpsRecoveryForQbo(env,input.id)}
  catch{console.warn('QBO revised recording event dispatch deferred',input.id)}
 }
 return reply(200,{applied:true});
}
async function syncRecord(db,env,input,row){
 const marker=obj(obj(row.workflow_delivery_json).ATL_CONTENT_SYNC);
 if(!/^[0-9a-f]{32}$/.test(clean(marker.request_id)))return reply(200,{sync:'NO_PENDING_CHANGE'});
 const audit=await db.prepare("SELECT 1 recorded FROM qbo_admin_action_audit WHERE record_id=? AND request_id=? AND action='edit' AND actor_member_id=?").bind(input.id,marker.request_id,marker.actor_member_id).first();
 if(!audit)return fail(409,'Correction audit not found');
 if(['SYNCED','NO_LINKED_MESSAGES','LEGACY_REVIEW_REQUIRED'].includes(marker.status))return reply(200,{sync:marker.status});
 let result;
 try{result=await refreshAtlQboCards(env,input.id,marker)}catch{result={sync:'PENDING'};}
 const latest=await currentRow(db,env,input);
 if(!latest||latest.updated_at!==row.updated_at||obj(obj(latest.workflow_delivery_json).ATL_CONTENT_SYNC).request_id!==marker.request_id)return reply(200,{sync:'PENDING'});
 const status=['SYNCED','NO_LINKED_MESSAGES','LEGACY_REVIEW_REQUIRED'].includes(result.sync)?result.sync:'PENDING';
 await db.prepare("UPDATE qbo_records SET workflow_delivery_json=json_set(workflow_delivery_json,'$.ATL_CONTENT_SYNC',json(?)) WHERE id=? AND updated_at IS ? AND json_extract(workflow_delivery_json,'$.ATL_CONTENT_SYNC.request_id')=? AND "+atlQboScopeSql()).bind(JSON.stringify({...marker,status,checked_at:new Date().toISOString(),updated_cards:Number(result.updated||0)}),input.id,row.updated_at,marker.request_id,...scopeArgs(env,input.actor)).run();
 return reply(200,{sync:status});
}
/** Caller is the existing authenticated internal bridge, never a public route. */
export async function handleAtlQboBridge(env,input,mode,range='',now=Date.now()){
 if(!input||typeof input!=='object'||Array.isArray(input)||!validId(input.id))return fail(400,'Invalid QBO request');
 const keys=['id','actor','publicId','sessionHash',...(mode==='replace-recording'?['expectedUpdatedAt','replacement','reason','requestId','confirmation']:[])];
 if(Object.keys(input).length!==keys.length||keys.some(k=>!(k in input)))return fail(400,'Unexpected QBO fields');
 const db=getMappingDb(env),actor=await currentActor(db,input,now);
 if(!actor)return fail(403,'Verified ATL session required');
 const row=await currentRow(db,env,input);
 if(!row)return fail(404,'QBO is not in your verified cluster');
 if(mode==='recording')return playRecording(env,row,range);
 if(!fresh(actor,now))return fail(403,'Fresh OTP required');
 if(mode==='replace-recording')return replaceRecording(db,env,input,row,now);
 if(mode==='sync')return syncRecord(db,env,input,row);
 return fail(404,'Unknown ATL QBO operation');
}
