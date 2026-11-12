// Secure streaming re-share: one bot-owned Slack recording copy can be shared
// with the ATL and Approval channels. No R2 or public file URLs required.
// Multi-channel shares appear as Slack file posts outside the Meeting threads;
// both original Meeting threads receive the resulting private file permalink.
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
export async function streamRecordingToSlack(botToken,file,{filename,channels=[],threadTs='',initialComment=''}={}){
  if(!botToken||!file)throw Error('Recording source or bot token missing');
  const unique=[...new Set(channels.map(String))];
  if(unique.length<1||unique.length>2||unique.some(id=>!channelId(id)))
    throw Error('Slack recording destinations invalid');
  if(unique.length>1&&threadTs)throw Error('Slack multi-channel recording share cannot use thread_ts');
  const size=Number(file.size);
  if(!Number.isSafeInteger(size)||size<=0||size>MAX_QBO_RECORDING_BYTES)
    throw Error('Recording exceeds 100 MB limit');
  const url=slackHost(file.url_private_download||file.url_private);
  if(!url)throw Error('Refusing a non-Slack private recording URL');
  if(!/^QBO_[A-Za-z0-9_-]+(?:\.(?:mp3|wav|m4a|mp4|ogg))?$/.test(String(filename||'')))
    throw Error('Recording filename must be a canonical QBO reference');

  const source=await fetch(url,{headers:{Authorization:'Bearer '+botToken}});
  if(!source.ok||!source.body)throw Error('Slack source download HTTP '+source.status);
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
    body:source.body,
    duplex:'half'
  });
  if(!uploaded.ok)throw Error('Slack recording stream upload HTTP '+uploaded.status);
  const complete=await slackApi(botToken,'files.completeUploadExternal',{
    files:[{id:ticket.file_id,title:filename}],
    ...(unique.length===1?{channel_id:unique[0]}:{channels:unique.join(',')}),
    ...(threadTs?{thread_ts:threadTs}:{}),
    ...(initialComment?{initial_comment:String(initialComment).slice(0,400)}:{})
  });
  const id=String(complete.files?.[0]?.id||ticket.file_id);
  return {file_id:id,filename,size,channels:unique};
}
