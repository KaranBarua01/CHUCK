// /coe-client-verification — assigned-client upload and storage-only tracking.
// Role-driven COE manager mentions: no SDR ATL fallback and no approval inference.
import {openSlackModal,postSlackMessage,postSlackEphemeral,updateSlackMessage}
  from '../../integrations/slack/client.js';
import {readRuntimeValue,writeRuntimeValue} from '../../infrastructure/durableRuntimeState.js';

const CALLBACK='chuck_coe_client_verify_v1';
const SENT_ACTION='chuck_coe_cv_sent_v1';
const CHANNEL='C0BH0CPCF6F';
const SESSION_TTL=3600;
const MAX_BYTES=15*1024*1024;
const clean=x=>String(x??'').trim();
const plain=s=>({type:'plain_text',text:String(s).slice(0,150)});
const key=token=>'coe-client-verification:v1:'+token;
const enabled=env=>clean(env.CHUCK_COE_CV_ENABLED).toLowerCase()==='true';
const rows=r=>Array.isArray(r?.results)?r.results:[];

function loadingView(token,message='Loading your assigned clients...'){
  return {type:'modal',callback_id:'chuck_coe_cv_loading_v1',private_metadata:token,
    title:plain('Client Verification'),close:plain('Close'),
    blocks:[{type:'section',text:{type:'mrkdwn',text:message}}]};
}
function uploadView(token,clients){
  const options=clients.map(c=>({text:plain(c),value:c}));
  return {type:'modal',callback_id:CALLBACK,private_metadata:token,
    title:plain('Client Verification'),submit:plain('Save workbook'),close:plain('Cancel'),
    blocks:[
      {type:'section',text:{type:'mrkdwn',
        text:'Store a researched company workbook for client verification. This does *not* approve the companies.'}},
      {type:'input',block_id:'client',label:plain('Assigned client'),
        element:{type:'static_select',action_id:'client',options,
          placeholder:plain('Select an assigned client')}},
      {type:'input',block_id:'workbook',label:plain('Excel workbook (max 15 MB)'),
        element:{type:'file_input',action_id:'workbook',
          max_files:1,filetypes:['xlsx','xls']}},
      {type:'context',elements:[{type:'mrkdwn',
        text:'CHUCK retains the private R2 file for 30 days. The manager marks when it was sent to the client.'}]}
    ]};
}
async function clientsFor(env,userId){
  if(!env.CHUCK_DATA_DB?.prepare)throw Error('Organization directory unavailable.');
  const canonical=env.CHUCK_CANONICAL_OPS_READS_ENABLED==='true';
  const result=await env.CHUCK_DATA_DB.prepare(canonical
    ? 'SELECT a.account FROM v_canonical_account_team_current a '+
      'JOIN v_canonical_org_people_current p ON p.member_id=? '+
      'WHERE p.active=1 AND a.active=1 AND ? IN '+
      '(a.coe_member_id,a.sdr_member_id,a.apm_member_id,a.pm_member_id,a.atl_member_id) '+
      'ORDER BY a.account COLLATE NOCASE'
    :
    'SELECT m.account FROM account_team_mapping m JOIN org_people p ON p.member_id=? '+
    'WHERE p.active=1 AND m.active=1 AND ? IN '+
    '(m.coe_member_id,m.sdr_member_id,m.apm_member_id,m.pm_member_id,m.atl_member_id) '+
    'ORDER BY m.account COLLATE NOCASE'
  ).bind(userId,userId).all();
  const accounts=[...new Set(rows(result).map(x=>clean(x.account)).filter(Boolean))];
  if(!accounts.length)throw Error('No active client is assigned to your Slack identity.');
  if(accounts.length>100)throw Error('Client dropdown exceeds Slack limit; contact an administrator.');
  return accounts;
}
async function managerIds(env){
  const personSource=env.CHUCK_CANONICAL_OPS_READS_ENABLED==='true'
    ?'v_canonical_org_people_current':'org_people';
  const q=await env.CHUCK_DATA_DB.prepare(
    "SELECT member_id FROM "+personSource+" WHERE team='COE' AND active=1 "+
    "AND role IN ('COE_ATL','COE_TL') ORDER BY role,member_id"
  ).all();
  return [...new Set(rows(q).map(x=>clean(x.member_id))
    .filter(id=>/^[UW][A-Z0-9]{8,16}$/.test(id)))];
}
async function service(env,endpoint,payload){
  if(!env.DATA_ENGINE?.fetch)throw Error('Private Data Engine binding is missing.');
  const response=await env.DATA_ENGINE.fetch(new Request('https://chuck-data-engine'+endpoint,{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)
  }));
  const result=await response.json();
  if(!response.ok||!result.ok)throw Error(clean(result.error||'Client-verification service unavailable.'));
  return result;
}
async function receipt(env,channel,user,message){
  try{await postSlackEphemeral(env.SLACK_BOT_TOKEN,channel,user,message);}
  catch(error){console.warn('Client verification receipt unavailable:',clean(error?.message).slice(0,80));}
}
function messageBlocks(book,mentions){
  return [
    {type:'section',text:{type:'mrkdwn',
      text:'*COE client-verification workbook*\n'+
      '*Client:* '+book.client+'\n*Workbook:* '+book.filename+'\n'+
      '*Uploaded by:* <@'+book.uploadedBy+'>\n*Managers:* '+mentions+
      '\n*Status:* NOT SENT — awaiting manager confirmation.'}},
    {type:'actions',block_id:'coe_cv_actions',elements:[{
      type:'button',action_id:SENT_ACTION,text:plain('Sent to Client'),
      style:'primary',value:book.workbookId
    }]},
    {type:'context',elements:[{type:'mrkdwn',
      text:'File is attached in this thread. Client responses are handled manually here. No automatic approval.'}]}
  ];
}
async function prepareView(env,token,viewId){
  const session=await readRuntimeValue(env,key(token));
  if(!session)return;
  try{
    const clients=await clientsFor(env,session.userId);
    const ready={...session,ready:true,clients};
    await writeRuntimeValue(env,key(token),ready,SESSION_TTL);
    await fetch('https://slack.com/api/views.update',{
      method:'POST',headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,
        'Content-Type':'application/json'},
      body:JSON.stringify({view_id:viewId,view:uploadView(token,clients)})
    }).then(async response=>{
      const data=await response.json();
      if(!response.ok||!data.ok)throw Error('Slack modal update failed.');
    });
  }catch(error){
    const message='*Client verification unavailable:* '+clean(error?.message).slice(0,150);
    await fetch('https://slack.com/api/views.update',{
      method:'POST',headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,
        'Content-Type':'application/json'},
      body:JSON.stringify({view_id:viewId,view:loadingView(token,message)})
    }).catch(()=>{});
  }
}
export async function openCoeClientVerificationCommand(params,env,ctx){
  if(!enabled(env))return {ok:false,error:'COE client verification is not enabled yet.'};
  const userId=clean(params.get('user_id')),triggerId=clean(params.get('trigger_id')),
    channelId=clean(params.get('channel_id')),teamId=clean(params.get('team_id'));
  if(!/^[UW][A-Z0-9]{8,16}$/.test(userId)||!triggerId||!channelId)
    return {ok:false,error:'Invalid signed Slack command identity.'};
  const token=crypto.randomUUID();
  const session={userId,channelId,teamId,ready:false,createdAt:Date.now()};
  if(!await writeRuntimeValue(env,key(token),session,SESSION_TTL))
    return {ok:false,error:'Slack command session storage is unavailable.'};
  const opened=await openSlackModal(env.SLACK_BOT_TOKEN,triggerId,loadingView(token));
  const viewId=clean(opened?.view?.id);
  if(!viewId)return {ok:false,error:'Slack did not open the upload modal.'};
  const task=prepareView(env,token,viewId);
  if(ctx?.waitUntil)ctx.waitUntil(task);else await task;
  return {ok:true};
}
function formError(field,message){
  return {response_action:'errors',errors:{[field]:message}};
}
async function processUpload(env,session,client,fileId){
  const result=await service(env,'/v1/coe/client-verify/upload',{
    actor:session.userId,client,fileId
  });
  if(result.notified){
    await receipt(env,session.channelId,session.userId,'Workbook was already archived and notified: '+result.filename);
    return;
  }
  const managers=await managerIds(env);
  if(!managers.length)throw Error('No active COE manager can receive the verification notification.');
  const mentions=managers.map(id=>'<@'+id+'>').join(' ');
  const book={...result,uploadedBy:session.userId};
  const msg=await postSlackMessage(env.SLACK_BOT_TOKEN,CHANNEL,
    'COE verification for '+result.client+' — '+result.filename+' — '+mentions,
    {blocks:messageBlocks(book,mentions)});
  const threadTs=clean(msg.ts);
  if(!threadTs)throw Error('Slack did not return the verification message timestamp.');
  await service(env,'/v1/coe/client-verify/attach',{
    workbookId:result.workbookId,channel:CHANNEL,threadTs
  });
  await receipt(env,session.channelId,session.userId,
    'Workbook archived and posted in the COE review channel: '+result.filename);
}
async function processSent(env,payload){
  const actor=clean(payload?.user?.id),channel=clean(payload?.channel?.id);
  const ts=clean(payload?.message?.ts||payload?.container?.message_ts);
  const workbookId=clean(payload?.actions?.[0]?.value);
  const result=await service(env,'/v1/coe/client-verify/sent',
    {workbookId,actor,channel,messageTs:ts});
  const due=new Date(result.followupAtUtc).toLocaleString('en-US',
    {timeZone:'America/Chicago',dateStyle:'medium',timeStyle:'short'});
  const sent=new Date(result.sentAtUtc).toLocaleString('en-US',
    {timeZone:'America/Chicago',dateStyle:'medium',timeStyle:'short'});
  const text='*COE client-verification workbook*\n*Workbook:* '+result.filename+
    '\n*Status:* SENT TO CLIENT by <@'+actor+'> on '+sent+
    ' (Central Time)\n*Follow-up:* '+due+' (Central Time, two business days)'+
    '\nClient replies and changes remain a manual Slack-thread conversation.';
  await updateSlackMessage(env.SLACK_BOT_TOKEN,channel,ts,text,{
    blocks:[{type:'section',text:{type:'mrkdwn',text}}]
  });
}
export async function handleCoeClientVerificationInteraction(payload,env,ctx){
  const isSubmit=payload?.type==='view_submission'&&payload?.view?.callback_id===CALLBACK;
  const isSent=payload?.type==='block_actions'&&payload?.actions?.some(a=>a.action_id===SENT_ACTION);
  if(!isSubmit&&!isSent)return {handled:false};
  if(!enabled(env))return {handled:true,responseBody:isSubmit?
    formError('client','Client-verification storage is not enabled.'):{}};
  if(isSent){
    const task=processSent(env,payload).catch(error=>{
      console.warn('COE verification Sent button failed:',clean(error?.message).slice(0,160));
      return receipt(env,clean(payload?.channel?.id),clean(payload?.user?.id),
        'Could not mark workbook sent: '+clean(error?.message).slice(0,150));
    });
    if(ctx?.waitUntil)ctx.waitUntil(task);else await task;
    return {handled:true,responseBody:{}};
  }
  const token=clean(payload?.view?.private_metadata);
  const session=token?await readRuntimeValue(env,key(token)):null;
  if(!session?.ready||Date.now()-session.createdAt>SESSION_TTL*1000||
     session.userId!==clean(payload?.user?.id)||
     (session.teamId&&payload?.team?.id&&session.teamId!==payload.team.id))
    return {handled:true,responseBody:formError('client','Session expired; run /coe-client-verification again.')};
  const values=payload?.view?.state?.values||{};
  const client=clean(values.client?.client?.selected_option?.value);
  if(!session.clients?.includes(client))
    return {handled:true,responseBody:formError('client','Select an assigned active client.')};
  const files=values.workbook?.workbook?.files;
  if(!Array.isArray(files)||files.length!==1)
    return {handled:true,responseBody:formError('workbook','Attach exactly one Excel workbook.')};
  const file=typeof files[0]==='string'?{id:files[0]}:files[0];
  const fileId=clean(file?.id);
  if(!/^F[A-Z0-9]{8,24}$/.test(fileId)||Number(file?.size||0)>MAX_BYTES)
    return {handled:true,responseBody:formError('workbook','Choose a valid Excel workbook under 15 MB.')};
  const task=processUpload(env,session,client,fileId).catch(error=>{
    console.warn('COE verification archival failed:',clean(error?.message).slice(0,150));
    return receipt(env,session.channelId,session.userId,
      'Workbook could not be archived or notified: '+clean(error?.message).slice(0,150));
  });
  if(ctx?.waitUntil)ctx.waitUntil(task);else await task;
  return {handled:true,responseBody:{response_action:'clear'}};
}
