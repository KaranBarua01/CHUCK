// QBO audio: stream from an authenticated Slack source into one authorized
// approval thread, or into a private R2 bucket when explicitly enabled.
// Never publish R2 object URLs; the future LYNX reader must authorize access.
import {qboRecordingFilename} from './recordingNaming.js';
export const MAX_QBO_RECORDING_BYTES=100_000_000;
const slackHost=url=>{
  try{
    const u=new URL(url);
    return u.protocol==='https:'&&
      (u.hostname==='slack.com'||u.hostname.endsWith('.slack.com')) ? u.href : null;
  }catch{return null}
};
const channelId=id=>/^C[A-Z0-9]{8,}$/.test(String(id||''));
async function slackApi(token,method,body){
  const res=await fetch('https://slack.com/api/'+method,{
    method:'POST',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  if(!res.ok)throw Error('Slack '+method+' HTTP '+res.status);
  const data=await res.json();
  if(!data.ok)throw Error('Slack '+method+' failed: '+String(data.error||'unknown').slice(0,110));
  return data;
}
export async function loadSlackRecordingInfo(botToken,fileId){
  if(!botToken||!/^F[A-Za-z0-9_-]{4,}$/.test(String(fileId||'')))
    throw Error('Missing Slack recording file ID or bot token');
  const res=await fetch('https://slack.com/api/files.info?file='+encodeURIComponent(fileId),
    {headers:{Authorization:'Bearer '+botToken}});
  if(!res.ok)throw Error('Slack files.info HTTP '+res.status);
  const value=await res.json();
  if(!value.ok||!value.file)throw Error('Slack files.info failed: '+String(value.error||'no-file').slice(0,110));
  const file=value.file;
  if(file.id!==String(fileId))throw Error('Slack recording source identity mismatch');
  const size=Number(file.size);
  if(!Number.isSafeInteger(size)||size<=0||size>MAX_QBO_RECORDING_BYTES)
    throw Error('Recording must be between 1 byte and 100 MB');
  // Only download from Slack's authenticated file host; no arbitrary URL input.
  if(!slackHost(file.url_private_download||file.url_private))
    throw Error('Slack recording has no trusted private download URL');
  return file;
}
export async function getSharedSlackFileInfo(botToken,fileId){
  if(!botToken||!fileId)return null;
  const res=await fetch('https://slack.com/api/files.info?file='+encodeURIComponent(fileId),
    {headers:{Authorization:'Bearer '+botToken}});
  if(!res.ok)return null;
  const d=await res.json();
  return d?.ok?d.file:null;
}
export async function streamRecordingToSlack(botToken,file,{filename,channels=[],threadTs='',initialComment='',beforeComplete,openArchive}={}){
  if(!botToken||!file)throw Error('Recording source or bot token missing');
  const unique=[...new Set(channels.map(String))];
  if(unique.length<1||unique.length>2||unique.some(id=>!channelId(id)))
    throw Error('Slack recording destinations invalid');
  if(unique.length>1&&threadTs)throw Error('Slack multi-channel recording share cannot use thread_ts');
  const size=Number(file.size);
  if(!Number.isSafeInteger(size)||size<=0||size>MAX_QBO_RECORDING_BYTES)
    throw Error('Recording exceeds 100 MB limit');
  const url=slackHost(file.url_private_download||file.url_private);
  if(!url&&!openArchive)throw Error('Refusing a non-Slack private recording URL');
  if(!/^QBO_[A-Za-z0-9_-]+(?:\.(?:mp3|wav|m4a|mp4|ogg))?$/.test(String(filename||'')))
    throw Error('Recording filename must be a canonical QBO reference');

  let sourceBody;
  try{if(!url)throw Error('Slack source unavailable');const source=await fetch(url,{headers:{Authorization:'Bearer '+botToken}});
    if(!source.ok||!source.body)throw Error('Slack source download HTTP '+source.status);sourceBody=source.body;
  }catch(error){if(!openArchive)throw error;sourceBody=await openArchive()}
  const ticketResponse=await fetch('https://slack.com/api/files.getUploadURLExternal',{
    method:'POST',
    headers:{Authorization:'Bearer '+botToken,'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({filename,length:String(size)})
  });
  if(!ticketResponse.ok)throw Error('Slack upload ticket HTTP '+ticketResponse.status);
  const ticket=await ticketResponse.json();
  if(!ticket.ok||!ticket.upload_url||!ticket.file_id)
    throw Error('Slack upload ticket failed: '+String(ticket.error||'invalid-ticket').slice(0,100));
  if(!slackHost(ticket.upload_url))throw Error('Slack returned an untrusted upload URL');
  // Stream directly between Slack HTTP endpoints. No whole-file buffering,
  // memory-heavy arrayBuffer(), or intermediate R2 storage.
  const uploaded=await fetch(ticket.upload_url,{
    method:'POST',
    headers:{'Content-Type':'application/octet-stream'},
    body:sourceBody,
    duplex:'half'
  });
  if(!uploaded.ok)throw Error('Slack recording stream upload HTTP '+uploaded.status);
  if(beforeComplete)await beforeComplete({upload_file_id:String(ticket.file_id),filename,size});
  const complete=await slackApi(botToken,'files.completeUploadExternal',{
    files:[{id:ticket.file_id,title:filename}],
    ...(unique.length===1?{channel_id:unique[0]}:{channels:unique.join(',')}),
    ...(threadTs?{thread_ts:threadTs}:{}),
    ...(initialComment?{initial_comment:String(initialComment).slice(0,400)}:{})
  });
  const id=String(complete.files?.[0]?.id||'');
  if(id!==String(ticket.file_id))throw Error('Slack returned no matching completed upload receipt');
  return {file_id:id,filename,size,channels:unique};
}

const safePrefix=prefix=>{
  const value=String(prefix||'Recordings/').trim();
  if(!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/$/.test(value))
    throw Error('Invalid R2 QBO recordings prefix');
  return value;
};
// Archive the source Slack file once under a stable, non-public R2 key.
// An object with the same name but different provenance is a conflict, never
// an invitation to overwrite another recording. The original file stays Slack-owned.
export async function streamRecordingToR2(botToken,file,bucket,{responseId,submissionId,prefix='Recordings/',allowHistoricalResponseId=false,sequence=0}={}){
  if(!botToken||!bucket?.head||!bucket?.put)
    throw Error('Private CHUCK_QBO_RECORDINGS R2 bucket binding is missing');
  const historical=allowHistoricalResponseId===true&&!String(submissionId||'').trim()&&/^[1-9]\d{0,15}$/.test(String(responseId))&&Number.isSafeInteger(Number(responseId))&&String(prefix).startsWith('Recordings/Revisions/'+responseId+'/');
  if(!historical&&!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(String(submissionId||'')))
    throw Error('QBO submission identity is invalid for R2');
  const size=Number(file?.size);
  if(!Number.isSafeInteger(size)||size<=0||size>MAX_QBO_RECORDING_BYTES)
    throw Error('R2 recording must be between 1 byte and 100 MB');
  const url=slackHost(file?.url_private_download||file?.url_private);
  if(!url||!/^F[A-Za-z0-9_-]{4,}$/.test(String(file.id||'')))
    throw Error('R2 archive requires a trusted Slack source file');
  const filename=qboRecordingFilename(responseId,file.name||'',sequence);
  const objectKey=safePrefix(prefix)+filename;
  const meta={source_slack_file_id:String(file.id),response_id:String(responseId),...(historical?{}:{submission_id:String(submissionId)})};
  const existing=await bucket.head(objectKey);
  if(existing){
    if(existing.size!==size||
        existing.customMetadata?.source_slack_file_id!==meta.source_slack_file_id||
        existing.customMetadata?.submission_id!==meta.submission_id||
        existing.customMetadata?.response_id!==meta.response_id)
      throw Error('R2 recording key collision: different source metadata');
    return {object_key:objectKey,filename,size,etag:existing.etag||'',existing:true};
  }
  const source=await fetch(url,{headers:{Authorization:'Bearer '+botToken}});
  if(!source.ok||!source.body)throw Error('R2 Slack download HTTP '+source.status);
  const reported=Number(source.headers.get('content-length'));
  let body=source.body,pipe=null;
  // R2 requires a known-length stream. Slack private downloads sometimes omit
  // Content-Length; FixedLengthStream avoids holding up to 100 MB in memory.
  if(!Number.isSafeInteger(reported)||reported!==size){
    if(typeof FixedLengthStream!=='function')
      throw Error('FixedLengthStream required for unknown-length Slack downloads');
    const fixed=new FixedLengthStream(size);
    pipe=source.body.pipeTo(fixed.writable);
    body=fixed.readable;
  }
  const mime=String(file.mimetype||'application/octet-stream').slice(0,90);
  const stored=await bucket.put(objectKey,body,{
    // Do not overwrite keys created by a concurrent or historical operation.
    onlyIf:{etagDoesNotMatch:'*'},
    httpMetadata:{contentType:mime,contentDisposition:'attachment'},
    customMetadata:meta
  });
  if(pipe)await pipe;
  if(!stored){
    const winner=await bucket.head(objectKey);
    if(winner?.size===size&&winner.customMetadata?.source_slack_file_id===meta.source_slack_file_id&&
       winner.customMetadata?.submission_id===meta.submission_id&&winner.customMetadata?.response_id===meta.response_id)
      return {object_key:objectKey,filename,size,etag:winner.etag||'',existing:true};
    throw Error('R2 recording conditional write rejected');
  }
  if(stored.size!==size)throw Error('R2 object size differs from source Slack recording');
  return {object_key:objectKey,filename,size,etag:stored.etag||'',existing:false};
}
