/** Signed Slack interaction handler. The button is a versioned request,
 * not authority. LYNX resolves the live employee and revalidates every write. */
import {openSlackModal,postSlackMessage,openSlackDM} from '../../integrations/slack/client.js';
import {lynxCampaignCall,enqueueCampaignSync} from './slackCampaignProjection.js';
import {enqueueCampaignHome} from './slackCampaignHome.js';
const confirmCodes=new Set(['LIST-02','PREP-01','LAUNCH-01','REVIEW-01','REVIEW-02']);
const contentCodes=new Set(['PLAN-01','PLAN-02','CONTENT-01','CONTENT-02']);
const callback='campaign_task_submit_v1';
const actionByButton={campaign_task_confirm_v1:'complete',campaign_task_block_v1:'block',campaign_task_resume_v1:'resume'};
const plain=text=>({type:'plain_text',text});
const gate=(env,user)=>env.CHUCK_CAMPAIGN_SLACK_ENABLED==='true'&&/^[UW][A-Z0-9]{8,16}$/.test(user||'')&&String(env.CHUCK_CAMPAIGN_SLACK_ALLOWED_USERS||'').split(',').map(x=>x.trim()).includes(user);
function meta(value,user){
  if(typeof value!=='string'||value.length>1200)return null;
  try{
    const m=JSON.parse(value);
    if(!m||m.slackUserId!==user||typeof m.campaignId!=='string'||!/^[1-9]\d*-\d{2}-\d{2}-\d{4}(?:-\d{2})?$/.test(m.campaignId)||m.taskId!==m.campaignId+':TASK:'+m.taskCode||!(confirmCodes.has(m.taskCode)||contentCodes.has(m.taskCode))||!Number.isSafeInteger(m.taskVersion)||m.taskVersion<0||!Number.isSafeInteger(m.rootVersion)||m.rootVersion<0)return null;
    if(m.action!==undefined&&!['complete','block','resume'].includes(m.action))return null;
    return {...m,action:m.action||'complete'};
  }catch{return null;}
}
const input=(id,label,max=3000,multiline=true,optional=false)=>({type:'input',block_id:id,label:plain(label),optional,element:{type:'plain_text_input',action_id:'value',max_length:max,multiline}});
const select=(id,label,options,optional=false)=>({type:'input',block_id:id,label:plain(label),optional,element:{type:'static_select',action_id:'value',options:options.map(x=>({text:plain(x),value:x}))}});
const dateInput={type:'input',block_id:'launch',label:plain('Actual launch date'),element:{type:'datepicker',action_id:'value'}};
export function campaignTaskModal(m){
  const title=plain('Campaign task evidence');
  const blocks=[{type:'section',text:plain('Task: '+m.taskCode+' | Campaign: '+m.campaignId+'. LYNX will validate this submission against the current task and campaign revision.')}];
  if(m.action==='block'||m.action==='resume'){
    blocks.push(input('reason',m.action==='block'?'What is blocking the work?':'Reason for starting / resuming',1000));
  }else if(confirmCodes.has(m.taskCode)){
    blocks.push(input('reason','Evidence / confirmation',1000));
    if(m.taskCode==='LAUNCH-01')blocks.push(dateInput);
    if(m.taskCode==='REVIEW-02')blocks.push(select('decision','Next action',['RETAIN','REFINE','REPLACE','STOP'],true));
  }else if(m.taskCode==='PLAN-01'){
    blocks.push(input('objective','Campaign objective',2000),input('hypothesis','Hypothesis',3000));
  }else if(m.taskCode==='PLAN-02'){
    blocks.push(input('products','Products / capabilities (one per line)'),input('industries','Industries (one per line)'),input('geographies','Geographies (one per line)',3000,true,true),input('qualification','Qualification criteria',3000,true,true));
  }else if(m.taskCode==='CONTENT-01'){
    blocks.push({type:'context',elements:[plain('Publishes the first email draft only. Existing drafts and multi-email sequences belong in LYNX.')]},input('subject','Email subject',300,false),input('body','Email body'),input('instructions','Additional instructions',3000,true,true));
  }else if(m.taskCode==='CONTENT-02'){
    blocks.push({type:'context',elements:[plain('Publishes the first playbook only. Revisions and advanced fields belong in LYNX.')]},input('opening','Opening'),input('valueProposition','Value proposition'),input('discoveryQuestions','Discovery questions (one per line)'),input('callToAction','Call to action'),input('restrictions','Restrictions',3000,true,true),input('additionalInstructions','Additional instructions',3000,true,true));
  }else throw Error('Unsupported campaign task');
  return {type:'modal',callback_id:callback,private_metadata:JSON.stringify({...m,requestId:crypto.randomUUID()}),title,submit:plain('Submit'),close:plain('Cancel'),blocks};
}
export function campaignModalSubmission(m,values){
  const value=id=>String(values?.[id]?.value?.value||'').trim();
  const lines=id=>value(id).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const base={campaignId:m.campaignId,taskId:m.taskId,slackUserId:m.slackUserId,expectedTaskVersion:m.taskVersion,expectedRootVersion:m.rootVersion,requestId:m.requestId};
  if(m.action==='block'||m.action==='resume'){
    const reason=value('reason');if(reason.length<10||reason.length>1000)throw Error('reason');
    return {...base,action:m.action,reason};
  }
  if(confirmCodes.has(m.taskCode)){
    const reason=value('reason');
    if(reason.length<10||reason.length>1000)throw Error('reason');
    const submission={...base,action:'complete',reason};
    if(m.taskCode==='LAUNCH-01'){const d=values?.launch?.value?.selected_date;if(!/^\d{4}-\d{2}-\d{2}$/.test(d||''))throw Error('launch');submission.actualLaunchDate=d;}
    if(m.taskCode==='REVIEW-02'){const decision=values?.decision?.value?.selected_option?.value;if(decision){if(!['RETAIN','REFINE','REPLACE','STOP'].includes(decision))throw Error('decision');submission.decision=decision;}}
    return submission;
  }
  let content;
  const required={
   'PLAN-01':['objective','hypothesis'],'PLAN-02':['products','industries'],
   'CONTENT-01':['subject','body'],'CONTENT-02':['opening','valueProposition','discoveryQuestions','callToAction']
  }[m.taskCode]||[];
  for(const field of required)if(!value(field))throw Error(field);
  if(m.taskCode==='PLAN-01')content={objective:value('objective'),hypothesis:value('hypothesis')};
  else if(m.taskCode==='PLAN-02'){content={products:lines('products'),industries:lines('industries')};if(value('geographies'))content.geographies=lines('geographies');if(value('qualification'))content.qualification=value('qualification');}
  else if(m.taskCode==='CONTENT-01')content={drafts:[{type:'',subject:value('subject'),body:value('body'),instructions:value('instructions')}]};
  else if(m.taskCode==='CONTENT-02')content={opening:value('opening'),valueProposition:value('valueProposition'),discoveryQuestions:lines('discoveryQuestions'),objections:[],callToAction:value('callToAction'),gatekeeper:'',voicemail:'',restrictions:value('restrictions'),additionalInstructions:value('additionalInstructions')};
  else throw Error('task');
  return {...base,action:'content',content};
}
export async function submitAndNotify(env,m,submission,{call=lynxCampaignCall,enqueue=enqueueCampaignSync,openDM=openSlackDM,post=postSlackMessage}={}){
  let message;
  try{await call(env,'submit',submission);message='Campaign submission accepted by LYNX. Your task status reflects the canonical validation receipt, not merely this submission.';}
  catch(e){if(!e.status||e.status===429||e.status>=500)throw e;message=e.status===409?'Campaign or task changed. Open the refreshed card or LYNX and review before resubmitting.':'LYNX did not confirm this submission. Check the task in LYNX before retrying.';}
  try{await enqueue(env,m.campaignId);}catch{message+=' Slack refresh could not be queued; use LYNX for current status.';}
  // Refresh the personal Home only after canonical validation. This is a
  // separate queued read; a failed Home publish cannot replay a business write.
  try{await enqueueCampaignHome(env,m.slackUserId);}catch{message+=' Open CHUCK Home and select Refresh for current status.';}
  const channel=await openDM(env.SLACK_BOT_TOKEN,m.slackUserId);
  await post(env.SLACK_BOT_TOKEN,channel,message,{clientMsgId:submission.requestId});
}
export async function enqueueCampaignSubmission(env,m,submission){
 if(!gate(env,m.slackUserId)||typeof env.CHUCK_REQUEST_PIPELINE?.send!=='function')throw Error('Campaign submission queue unavailable');
 await env.CHUCK_REQUEST_PIPELINE.send({schema:'chuck-request-pipeline-v1',type:'CAMPAIGN_SLACK_SUBMIT',requestId:'campaign-submit:'+submission.requestId,submission,actor:m.slackUserId});
}
export async function processCampaignSubmission(env,job){
 const s=job?.submission;
 if(!s||!gate(env,job.actor)||s.slackUserId!==job.actor||job.requestId!=='campaign-submit:'+s.requestId)return {status:'disabled_or_invalid'};
 await submitAndNotify(env,{campaignId:s.campaignId,slackUserId:s.slackUserId},s);
 return {status:'processed'};
}
export async function handleCampaignTaskInteraction(payload,env,ctx,{open=openSlackModal,submit=enqueueCampaignSubmission}={}){
  const a=payload?.actions?.[0],isOpen=payload?.type==='block_actions'&&Object.hasOwn(actionByButton,a?.action_id||'');
  const isSubmit=payload?.type==='view_submission'&&payload?.view?.callback_id===callback;
  if(!isOpen&&!isSubmit)return {handled:false};
  const user=payload?.user?.id,m=meta(isOpen?a.value:payload.view.private_metadata,user);
  if(!gate(env,user)||!m)return {handled:true,responseBody:isSubmit?{response_action:'clear'}:{}};
  if(isOpen){
    if(m.action!==actionByButton[a.action_id])return {handled:true,responseBody:{}};
    await open(env.SLACK_BOT_TOKEN,payload.trigger_id,campaignTaskModal(m));
    return {handled:true,responseBody:{}};
  }
  if(typeof m.requestId!=='string'||!/^[0-9a-f-]{36}$/i.test(m.requestId))return {handled:true,responseBody:{response_action:'clear'}};
  let submission;
  try{submission=campaignModalSubmission(m,payload.view.state?.values);}
  catch(e){const fields=Object.keys(payload.view.state?.values||{}),field=fields.includes(e.message)?e.message:fields[0]||'reason';return {handled:true,responseBody:{response_action:'errors',errors:{[field]:'Please enter valid evidence.'}}};}
  // Queue acceptance, not waitUntil, makes a submitted form durable. If the
  // queue is unavailable, retain the modal so the employee can retry safely.
  try{await submit(env,m,submission);}
  catch{const field=Object.keys(payload.view.state?.values||{})[0]||'reason';return {handled:true,responseBody:{response_action:'errors',errors:{[field]:'CHUCK could not queue this submission. Please retry.'}}};}
  return {handled:true,responseBody:{}};
}
