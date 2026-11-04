import { matchIntelClient } from './clientScope.js';
import { postSlackMessage, updateSlackMessage } from '../../integrations/slack/client.js';
// INJ-INT-001: passive, opt-in Circleback collector. This never posts into Slack.
// All queue messages contain identifiers/cursors ONLY, never meeting text.
const CHANNEL='C0BMTE5G97D';
const BOT='U0B4Q20EP71';
const BOT_ID='B0B5ZPWUCBS'; // Verified Circleback Slack app bot ID
const SCHEMA='chuck-request-pipeline-v1';
const HOURS_24=86400;
const MAX_PAGES=30;
const MAX_MESSAGES=400;
const DELAY=90;
const isOn=env=>String(env?.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true';

function isCirclebackSender(message,env) {
  const expectedUser=String(env.CHUCK_INTEL_BOT_USER_ID||BOT);
  const expectedBot=String(env.CHUCK_INTEL_BOT_ID||BOT_ID);
  const user=String(message?.user||'');
  const botId=String(message?.bot_id||message?.bot_id_override||'');
  return user===expectedUser || (!user && botId===expectedBot);
}

function isApprovedParentText(text,env) {
  const t=String(text||'');
  const m=t.match(/<https?:\/\/circleback\.ai\/meetings\/[a-z0-9_-]+\|([^\n]+)>/i);
  return !!(m&&matchIntelClient(m[1].replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/\*/g,''),env));
}

export function captureJobFromSlack(payload,env) {
  if (!isOn(env)) return null;
  const event=payload?.event;
  if (event?.type!=='message'||event?.channel!==String(env.CHUCK_INTEL_CHANNEL_ID||CHANNEL)) return null;
  const subtype=String(event.subtype||'');
  if (subtype && !['bot_message','message_changed','message_deleted','thread_broadcast','reply_broadcast'].includes(subtype)) return null;
  const msg=event.message||event;
  const previous=event.previous_message||{};
  if (subtype==='message_deleted') {
    if (!isCirclebackSender(previous,env)) return null;
  } else if (!isCirclebackSender(msg,env)) return null;
  // Skip unrelated meeting parents before enqueueing API work. Replies must
  // remain eligible because Slack reply events do not carry the parent title.
  // Edited parents retain eligibility if Bremer was in the previous title so
  // the Data Engine can revoke stale source evidence after reclassification.
  const isReply=Boolean(msg.thread_ts||previous.thread_ts||event.thread_ts);
  if(!isReply && subtype!=='message_deleted' &&
      !isApprovedParentText(msg.text,env) && !isApprovedParentText(previous.text,env)) return null;
  const rootTs=String(msg.thread_ts||previous.thread_ts||event.thread_ts||
    (subtype==='message_deleted'?(event.deleted_ts||''):(msg.ts||event.ts||'')));
  if (!/^\d{9,13}\.\d{1,9}$/.test(rootTs)) return null;
  return {
    schema:SCHEMA,type:'CIRCLEBACK_CAPTURE',
    requestId:String(payload.event_id||'').slice(0,120),
    job:{workspaceId:String(payload.team_id||'').slice(0,100),channelId:event.channel,rootTs,jobId:String(payload.event_id||event.ts||rootTs).slice(0,120),runType:'live',
      deletedRoot:subtype==='message_deleted'&&!Boolean(previous.thread_ts||msg.thread_ts||event.thread_ts)}
  };
}

