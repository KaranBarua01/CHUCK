// CHUCK COE client-verification archive. Private service binding only.
// No approval inference and no CRM/prospecting writes.
import {downloadSlackFile} from '../../integrations/slack/client.js';

// Private attachment upload without logging Slack's short-lived signed upload URL.
async function uploadThreadFile(token,channel,threadTs,filename,bytes){
  const auth='Bearer '+token;
  const start=await fetch('https://slack.com/api/files.getUploadURLExternal',{
    method:'POST',headers:{Authorization:auth,'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({filename,length:String(bytes.byteLength)})
  });
  const initial=await start.json();
  if(!start.ok||!initial.ok||!initial.upload_url||!initial.file_id)
    throw Error('Slack file-upload initialization failed.');
  const binary=await fetch(initial.upload_url,{method:'POST',
    headers:{'Content-Type':'application/octet-stream'},body:bytes});
  if(!binary.ok)throw Error('Slack binary file upload failed.');
  const finish=await fetch('https://slack.com/api/files.completeUploadExternal',{
    method:'POST',headers:{Authorization:auth,'Content-Type':'application/json'},
    body:JSON.stringify({channel_id:channel,thread_ts:threadTs,
      files:[{id:initial.file_id,title:filename}]})
  });
  const done=await finish.json();
  if(!finish.ok||!done.ok)throw Error('Slack file-upload completion failed.');
  return clean(initial.file_id);
}

const CHANNEL='C0BH0CPCF6F';
const MAX_BYTES=15*1024*1024;
const USER=/^[UW][A-Z0-9]{8,16}$/;
const FILE=/^F[A-Z0-9]{8,24}$/;
const ID=/^CV_F[A-Z0-9]{8,24}$/;
const clean=x=>String(x??'').trim();
const active=env=>clean(env.CHUCK_COE_CV_ENABLED).toLowerCase()==='true';
const rows=r=>Array.isArray(r?.results)?r.results:[];
const safeClient=name=>clean(name).normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
  .replace(/[^A-Za-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,64)||'Client';
const isoDay=stamp=>new Date(stamp).toISOString().slice(0,10);
const timeZone='America/Chicago';
const parts=(stamp,zone=timeZone)=>{
  const format=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const p=Object.fromEntries(format.formatToParts(new Date(stamp))
    .filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]));
  return {y:p.year,m:p.month,d:p.day,h:p.hour,min:p.minute,s:p.second};
};
const utcDay=p=>Date.UTC(p.y,p.m-1,p.d);
const fromUtcDay=d=>({y:d.getUTCFullYear(),m:d.getUTCMonth()+1,d:d.getUTCDate()});
const sameWallTimeUtc=(p)=>{
  const wanted=Date.UTC(p.y,p.m-1,p.d,p.h,p.min,p.s);
  let epoch=wanted;
  for(let i=0;i<4;i++){
    const observed=parts(epoch);
    const current=Date.UTC(observed.y,observed.m-1,observed.d,observed.h,observed.min,observed.s);
    epoch+=wanted-current;
  }
  return new Date(epoch).toISOString();
};
export function secondBusinessDayUtc(sentAtUtc){
  const p=parts(sentAtUtc);
  let day=utcDay(p),count=0;
  while(count<2){
    day+=86400000;
    const wd=new Date(day).getUTCDay();
    if(wd!==0&&wd!==6)count++;
  }
  return sameWallTimeUtc({...fromUtcDay(new Date(day)),h:p.h,min:p.min,s:p.s});
}
export function businessDayDate(iso){
  const p=parts(iso);
  return [p.y,String(p.m).padStart(2,'0'),String(p.d).padStart(2,'0')].join('-');
}
function required(env){
  if(!active(env))throw Error('Client verification is not enabled.');
  if(!env.COE_CLEANER_DB?.prepare||!env.CHUCK_DATA_DB?.prepare||!env.CHUCK_COE_CV_R2?.put)
    throw Error('Client verification database or private R2 binding is missing.');
}
async function ownerAccount(env,account,actor){
  if(!USER.test(actor)||!account||account.length>200)return null;
  const row=await env.CHUCK_DATA_DB.prepare(
    'SELECT m.account FROM account_team_mapping m JOIN org_people p ON p.member_id=? '+
    'WHERE p.active=1 AND m.active=1 AND lower(trim(m.account))=lower(trim(?)) '+
    'AND ? IN (m.coe_member_id,m.sdr_member_id,m.apm_member_id,m.pm_member_id,m.atl_member_id) LIMIT 1'
  ).bind(actor,account,actor).first();
  return row?.account||null;
}
async function verifiedManager(env,actor){
  if(!USER.test(actor))return false;
  const row=await env.CHUCK_DATA_DB.prepare(
    "SELECT 1 AS allowed FROM org_people WHERE member_id=? AND active=1 AND team='COE' "+
    "AND role IN ('COE_TL','COE_ATL') LIMIT 1"
  ).bind(actor).first();
  return !!row?.allowed;
}
const metadataSql='SELECT workbook_id,client_name,assigned_member_id,uploaded_by,'+
  'stored_filename,r2_key,notification_channel,notification_ts,channel_file_id,'+
  'sent_at_utc,followup_at_utc FROM ops_client_verification_files WHERE workbook_id=? LIMIT 1';
