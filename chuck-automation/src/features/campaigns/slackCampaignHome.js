/** On-demand personal campaign workspace. No task database, periodic refresh,
 * or independent mutation path. LYNX supplies authoritative task snapshots. */
import {lynxCampaignCall,validateSnapshot} from './slackCampaignProjection.js';
const userPattern=/^[UW][A-Z0-9]{8,16}$/;
const campaignPattern=/^[1-9]\d*-\d{2}-\d{2}-\d{4}(?:-\d{2})?$/;
const maxCampaigns=12,pageSize=20;
const roles=new Set(['PM','ATL','COE','COE_ATL','COE_TL']);
const roleNames={PM:'Account manager',ATL:'ATL',COE:'COE',COE_ATL:'COE ATL',COE_TL:'COE TL'};
const enabled=env=>env.CHUCK_CAMPAIGN_HOME_ENABLED==='true'&&env.CHUCK_CAMPAIGN_SLACK_ENABLED==='true';
const allowed=(env,user)=>userPattern.test(user||'')&&String(env.CHUCK_CAMPAIGN_SLACK_ALLOWED_USERS||'').split(',').map(x=>x.trim()).includes(user);
const plain=text=>({type:'plain_text',text:String(text).slice(0,3000),emoji:true});
const header=text=>({type:'header',text:plain(text)});
const section=text=>({type:'section',text:plain(text)});
const button=(action_id,label,extra={})=>({type:'button',action_id,text:plain(label),...extra});
const refresh=(filter='OPEN',page=0)=>button('campaign_home_refresh_v1','Refresh',{value:JSON.stringify({filter,page})});
const divider=()=>({type:'divider'});
const textValue=(x,max)=>String(x??'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,max);
const filters=new Set(['OPEN','COMPLETED','ALL']);
const state=(filter,page)=>({filter:filters.has(filter)?filter:'OPEN',page:Number.isSafeInteger(page)&&page>=0&&page<=100?page:0});
const campaignUrl=t=>'https://lynx.injindiaops.workers.dev/story/client/'+t.clientId+'?'+new URLSearchParams({view:'campaigns',campaign:t.campaignId});
const localToday=(now)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const isComplete=t=>t.status==='COMPLETED'&&t.validatedComplete===true;
const dueDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const validTask=t=>t.authorized===true&&t.simulation===false&&t.activeClient===true&&Number.isSafeInteger(t.clientId)&&t.clientId>0&&t.campaignId.startsWith(t.clientId+'-')&&dueDate(t.dueDate)&&(!t.startDate||dueDate(t.startDate))&&typeof t.title==='string'&&typeof t.client==='string'&&typeof t.campaign==='string'&&typeof t.validatedComplete==='boolean';
const identitySql="SELECT u.user_id,u.display_name,u.primary_role_code FROM user_registry u JOIN org_people p ON p.member_id=u.slack_member_id AND p.active=1 AND p.role=u.primary_role_code WHERE u.slack_member_id=? AND u.operational_active=1 AND u.primary_role_code IN ('PM','ATL','COE','COE_ATL','COE_TL') AND EXISTS(SELECT 1 FROM lynx_otp_identities i WHERE i.slack_member_id=u.slack_member_id AND i.active=1) AND NOT EXISTS(SELECT 1 FROM user_registry d WHERE d.slack_member_id=u.slack_member_id AND d.user_id<>u.user_id) LIMIT 2";
const candidateSql="SELECT r.campaign_id,r.record_version FROM campaign_records r JOIN client_registry c USING(client_id) WHERE r.record_type='CAMPAIGN' AND r.status IN ('DRAFT','PLANNING','PROSPECTING','LIVE','IN_REVIEW') AND c.operational_active=1 AND coalesce(json_extract(r.payload_json,'$.simulation'),0)=0 AND lower(trim(c.account_key))<>'test manufacturing' AND (EXISTS(SELECT 1 FROM campaign_records t WHERE t.campaign_id=r.campaign_id AND t.record_type='TASK' AND t.owner_user_id=?) OR (? IN ('COE','COE_ATL','COE_TL','ATL') AND EXISTS(SELECT 1 FROM v_client_team_assignment_rows a WHERE a.client_id=r.client_id AND a.responsibility=CASE WHEN ?='ATL' THEN 'ATL' ELSE 'COE' END AND a.user_id=? AND a.effective_to_utc IS NULL AND a.evidence_status IS NOT NULL AND a.evidence_status<>'CONFLICT_REVIEW'))) ORDER BY r.campaign_id LIMIT 13";
async function rows(db,sql,args){
 const r=await db.prepare(sql).bind(...args).all();
 if(!r.success||!Array.isArray(r.results))throw Error('campaign_home_read_unavailable');
 return r.results;
}
async function identity(env,user){
 if(!allowed(env,user))return null;
 const found=await rows(env.CHUCK_DATA_DB,identitySql,[user]);
 const p=found.length===1?found[0]:null;
 return p&&Number.isSafeInteger(p.user_id)&&p.user_id>0&&roles.has(p.primary_role_code)?p:null;
}
async function candidates(env,p){
 const found=await rows(env.CHUCK_DATA_DB,candidateSql,[p.user_id,p.primary_role_code,p.primary_role_code,p.user_id]);
 if(found.length>maxCampaigns+1||found.some(x=>!campaignPattern.test(x.campaign_id)||!Number.isSafeInteger(x.record_version))||new Set(found.map(x=>x.campaign_id)).size!==found.length)throw Error('campaign_home_invalid_candidates');
 return found;
}
/** D1 locates only potentially assigned campaigns. Canonical service independently
 * resolves task authority, completion evidence, schedule, and current recipients. */
export async function readCampaignHome(env,user,{call=lynxCampaignCall}={}){
 if(!enabled(env))return {employee:null,tasks:[],disabled:true};
 const p=await identity(env,user);
 if(!p)return {employee:null,tasks:[]};
 const roots=await candidates(env,p),limited=roots.length>maxCampaigns,tasks=[];
 const visible=roots.slice(0,maxCampaigns);
 for(let i=0;i<visible.length;i+=3){
  const snapshots=await Promise.all(visible.slice(i,i+3).map(async root=>{
   const s=await call(env,'snapshot',{campaignId:root.campaign_id});
   const all=validateSnapshot(s,root.campaign_id,env);
   if(!s.eligible||s.rootVersion!==root.record_version)throw Error('campaign_home_snapshot_changed');
   return all.filter(t=>t.slackUserId===user&&t.assigneeId===p.user_id&&t.assigneeRole===p.primary_role_code).map(t=>{
    if(!validTask(t))throw Error('campaign_home_invalid_task');
    return {...t,lynxUrl:campaignUrl(t)};
   });
  }));
  tasks.push(...snapshots.flat());
 }
 const current=await identity(env,user);
 if(!current)return {employee:null,tasks:[]};
 if(current.user_id!==p.user_id||current.primary_role_code!==p.primary_role_code||JSON.stringify(await candidates(env,current))!==JSON.stringify(roots))throw Error('campaign_home_scope_changed');
 if(new Set(tasks.map(t=>t.taskId)).size!==tasks.length)throw Error('campaign_home_duplicate_task');
 return {employee:current,tasks,limited};
}
function top(message){
 return {type:'home',blocks:[header('CHUCK | My Workspace'),section(message),{type:'actions',elements:[refresh(),button('campaign_task_lynx','Open LYNX',{url:'https://lynx.injindiaops.workers.dev/'})]}]};
}
export function campaignHomeView(model,{filter='OPEN',page=0,now=new Date()}={}){
 if(!model.employee)return top(model.disabled?'The campaign workspace is not enabled.':'No verified campaign workspace access. Contact your manager if you need access.');
 const today=localToday(now),tasks=model.tasks,complete=tasks.filter(isComplete),open=tasks.filter(t=>!isComplete(t));
 const selected=state(filter,page);filter=selected.filter;page=selected.page;
 const count=n=>String(n);
 const blocks=[header('CHUCK | My Workspace'),section('Welcome, '+textValue(model.employee.display_name,100)+'  |  '+roleNames[model.employee.primary_role_code]),
 {type:'section',fields:[plain('Pending / open\n'+count(open.length)),plain('Due today\n'+count(open.filter(t=>t.dueDate===today).length)),plain('Overdue\n'+count(open.filter(t=>t.dueDate<today).length)),plain('Validated complete\n'+count(complete.length)),plain('Awaiting verification / approval\n'+count(tasks.filter(t=>t.status==='AWAITING_APPROVAL'||t.taskCode==='LIST-01'&&t.statusLabel==='Submitted - review pending').length))]},
 {type:'context',elements:[plain('Current open campaigns only. '+(model.limited?'Partial portfolio: first 12 assigned campaigns. Open LYNX for the full register. ':'')+'IST dates. Refreshed '+now.toISOString().slice(0,16).replace('T',' ')+' UTC.')]},
 {type:'actions',elements:[refresh(filter,page),button('campaign_task_lynx','Open LYNX',{url:'https://lynx.injindiaops.workers.dev/'})]},divider(),
 header('My Tasks'),
 {type:'actions',elements:[...filters].map(f=>button('campaign_home_filter_'+f.toLowerCase()+'_v1',f==='OPEN'?'Open tasks':f==='COMPLETED'?'Completed':'All tasks',{value:JSON.stringify({filter:f,page:0}),...(f===filter?{style:'primary'}:{})}))}];
 const selectedTasks=(filter==='OPEN'?open:filter==='COMPLETED'?complete:tasks).slice().sort((a,b)=>Number(isComplete(a))-Number(isComplete(b))||a.dueDate.localeCompare(b.dueDate)||a.taskId.localeCompare(b.taskId));
 page=Math.min(page,Math.max(0,Math.ceil(selectedTasks.length/pageSize)-1));
 const shown=selectedTasks.slice(page*pageSize,(page+1)*pageSize);
 if(!shown.length)blocks.push(section(filter==='COMPLETED'?'No validated completed tasks in current open campaigns.':'No assigned '+(filter==='OPEN'?'open ':'')+'campaign tasks. New assignments will appear here when refreshed.'));
 for(const t of shown){
  const status=t.statusLabel||(isComplete(t)?'Validated complete':t.status==='COMPLETED'?'Needs revalidation':t.status);
  const text=textValue(t.title,180)+'\n'+textValue(t.client,150)+' | '+textValue(t.campaign,150)+'\n'+(t.startDate?'Start '+t.startDate+' | ':'')+'Due '+t.dueDate+' | '+textValue(status,100);
  const value=action=>JSON.stringify({campaignId:t.campaignId,taskId:t.taskId,taskCode:t.taskCode,slackUserId:t.slackUserId,taskVersion:t.taskVersion,rootVersion:t.rootVersion,action});
  let action=button('campaign_task_lynx',t.taskId.endsWith(':VERIFY')?'Review workbook':'Open in LYNX',{url:t.lynxUrl});
  if(t.mode!=='LYNX_ONLY'&&!isComplete(t)&&t.notify!==false&&t.status!=='BLOCKED'&&t.status!=='COMPLETED'){
   action=button('campaign_task_confirm_v1',t.mode==='CONTENT'?'Submit evidence':'Complete task',{style:'primary',value:value('complete')});
  }
  blocks.push({...section(text),accessory:action});
  if(t.mode!=='LYNX_ONLY'){
   const controls=[];
   if(t.notify!==false&&['PENDING','IN_PROGRESS','AWAITING_APPROVAL'].includes(t.status))controls.push(button('campaign_task_block_v1','Report blocker',{value:value('block')}));
   if(t.status==='BLOCKED')controls.push(button('campaign_task_resume_v1','Resume',{value:value('resume')}));
   if(controls.length)blocks.push({type:'actions',elements:controls});
  }
 }
 if(selectedTasks.length>pageSize){
  const nav=[];
  if(page>0)nav.push(button('campaign_home_previous_v1','Previous',{value:JSON.stringify({filter,page:page-1})}));
  if((page+1)*pageSize<selectedTasks.length)nav.push(button('campaign_home_next_v1','Next',{value:JSON.stringify({filter,page:page+1})}));
  blocks.push({type:'context',elements:[plain('Showing '+(page*pageSize+1)+'–'+Math.min((page+1)*pageSize,selectedTasks.length)+' of '+selectedTasks.length)]},{type:'actions',elements:nav});
 }
 blocks.push(divider(),header('Client assignments'),section(tasks.length?[...new Set(tasks.map(t=>textValue(t.client,150)))].slice(0,20).join(' | '):'No clients with assigned campaign tasks in the current register.'),{type:'context',elements:[plain('LYNX is the source of truth. COE workbook submissions and advanced reviews open in LYNX. Task forms never mark a task complete without validation.')]});
 return {type:'home',blocks};
}
/** Slack views.publish uses the existing bot credential. Never log its token,
 * response view contents, or private task data. */
export async function publishCampaignHome(env,user,view,{hash,fetcher=fetch}={}){
 const response=await fetcher('https://slack.com/api/views.publish',{method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({user_id:user,view,...(typeof hash==='string'&&hash.length<=100&&hash?{hash}:{})})});
 if(response.status>=300&&response.status<400)throw Error('campaign_home_publish_redirect');
 const data=await response.json().catch(()=>null);
 if(data?.ok===true&&response.ok)return {status:'published'};
 if(data?.error==='hash_conflict')return {status:'superseded'};
 const error=Error('campaign_home_publish_'+(/^[a-z_]{1,50}$/.test(data?.error||'')?data.error:'unavailable'));
 if(response.status===429||data?.error==='ratelimited')error.retryAfterSeconds=Math.max(60,Number(response.headers.get('retry-after'))||60);
 throw error;
}
export async function enqueueCampaignHome(env,user,options={}){
 if(!enabled(env)||!userPattern.test(user||''))return {queued:false};
 if(typeof env.CHUCK_REQUEST_PIPELINE?.send!=='function')throw Error('campaign_home_queue_unavailable');
 const s=state(options.filter,options.page),hash=typeof options.hash==='string'&&/^[\w.-]{1,100}$/.test(options.hash)?options.hash:undefined;
 await env.CHUCK_REQUEST_PIPELINE.send({schema:'chuck-request-pipeline-v1',type:'CAMPAIGN_SLACK_HOME',requestId:'campaign-home:'+crypto.randomUUID(),user,...s,...(hash?{hash}:{})});
 return {queued:true};
}
export async function processCampaignHome(env,job,{read=readCampaignHome,publish=publishCampaignHome}={}){
 if(!enabled(env)||!userPattern.test(job?.user||'')||job?.type!=='CAMPAIGN_SLACK_HOME')return {status:'disabled_or_invalid'};
 const options=state(job.filter,job.page);
 let view,readStatus='unavailable',taskCount=0;
 try{
  const model=await read(env,job.user);
  readStatus=model.disabled?'disabled':model.employee?'ready':'denied';
  taskCount=model.employee?model.tasks.length:0;
  view=campaignHomeView(model,options);
 }
 catch{view=top('Current tasks could not be verified. Refresh to try again, or open LYNX. No task status has been changed.');}
 const result=await publish(env,job.user,view,{hash:job.hash});
 // A queue acknowledgment alone cannot distinguish a real task view from
 // a safe error view. Log only counts and a correlation ID, never task data.
 console.log(JSON.stringify({event:'campaign_home_projection',request_id:job.requestId,read_status:readStatus,task_count:taskCount,publish_status:result.status}));
 return result;
}
/** Called only after the existing signed Slack event/interaction verification. */
export async function handleCampaignHomeEvent(payload,env,{enqueue=enqueueCampaignHome}={}){
 if(payload?.type!=='event_callback'||payload.event?.type!=='app_home_opened')return false;
 if(enabled(env)&&payload.event.tab==='home'&&userPattern.test(payload.event.user||''))await enqueue(env,payload.event.user,{hash:payload.event.view?.hash});
 return true;
}
export async function handleCampaignHomeInteraction(payload,env,{enqueue=enqueueCampaignHome}={}){
 const a=payload?.actions?.[0],id=a?.action_id||'';
 if(payload?.type!=='block_actions'||!/^campaign_home_(?:refresh|filter_open|filter_completed|filter_all|previous|next)_v1$/.test(id))return false;
 if(!enabled(env)||payload.view?.type!=='home'||!userPattern.test(payload.user?.id||''))return true;
 let options={};
 try{if(typeof a.value==='string'&&a.value.length<=200)options=JSON.parse(a.value)||{};}catch{}
 await enqueue(env,payload.user.id,{...state(options.filter,options.page),hash:payload.view.hash});
 return true;
}