function queue(env) {
  if (!env.CHUCK_REQUEST_PIPELINE?.send) throw new Error('CIRCLEBACK_QUEUE_NOT_CONFIGURED');
  return env.CHUCK_REQUEST_PIPELINE;
}
export async function enqueueCapture(payload,env) {
  const job=captureJobFromSlack(payload,env);
  if (!job) return false;
  if(!job.job.workspaceId)throw new Error('CIRCLEBACK_WORKSPACE_MISSING');
  await queue(env).send(job,{delaySeconds:job.job.deletedRoot?0:DELAY});
  return true;
}
function rateLimitDelay(env) {
  const n=Number(env.CHUCK_INTEL_SLACK_DELAY_SECONDS||75);
  return Number.isFinite(n)?Math.min(600,Math.max(65,Math.floor(n))):75;
}
function configuredToken(env) {
  const token=String(env.CHUCK_INTEL_SLACK_READ_TOKEN||env.SLACK_BOT_TOKEN||'');
  if(!token)throw new Error('CIRCLEBACK_READ_TOKEN_NOT_CONFIGURED');
  return token;
}
async function slackApi(env,method,params,{fetchImpl=fetch}={}) {
  const url=new URL('https://slack.com/api/'+method);
  for(const [key,value] of Object.entries(params))if(value!==''&&value!==null&&value!==undefined)url.searchParams.set(key,String(value));
  const response=await fetchImpl(url.toString(),{method:'GET',headers:{Authorization:'Bearer '+configuredToken(env)}});
  if(response.status===429){
    const error=new Error('CIRCLEBACK_SLACK_RATE_LIMIT');
    error.retryAfterSeconds=Math.max(60,Number(response.headers.get('retry-after')||60));
    throw error;
  }
  if(!response.ok)throw new Error('CIRCLEBACK_SLACK_HTTP_'+response.status);
  const body=await response.json();
  if(!body.ok){
    const code=String(body.error||'unknown_error').replace(/[^a-z0-9_]/gi,'').slice(0,70);
    throw new Error('CIRCLEBACK_SLACK_'+code);
  }
  return body;
}
// Read-only operator diagnostic. Uses the same token CHUCK would use to fetch
// Circleback: the existing automation SLACK_BOT_TOKEN unless overridden.
// It returns capability booleans and IDs only; no message bodies or credentials.
function diagnosticError(error) {
  const code=String(error?.message||'');
  return /^CIRCLEBACK_(?:SLACK_[A-Za-z0-9_]+|READ_TOKEN_NOT_CONFIGURED)$/.test(code)
    ? code : 'CIRCLEBACK_SLACK_DIAGNOSTIC_FAILED';
}
export async function checkCirclebackSlackAccess(env,{fetchImpl=fetch}={}) {
  const channelId=String(env.CHUCK_INTEL_CHANNEL_ID||CHANNEL);
  const tokenSource=env.CHUCK_INTEL_SLACK_READ_TOKEN?'scoped_override':'existing_bot_token';
  const report={ok:false,tokenSource,identity:{ok:false},history:{ok:false},replies:{ok:false}};
  try {
    const response=await slackApi(env,'auth.test',{}, {fetchImpl});
    report.identity={ok:true,workspaceId:String(response.team_id||''),botUserId:String(response.user_id||'')};
  } catch(error) {
    report.identity={ok:false,error:diagnosticError(error)};
    return report;
  }
  let parentTs='';
  try {
    const response=await slackApi(env,'conversations.history',{channel:channelId,limit:30},{fetchImpl});
    report.history={ok:true};
    const parent=(response.messages||[]).find(m=>
      isCirclebackSender(m,env) &&
      /circleback\.ai\/meetings\//i.test(String(m.text||'')) &&
      /^\d{9,13}\.\d{1,9}$/.test(String(m.ts||'')));
    if(parent)parentTs=String(parent.ts);
  } catch(error) {
    report.history={ok:false,error:diagnosticError(error)};
    return report;
  }
  if(!parentTs) {
    report.replies={ok:false,error:'NO_RECENT_CIRCLEBACK_PARENT_TO_TEST'};
    return report;
  }
  try {
    await slackApi(env,'conversations.replies',{channel:channelId,ts:parentTs,limit:1},{fetchImpl});
    report.replies={ok:true};
  } catch(error) {
    report.replies={ok:false,error:diagnosticError(error)};
  }
  report.ok=report.identity.ok&&report.history.ok&&report.replies.ok;
  return report;
}