async function getMetadata(env,workbookId){
  return env.COE_CLEANER_DB.prepare(metadataSql).bind(workbookId).first();
}
export async function archiveClientVerification(env,body={}){
  required(env);
  const actor=clean(body.actor),client=clean(body.client),fileId=clean(body.fileId);
  if(!USER.test(actor)||!FILE.test(fileId)||!client)
    throw Error('Invalid user, client or Slack file reference.');
  const assigned=await ownerAccount(env,client,actor);
  if(!assigned)throw Error('The selected client is not assigned to this active employee.');
  const workbookId='CV_'+fileId;
  const existing=await getMetadata(env,workbookId);
  if(existing)return {ok:true,alreadyExists:true,workbookId,
    filename:existing.stored_filename,client:existing.client_name,channel:CHANNEL,
    notified:!!existing.notification_ts};
  const response=await fetch('https://slack.com/api/files.info?file='+encodeURIComponent(fileId),{
    headers:{Authorization:'Bearer '+clean(env.SLACK_BOT_TOKEN)}
  });
  const info=await response.json();
  if(!response.ok||!info.ok||!info.file)throw Error('Slack file lookup failed.');
  const filename=clean(info.file.name);
  const ext=filename.match(/\.(xlsx|xls)$/i)?.[1]?.toLowerCase();
  if(!ext||!Number.isFinite(Number(info.file.size))||Number(info.file.size)<1||
     Number(info.file.size)>MAX_BYTES)throw Error('Upload one Excel workbook under 15 MB.');
  const {fileData}=await downloadSlackFile(clean(env.SLACK_BOT_TOKEN),{id:fileId});
  const bytes=new Uint8Array(fileData);
  if(!bytes.length||bytes.length>MAX_BYTES)throw Error('Workbook size exceeds the upload limit.');
  const valid=ext==='xlsx'
    ? bytes[0]===0x50&&bytes[1]===0x4b
    : [0xd0,0xcf,0x11,0xe0].every((n,i)=>bytes[i]===n);
  if(!valid)throw Error('The uploaded file does not appear to be a valid Excel workbook.');
  const now=new Date(),stamp=now.toISOString(),day=isoDay(now);
  const storedFilename=safeClient(assigned)+'_CV_'+day+'.'+ext;
  const r2Key='Client Verification Workbooks/'+day+'/'+crypto.randomUUID()+'/'+storedFilename;
  const expiresAt=new Date(now.getTime()+30*86400000).toISOString();
  await env.CHUCK_COE_CV_R2.put(r2Key,bytes,{
    httpMetadata:{contentType:ext==='xlsx'
      ?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/vnd.ms-excel'},
    customMetadata:{workbookId,originalName:filename}
  });
  const db=env.COE_CLEANER_DB;
  try{
    await db.batch([
      db.prepare('INSERT INTO ops_client_verification_files '+
        '(workbook_id,client_name,assigned_member_id,uploaded_by,slack_file_id,'+
        'original_filename,stored_filename,r2_key,size_bytes,uploaded_at_utc,expires_at_utc) '+
        'VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(workbookId,assigned,actor,actor,fileId,filename,storedFilename,r2Key,bytes.length,stamp,expiresAt),
      db.prepare("INSERT INTO ops_sheet_tracking (workbook_id,client_verification_status,updated_by) "+
        "VALUES (?,'NOT_SENT',?)").bind(workbookId,actor)
    ]);
  }catch(error){
    await env.CHUCK_COE_CV_R2.delete(r2Key).catch(()=>{});
    const duplicate=await getMetadata(env,workbookId).catch(()=>null);
    if(duplicate)return {ok:true,alreadyExists:true,workbookId,
      filename:duplicate.stored_filename,client:duplicate.client_name,
      channel:CHANNEL,notified:!!duplicate.notification_ts};
    throw error;
  }
  return {ok:true,alreadyExists:false,workbookId,
    filename:storedFilename,client:assigned,channel:CHANNEL,notified:false};
}
export async function attachVerificationToThread(env,body={}){
  required(env);
  const workbookId=clean(body.workbookId),channel=clean(body.channel),
    threadTs=clean(body.threadTs);
  if(!ID.test(workbookId)||channel!==CHANNEL||!/^\d{10,}\.\d{6}$/.test(threadTs))
    throw Error('Invalid workbook or Slack thread reference.');
  const data=await getMetadata(env,workbookId);
  if(!data)throw Error('Workbook does not exist.');
  if(data.notification_ts)return {ok:true,alreadyAttached:true,threadTs:data.notification_ts};
  const blob=await env.CHUCK_COE_CV_R2.get(data.r2_key);
  if(!blob)throw Error('Workbook has expired or is unavailable.');
  const uploadedFileId=await uploadThreadFile(clean(env.SLACK_BOT_TOKEN),channel,threadTs,
    data.stored_filename,await blob.arrayBuffer());
  await env.COE_CLEANER_DB.prepare(
    'UPDATE ops_client_verification_files SET notification_channel=?,notification_ts=?,'+
    'channel_file_id=? WHERE workbook_id=? AND notification_ts IS NULL'
  ).bind(channel,threadTs,uploadedFileId,workbookId).run();
  return {ok:true,threadTs,slackFileId:uploadedFileId};
}
export async function recordVerificationSent(env,body={}){
  required(env);
  const workbookId=clean(body.workbookId),actor=clean(body.actor),
    channel=clean(body.channel),messageTs=clean(body.messageTs);
  if(!ID.test(workbookId)||channel!==CHANNEL||!await verifiedManager(env,actor))
    throw Error('Only an active COE ATL or COE TL may mark a workbook sent to the client.');
  const data=await getMetadata(env,workbookId);
  if(!data||data.notification_channel!==channel||data.notification_ts!==messageTs)
    throw Error('Verification message is not registered or no longer valid.');
  if(data.sent_at_utc)return {ok:true,alreadySent:true,workbookId,
    sentAtUtc:data.sent_at_utc,followupAtUtc:data.followup_at_utc,filename:data.stored_filename};
  const sentAtUtc=new Date().toISOString();
  const followupAtUtc=secondBusinessDayUtc(sentAtUtc);
  const db=env.COE_CLEANER_DB;
  await db.batch([
    db.prepare('UPDATE ops_client_verification_files SET sent_at_utc=?,followup_at_utc=? '+
      'WHERE workbook_id=? AND sent_at_utc IS NULL')
      .bind(sentAtUtc,followupAtUtc,workbookId),
    db.prepare("UPDATE ops_sheet_tracking SET client_verification_status='AWAITING_REPLY',"+
      'client_shared_date=?,client_followup_due_date=?,updated_by=?,record_version=record_version+1,'+
      "updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') "+
      "WHERE workbook_id=? AND client_verification_status='NOT_SENT'")
      .bind(businessDayDate(sentAtUtc),businessDayDate(followupAtUtc),actor,workbookId)
  ]);
  const updated=await getMetadata(env,workbookId);
  return {ok:true,alreadySent:updated.sent_at_utc!==sentAtUtc,workbookId,
    sentAtUtc:updated.sent_at_utc,followupAtUtc:updated.followup_at_utc,
    filename:updated.stored_filename};
}