export async function fetchCompleteThread(env,channelId,rootTs,{fetchImpl=fetch}={}) {
  const messages=[],seen=new Set();
  let cursor='';
  for(let page=0;page<MAX_PAGES;page++){
    const body=await slackApi(env,'conversations.replies',{channel:channelId,ts:rootTs,limit:15,cursor},{fetchImpl});
    for(const msg of body.messages||[]){
      if(!msg.ts||seen.has(String(msg.ts)))continue;
      seen.add(String(msg.ts));
      messages.push({ts:String(msg.ts),thread_ts:String(msg.thread_ts||''),user:isCirclebackSender(msg,env)?String(env.CHUCK_INTEL_BOT_USER_ID||BOT):String(msg.user||''),text:String(msg.text||'').slice(0,60000),deleted:!!msg.deleted});
      if(messages.length>MAX_MESSAGES)throw new Error('CIRCLEBACK_THREAD_TOO_LARGE');
    }
    const next=String(body.response_metadata?.next_cursor||'');
    if(!body.has_more&&!next)return messages;
    if(!next)throw new Error('CIRCLEBACK_THREAD_CURSOR_MISSING');
    if(next===cursor)throw new Error('CIRCLEBACK_THREAD_CURSOR_STALLED');
    cursor=next;
  }
  throw new Error('CIRCLEBACK_THREAD_PAGE_LIMIT');
}
async function dataEngine(env,path,body,{fetchImpl}={}) {
  if (!isOn(env)) throw new Error('CIRCLEBACK_DISABLED');
  if (!env.DATA_ENGINE?.fetch) throw new Error('CIRCLEBACK_DATA_ENGINE_UNAVAILABLE');
  const secret=String(env.CHUCK_INTEL_BRIDGE_TOKEN||'');
  if(secret.length<32)throw new Error('CIRCLEBACK_BRIDGE_TOKEN_NOT_CONFIGURED');
  // This URL is resolved by a Cloudflare service binding, not public internet.
  const response=await env.DATA_ENGINE.fetch(new Request('https://chuck-data-engine/v1/intelligence/circleback/'+path,{
    method:'POST',headers:{'content-type':'application/json','x-chuck-intel-secret':secret},body:JSON.stringify(body)}));
  if(!response.ok)throw new Error('CIRCLEBACK_DATA_ENGINE_HTTP_'+response.status);
  const result=await response.json();
  if(!result?.ok)throw new Error('CIRCLEBACK_DATA_ENGINE_ERROR');
  return result;
}
// Read-only service-binding and shared D1 readiness probe. Does not require
// CHUCK_INTEL_ENABLED=true, and never persists meeting content.
export async function checkCirclebackStorageBridge(env) {
  const result={ok:false,bindingReady:!!env?.DATA_ENGINE?.fetch,bridgeConfigured:false};
  const secret=String(env?.CHUCK_INTEL_BRIDGE_TOKEN||'');
  result.bridgeConfigured=secret.length>=32;
  if(!result.bindingReady||!result.bridgeConfigured)return result;
  try {
    const response=await env.DATA_ENGINE.fetch(new Request(
      'https://chuck-data-engine/v1/intelligence/circleback/check-storage',
      {method:'POST',headers:{'x-chuck-intel-secret':secret,'content-type':'application/json'},body:'{}'}
    ));
    if(response.status===403){
      return {...result,error:'BRIDGE_SECRET_REJECTED'};
    }
    if(response.status!==200&&response.status!==424){
      return {...result,error:'DATA_ENGINE_CHECK_UNAVAILABLE',status:response.status};
    }
    const body=await response.json();
    return {
      ok:response.ok&&body.ok===true,
      bindingReady:true,bridgeConfigured:true,
      databaseBound:body.databaseBound===true,
      schemaReady:body.schemaReady===true,
      retentionConfigured:body.retentionConfigured===true,
      ingestionEnabled:body.ingestionEnabled===true,
      missingTables:Array.isArray(body.missingTables)?body.missingTables.slice(0,5):[],
      ...(body.error?{error:String(body.error).slice(0,80)}:{})
    };
  } catch {
    return {...result,error:'DATA_ENGINE_CHECK_UNAVAILABLE'};
  }
}

export async function checkCirclebackArchiveBridge(env) {
  const secret=String(env?.CHUCK_INTEL_BRIDGE_TOKEN||'');
  if (!env?.DATA_ENGINE?.fetch || secret.length<32)
    return {ok:false,error:'CIRCLEBACK_BRIDGE_NOT_CONFIGURED'};
  const response=await env.DATA_ENGINE.fetch(new Request(
    'https://chuck-data-engine/v1/intelligence/circleback/check-archive',{
      method:'POST',headers:{'x-chuck-intel-secret':secret},
    }));
  return response.json();
}

// Read-only processor readiness through the existing private bridge.
export async function checkCirclebackProcessorBridge(env) {
  const secret=String(env?.CHUCK_INTEL_BRIDGE_TOKEN||'');
  if(!env?.DATA_ENGINE?.fetch||secret.length<32)
    return {ok:false,error:'CIRCLEBACK_BRIDGE_NOT_CONFIGURED'};
  try {
    const response=await env.DATA_ENGINE.fetch(new Request(
      'https://chuck-data-engine/v1/intelligence/circleback/check-processor',{
        method:'POST',headers:{'x-chuck-intel-secret':secret}
      }));
    if(response.status!==200&&response.status!==424)
      return {ok:false,error:'PROCESSOR_BRIDGE_UNAVAILABLE',httpStatus:response.status};
    const report=await response.json();
    return {ok:response.ok&&report.ok===true,
      engineBound:report.engineBound===true,
      archiveBound:report.archiveBound===true,
      databaseBound:report.databaseBound===true,
      autoProcessingEnabled:report.autoProcessingEnabled===true,
      globalCollectionEnabled:report.globalCollectionEnabled===true,
      rulesetVersion:String(report.rulesetVersion||'')};
  } catch {
    return {ok:false,error:'PROCESSOR_BRIDGE_UNAVAILABLE'};
  }
}

// CI-403: authenticated, manual-only connected graph operator bridge.
// Identifiers and hashes only for start/advance; no public graph endpoint.
export async function runConnectedPilot(env,mode,input={}){
 if(!['start','advance','status','read'].includes(mode))
  throw Error('CONNECTED_BRIDGE_INVALID_MODE');
 if(['start','advance'].includes(mode)&&
  (String(env?.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true'||
   String(env?.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true'))
  throw Error('CONNECTED_PILOT_REQUIRES_GLOBAL_INGESTION_OFF');
 const secret=String(env?.CHUCK_INTEL_BRIDGE_TOKEN||'');
 if(!env?.DATA_ENGINE?.fetch||secret.length<32)throw Error('CONNECTED_BRIDGE_NOT_CONFIGURED');
 const response=await env.DATA_ENGINE.fetch(new Request(
  'https://chuck-data-engine/v1/intelligence/circleback/connected-'+mode,{
   method:'POST',headers:{'content-type':'application/json','x-chuck-intel-secret':secret},
   body:JSON.stringify(input)
  }));
 return {httpStatus:response.status,
  body:await response.json().catch(()=>({ok:false,error:'CONNECTED_BRIDGE_BAD_RESPONSE'}))};
}

// SI-503: operator-authenticated manual strategy flow. This proxy never
// holds intelligence in Automation or forwards credentials to external URLs.
export async function runStrategicPilot(env,mode,input={}){
 const accepted=new Set(['start','advance','status','read','history',
  'review-read','review-record']);
 if(!accepted.has(mode))throw Error('STRATEGY_BRIDGE_INVALID_MODE');
 if(String(env?.CHUCK_STRATEGY_PILOT_ENABLED||'').toLowerCase()!=='true')
  throw Error('STRATEGY_BRIDGE_PILOT_DISABLED');
 if(['start','advance','review-record'].includes(mode)&&
    ['CHUCK_INTEL_ENABLED','CHUCK_CB_EVIDENCE_ENABLED',
     'CHUCK_INTEL_PROCESS_ENABLED'].some(x=>
      String(env?.[x]||'').toLowerCase()==='true'))
  throw Error('STRATEGY_BRIDGE_REQUIRES_INGESTION_OFF');
 const secret=String(env?.CHUCK_INTEL_BRIDGE_TOKEN||'');
 if(!env?.DATA_ENGINE?.fetch||secret.length<32)
  throw Error('STRATEGY_BRIDGE_NOT_CONFIGURED');
 const response=await env.DATA_ENGINE.fetch(new Request(
  'https://chuck-data-engine/v1/intelligence/circleback/strategy-'+mode,{
   method:'POST',headers:{'content-type':'application/json',
    'x-chuck-intel-secret':secret},body:JSON.stringify(input)
  }));
 return {httpStatus:response.status,
  body:await response.json().catch(()=>({ok:false,error:'STRATEGY_BRIDGE_BAD_RESPONSE'}))};
}

// Admin-only manual pilot bridge. No queue, cron, Slack writeback or
// automatic background activity. Each request addresses one thread root.
export async function runSingleBremerPilot(env,{rootTs,expectedHash='',mode='preview'}={},{
  fetchImpl=fetch
}={}) {
  const ts=String(rootTs||'');
  if (!/^\d{9,13}\.\d{1,9}$/.test(ts) ||
      !['preview','diagnose','collect','process'].includes(mode))
    throw new Error('CIRCLEBACK_PILOT_INPUT_INVALID');
  if (['collect','process'].includes(mode) && !/^[a-f0-9]{64}$/.test(String(expectedHash||'')))
    throw new Error('CIRCLEBACK_PILOT_SOURCE_HASH_REQUIRED');
  if (isOn(env) || String(env?.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true')
    throw new Error('CIRCLEBACK_PILOT_REQUIRES_GLOBAL_INGESTION_OFF');
  if (!env?.DATA_ENGINE?.fetch)throw new Error('CIRCLEBACK_DATA_ENGINE_UNAVAILABLE');
  const secret=String(env.CHUCK_INTEL_BRIDGE_TOKEN||'');
  if(secret.length<32)throw new Error('CIRCLEBACK_BRIDGE_TOKEN_NOT_CONFIGURED');
  // Derive the workspace from the deployed bot rather than trusting an
  // operator-supplied workspace ID.
  const auth=await slackApi(env,'auth.test',{}, {fetchImpl});
  const workspaceId=String(auth.team_id||'');
  if(!/^T[A-Z0-9]+$/.test(workspaceId)) throw new Error('CIRCLEBACK_WORKSPACE_INVALID');
  const response=await env.DATA_ENGINE.fetch(new Request(
    'https://chuck-data-engine/v1/intelligence/circleback/pilot-'+mode,{
      method:'POST',headers:{'content-type':'application/json','x-chuck-intel-secret':secret},
      body:JSON.stringify({workspaceId,channelId:CHANNEL,rootTs:ts,
        ...(['collect','process'].includes(mode)?{expectedHash:String(expectedHash)}:{})})
    }));
  const body=await response.json().catch(()=>({ok:false,error:'PILOT_DATA_ENGINE_RESPONSE_INVALID'}));
  return {httpStatus:response.status,body};
}

export async function processCapture(job,env,{fetchImpl=fetch,acknowledge=acknowledgeCircleback}={}) {
  if(!isOn(env))return {ok:true,status:'disabled'};
  if(!job?.workspaceId||job.channelId!==String(env.CHUCK_INTEL_CHANNEL_ID||CHANNEL))throw new Error('CIRCLEBACK_CAPTURE_IDENTITY_INVALID');
  if (String(env.CHUCK_CB_EVIDENCE_ENABLED||'')==='true') {
    // Routing layer sends identifiers only; Data Engine retrieves full Slack
    // message objects directly and writes R2/D1. No meeting bodies traverse it.
    const result=await dataEngine(env,job.deletedRoot?'evidence-remove':'evidence-collect',{
      workspaceId:job.workspaceId,channelId:job.channelId,rootTs:job.rootTs,
      jobId:String(job.jobId||job.workspaceId+':'+job.rootTs),
      runType:job.runType||'live'
    });
    // Receipt is strictly post-commit: a failed R2/D1 archive never
    // acknowledges successful storage. Historical backfills do not post.
    if(!job.deletedRoot && job.runType==='live' &&
      ['created','updated','unchanged'].includes(result.status) &&
      String(env.CHUCK_INTEL_CONFIRM_ENABLED||'false').toLowerCase()==='true') {
      await acknowledge(env,job,result);
    }
    return result;
  }
  if(job.deletedRoot){
    return dataEngine(env,'remove',{workspaceId:job.workspaceId,channelId:job.channelId,rootTs:job.rootTs});
  }
  const messages=await fetchCompleteThread(env,job.channelId,job.rootTs,{fetchImpl});
  if(!messages.length)throw new Error('CIRCLEBACK_THREAD_EMPTY');
  const result=await dataEngine(env,'ingest',{workspaceId:job.workspaceId,channelId:job.channelId,rootTs:job.rootTs,messages,jobId:String(job.jobId||job.workspaceId+':'+job.rootTs),runType:job.runType||'live',
    circlebackBotUserId:String(env.CHUCK_INTEL_BOT_USER_ID||BOT),allowedChannelId:String(env.CHUCK_INTEL_CHANNEL_ID||CHANNEL)});
  if(result.meetingId && ['created','updated','unchanged'].includes(result.status) &&
     job.runType==='live' && String(env.CHUCK_INTEL_CONFIRM_ENABLED||'false').toLowerCase()==='true') {
    await acknowledgeCircleback(env,job,result);
  }
  return result;
}
// Reconcile an acknowledged-but-unrecorded Slack post after a queue retry.
// Only our own configured bot's replies to this thread may count as receipts.
// Read-only reconciliation is bounded and never inspects other channels.
async function findCirclebackReceipt(env,job,meetingId,{fetchImpl=fetch}={}) {
  const ourBot=String(env.CHUCK_SLACK_BOT_USER_ID||'');
  if(!ourBot) throw new Error('CIRCLEBACK_CONFIRM_BOT_USER_ID_REQUIRED');
  let cursor='';
  for(let page=0;page<MAX_PAGES;page++){
    const response=await slackApi(env,'conversations.replies',{
      channel:job.channelId,ts:job.rootTs,limit:100,cursor
    },{fetchImpl});
    for(const msg of response.messages||[]){
      if(String(msg.user||'')!==ourBot || String(msg.thread_ts||'')!==job.rootTs)continue;
      const content=String(msg.text||'');
      const receiptHeader=/^(?:CHUCK: Circleback summary received and archived|CHUCK Market Intelligence: processed and saved to DB)/.test(content);
      if(receiptHeader && content.split(String.fromCharCode(10)).some(line=>
        line==='Meeting ID: '+meetingId || line==='Intelligence ID: '+meetingId))
        return String(msg.ts||'');
    }
    const next=String(response.response_metadata?.next_cursor||'');
    if(!response.has_more && !next)return '';
    if(!next || next===cursor)throw new Error('CIRCLEBACK_CONFIRM_RECONCILIATION_INCOMPLETE');
    cursor=next;
  }
  throw new Error('CIRCLEBACK_CONFIRM_RECONCILIATION_PAGE_LIMIT');
}
export async function acknowledgeCircleback(env,job,result,{
  post=postSlackMessage,update=updateSlackMessage,fetchImpl=fetch
}={}) {
  if(!result.meetingId || !result.clientId) return {status:'skipped'};
  if(!env.SLACK_BOT_TOKEN)throw new Error('CIRCLEBACK_CONFIRM_BOT_TOKEN_MISSING');
  const text=[
    'CHUCK: Circleback summary received and archived',
    'Client: '+result.clientId,
    'Meeting ID: '+result.meetingId,
    'Source thread: '+job.rootTs,
    'Messages archived: '+Number(result.sourceMessages||0),
    'Intelligence processing: separate; not confirmed by this receipt'
  ].join(String.fromCharCode(10));
  const saved=await dataEngine(env,'confirmation-state',{meetingId:result.meetingId});
  if(saved.messageTs){
    if(result.status==='unchanged')return {status:'unchanged',ts:saved.messageTs};
    await update(env.SLACK_BOT_TOKEN,job.channelId,saved.messageTs,text);
    return {status:'updated',ts:saved.messageTs};
  }
  // If Slack accepted a prior post but D1 confirmation-record failed, search
  // our own thread before ever posting again. A read error fails closed.
  const existing=await findCirclebackReceipt(env,job,result.meetingId,{fetchImpl});
  if(existing) {
    await update(env.SLACK_BOT_TOKEN,job.channelId,existing,text);
    await dataEngine(env,'confirmation-record',{meetingId:result.meetingId,messageTs:existing});
    return {status:'recovered',ts:existing};
  }
  const posted=await post(env.SLACK_BOT_TOKEN,job.channelId,text,{threadTs:job.rootTs});
  if(!/^[0-9]{9,13}[.][0-9]{1,9}$/.test(String(posted.ts||'')))
    throw new Error('CIRCLEBACK_CONFIRM_POST_ID_MISSING');
  await dataEngine(env,'confirmation-record',{meetingId:result.meetingId,messageTs:posted.ts});
  return {status:'created',ts:posted.ts};
}

export async function beginBackfill(env,{fetchImpl=fetch}={}) {
  if(!isOn(env))throw new Error('CIRCLEBACK_DISABLED');
  // Use a configured team ID when available; otherwise discover it from the
  // existing authorized Slack read token to avoid additional user setup.
  let workspaceId=String(env.CHUCK_INTEL_WORKSPACE_ID||'');
  if(!workspaceId){
    const auth=await slackApi(env,'auth.test',{}, {fetchImpl});
    workspaceId=String(auth.team_id||'');
  }
  if (!/^T[A-Z0-9]+$/.test(workspaceId)) throw new Error('CIRCLEBACK_WORKSPACE_NOT_CONFIGURED');
  const now=Math.floor(Date.now()/1000),today=new Date().toISOString().slice(0,10);
  const runId='circleback-bremer-'+today;
  const saved=await dataEngine(env,'backfill-state',{runId});
  if(saved.done)return {ok:true,status:'already-complete',runId};
  const oldest=saved.oldest||String(now-30*HOURS_24);
  await queue(env).send({schema:SCHEMA,type:'CIRCLEBACK_BACKFILL_PAGE',requestId:runId,
    job:{runId,oldest,latest:String(now),cursor:saved.cursor||'',workspaceId}});
  return {ok:true,status:'queued',runId,oldest};
}
export async function processBackfillPage(job,env,{fetchImpl=fetch}={}) {
  if(!isOn(env))return {ok:true,status:'disabled'};
  if(!job?.runId||!job?.workspaceId||!/^\d{9,13}$/.test(String(job.oldest)))throw new Error('INVALID_BACKFILL_JOB');
  const body=await slackApi(env,'conversations.history',{
    channel:String(env.CHUCK_INTEL_CHANNEL_ID||CHANNEL),oldest:job.oldest,latest:job.latest,
    limit:15,cursor:job.cursor||''
  },{fetchImpl});
  const eligible=(body.messages||[]).filter(m=>{
    const text=String(m.text||'');
    return isCirclebackSender(m,env) &&
      isApprovedParentText(text,env) &&
      /^\d{9,13}\.\d{1,9}$/.test(String(m.ts||''));
  });
  let count=0;
  for(const [i,m] of eligible.entries()){
    await queue(env).send({schema:SCHEMA,type:'CIRCLEBACK_CAPTURE',requestId:job.runId+':'+m.ts,
      job:{workspaceId:job.workspaceId,channelId:String(env.CHUCK_INTEL_CHANNEL_ID||CHANNEL),rootTs:String(m.ts),deletedRoot:false,jobId:job.runId+':'+m.ts,runType:'backfill'}},
      {delaySeconds:Math.min(23*3600,rateLimitDelay(env)*(i+1))});
    count++;
  }
  const next=String(body.response_metadata?.next_cursor||'');
  if(body.has_more&&!next)throw new Error('CIRCLEBACK_BACKFILL_CURSOR_MISSING');
  if(next&&next===job.cursor)throw new Error('CIRCLEBACK_BACKFILL_CURSOR_STALLED');
  const done=!next;
  // If continuation enqueue fails, operator can resume using the last checkpoint.
  await dataEngine(env,'checkpoint',{runId:job.runId,cursor:next,oldest:job.oldest,done});
  if(!done)await queue(env).send({schema:SCHEMA,type:'CIRCLEBACK_BACKFILL_PAGE',requestId:job.runId,
    job:{...job,cursor:next}},{delaySeconds:rateLimitDelay(env)});
  return {ok:true,status:done?'complete':'continuing',queuedMeetings:count};
}
export async function pruneCircleback(env) {
  return dataEngine(env,'prune',{});
}