/** One canonical campaign workflow, projected into private Slack Lists.
 * The existing queue, serialized Durable Object, and cron supply recovery.
 * No native list checkbox or edited text is an authoritative business write. */
import {campaignListsClient,projectCampaignTaskCells,findCampaignListItem,campaignListRowMatches,validCampaignListTaskId,campaignListEditable,CampaignListApiError} from '../../integrations/slack/campaignLists.js';
import {openSlackDM,postSlackMessage,updateSlackMessage} from '../../integrations/slack/client.js';
const campaignIdPattern=/^[1-9]\d*-\d{2}-\d{2}-\d{4}(?:-\d{2})?$/;
const userPattern=/^[UW][A-Z0-9]{8,16}$/;
const taskCodePattern=/^(?:PLAN-0[12]|LIST-0[12]|CONTENT-0[12]|PREP-01|LAUNCH-01|REVIEW-0[12])$/;
const goodId=id=>typeof id==='string'&&id.length<=80&&campaignIdPattern.test(id);
const flags=env=>env.CHUCK_CAMPAIGN_SLACK_ENABLED==='true'&&typeof env.LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN==='string'&&env.LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN.length>=32&&env.LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN.length<=512;
const pilotUser=(env,user)=>userPattern.test(user||'')&&String(env.CHUCK_CAMPAIGN_SLACK_ALLOWED_USERS||'').split(',').map(x=>x.trim()).includes(user);
const respond=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}});
const prefix='campaign-slack:v2:';
function must(value,message){if(!value)throw Error(message);}
function secretMatches(a,b){if(typeof a!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
export async function lynxCampaignCall(env,route,body,fetcher=(input,init)=>fetch(input,init)){
 must(flags(env)&&['snapshot','submit','catalog'].includes(route),'campaign_slack_disabled');
 const r=await fetcher('https://lynx.injindiaops.workers.dev/api/internal/chuck-campaigns/v1/'+route,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),headers:{'content-type':'application/json','x-chuck-campaign-bridge':env.LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN},body:JSON.stringify(body)});
 if(r.status>=300&&r.status<400)throw Error('canonical_campaign_bridge_redirect');
 const result=await r.json().catch(()=>null);
 if(!r.ok||result?.ok!==true){const e=Error('canonical_campaign_bridge_'+r.status);e.status=r.status;throw e;}
 return result;
}
export async function enqueueCampaignSync(env,campaignId){
 must(flags(env)&&goodId(campaignId)&&typeof env.CHUCK_REQUEST_PIPELINE?.send==='function','campaign_sync_unavailable');
 await env.CHUCK_REQUEST_PIPELINE.send({schema:'chuck-request-pipeline-v1',type:'CAMPAIGN_SLACK_SYNC',requestId:'campaign-slack:'+crypto.randomUUID(),campaignId});
}
export async function handleCampaignSyncIngress(request,env){
 if(!flags(env)||request.method!=='POST'||!secretMatches(request.headers.get('x-chuck-campaign-bridge'),env.LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN))return respond({ok:false},404);
 if(Number(request.headers.get('content-length')||0)>256)return respond({ok:false},400);
 const raw=await request.text();if(raw.length>256)return respond({ok:false},400);
 let body;try{body=JSON.parse(raw);}catch{return respond({ok:false},400);}
 if(!body||Object.keys(body).length!==1||!goodId(body.campaignId))return respond({ok:false},400);
 try{await enqueueCampaignSync(env,body.campaignId);return respond({ok:true,queued:true},202);}
 catch{return respond({ok:false,error:'campaign_sync_queue_unavailable'},503);}
}
async function coordinator(env,route,body){
 must(env.CONVERSATION_STATE,'campaign_sync_storage_unavailable');
 const ns=env.CONVERSATION_STATE,name='chuck:campaign-lists:projection:v2';
 const stub=typeof ns.getByName==='function'?ns.getByName(name):ns.get(ns.idFromName(name));
 const r=await stub.fetch('https://runtime-state.local/infra/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const result=await r.json().catch(()=>null);
 if(!r.ok||result?.ok!==true){const error=Error('campaign_projection_not_confirmed');error.retryAfterSeconds=Math.max(60,Number(result?.retryAfterSeconds)||60);throw error;}
 return result;
}
export async function processCampaignSync(env,campaignId){
 if(!flags(env))return {status:'disabled'};
 must(goodId(campaignId),'invalid_campaign_sync');
 return coordinator(env,'campaign-lists-project',{campaignId});
}
export async function scheduleCampaignSweep(env){
 if(!flags(env))return {status:'disabled'};
 return coordinator(env,'campaign-lists-sweep',{});
}
/** Persisted cursor advances only after the page is queued. A missed post-write
 * notification, directory change, or manual list edit is recovered here. */
export async function runCampaignSweep(storage,env,{canonical=lynxCampaignCall,enqueue=enqueueCampaignSync}={}){
 if(!flags(env))return {ok:true,status:'disabled'};
 const key=prefix+'catalog-cursor',after=await storage.get(key)||'';
 const page=await canonical(env,'catalog',{after});
 must(page?.ok===true&&Array.isArray(page.campaignIds)&&page.campaignIds.length<=5&&page.campaignIds.every(goodId)&&new Set(page.campaignIds).size===page.campaignIds.length&&page.campaignIds.every(id=>id>after)&&(!page.next||page.next===page.campaignIds.at(-1)),'invalid_campaign_catalog');
 for(const id of page.campaignIds)await enqueue(env,id);
 await storage.put(key,page.next||'');
 return {ok:true,queued:page.campaignIds.length};
}
function validateSnapshot(result,id,env){
 must(result?.ok===true&&result.campaignId===id&&typeof result.eligible==='boolean'&&Array.isArray(result.tasks)&&result.tasks.length<=150,'invalid_canonical_snapshot');
 if(!result.eligible)must(!result.tasks.length,'ineligible_campaign_tasks');
 const seen=new Set();
 return result.tasks.map(s=>{
  const taskId=s?.taskId,delivery=typeof taskId==='string'&&taskId.includes(':CYCLE:');
  must(s?.campaignId===id&&validCampaignListTaskId(taskId)&&taskId.startsWith(id+':')&&taskCodePattern.test(s.taskCode)&&!seen.has(taskId)&&
   (delivery?s.taskCode==='LIST-01'&&s.mode==='LYNX_ONLY':taskId===id+':TASK:'+s.taskCode),'invalid_snapshot_task');
  seen.add(taskId);
  must(pilotUser(env,s.slackUserId)&&['CONTENT','CONFIRM','LYNX_ONLY'].includes(s.mode)&&Number.isSafeInteger(s.taskVersion)&&s.taskVersion>=0&&Number.isSafeInteger(s.rootVersion)&&s.rootVersion===result.rootVersion,'snapshot_scope_or_revision');
  return s;
 });
}
const fakeColumns=Object.fromEntries(['title','client','campaign','task_key','state','start_date','task_card','lynx','todo_completed','todo_assignee','todo_due_date'].map((k,i)=>[k,'ColXX'+i]));
function ownedSnapshot(s,cardUrl){return {...s,listOwnerId:s.assigneeId,listOwnerSlackId:s.slackUserId,cardUrl};}
async function scan(client,listId,archived=false){
 const rows=[],seen=new Set();let cursor=null;
 for(let i=0;i<20;i++){const page=await client.readPage(listId,cursor,archived);rows.push(...page.items);if(!page.cursor)return rows;must(!seen.has(page.cursor),'list_cursor_loop');seen.add(page.cursor);cursor=page.cursor;}
 throw Error('list_scan_incomplete');
}
const cardPlain=text=>({type:'plain_text',text});
export function campaignTaskCard(s,listUrl){
 const state=s.statusLabel||(s.validatedComplete?'Validated complete':s.status==='COMPLETED'?'Needs revalidation':s.status);
 const text=s.title+'\n'+s.client+' | '+s.campaign+'\n'+(s.startDate?'Start: '+s.startDate+' | ':'')+'Due: '+s.dueDate+' | '+state;
 const buttons=[{type:'button',action_id:'campaign_task_lynx',text:cardPlain('Open in LYNX'),url:s.lynxUrl},{type:'button',action_id:'campaign_task_list',text:cardPlain('My campaign list'),url:listUrl}];
 if(s.mode!=='LYNX_ONLY'){
  const value=action=>JSON.stringify({campaignId:s.campaignId,taskId:s.taskId,taskCode:s.taskCode,slackUserId:s.slackUserId,taskVersion:s.taskVersion,rootVersion:s.rootVersion,action});
  if(!s.validatedComplete&&s.status!=='BLOCKED'&&s.status!=='COMPLETED')buttons.unshift({type:'button',action_id:'campaign_task_confirm_v1',text:cardPlain('Submit evidence'),value:value('complete'),style:'primary'});
  if(['PENDING','IN_PROGRESS','AWAITING_APPROVAL'].includes(s.status))buttons.push({type:'button',action_id:'campaign_task_block_v1',text:cardPlain('Report blocker'),value:value('block')});
  if(s.status==='BLOCKED'||s.status==='PENDING'||s.status==='COMPLETED'&&!['LAUNCH-01','REVIEW-01','REVIEW-02'].includes(s.taskCode))buttons.push({type:'button',action_id:'campaign_task_resume_v1',text:cardPlain(s.status==='COMPLETED'?'Reopen':s.status==='BLOCKED'?'Resume':'Start'),value:value('resume')});
 }
 return {text:'CHUCK campaign task update',blocks:[{type:'section',text:cardPlain(text)},{type:'actions',elements:buttons},{type:'context',elements:[cardPlain('LYNX validates completion. Use the evidence form or LYNX; personal notes and subtasks stay in Slack.')]}]};
}
const definiteNoWrite=e=>e instanceof CampaignListApiError&&!e.uncertain;
const rateLimitedPost=e=>e?.status===429||e?.slackError==='ratelimited';
export async function runCampaignProjection(storage,env,campaignId,{makeClient=campaignListsClient,canonical=lynxCampaignCall,openDM=openSlackDM,post=postSlackMessage,update=updateSlackMessage}={}){
 must(flags(env)&&goodId(campaignId),'campaign_projection_disabled');
 const snapshot=await canonical(env,'snapshot',{campaignId}),tasks=validateSnapshot(snapshot,campaignId,env);
 const campaignKey=prefix+'campaign:'+campaignId,prior=(await storage.get(campaignKey))||[];
 if(!tasks.length&&!prior.length)return {ok:true,updated:0,retired:0,eligible:snapshot.eligible};
 for(const s of tasks)projectCampaignTaskCells(fakeColumns,ownedSnapshot(s,null));
 const client=makeClient(env.SLACK_BOT_TOKEN),identity=await client.probe();
 must(identity.botId===env.CHUCK_SLACK_BOT_ID&&identity.listsRead===true&&identity.listsWrite===true&&/^T[A-Z0-9]{8,32}$/.test(identity.teamId||''),'slack_identity_or_scopes');
 const editable=campaignListEditable(env),access=editable?'write':'read';
 const current=tasks.map(s=>({user:s.slackUserId,taskId:s.taskId}));
 const keyOf=x=>x.user+'|'+x.taskId;
 const known=new Map([...prior,...current].map(x=>[keyOf(x),x]));
 await storage.put(campaignKey,[...known.values()]);
 const listKey=user=>prefix+'list:'+user,taskKey=(user,id)=>prefix+'task:'+user+':'+id,live=new Set(current.map(keyOf));
 const cache=new Map();
 const getRows=async listId=>{if(!cache.has(listId))cache.set(listId,await scan(client,listId));return cache.get(listId);};
 const replaceCached=(id,row)=>{const rows=cache.get(id);if(rows)cache.set(id,[...rows.filter(r=>r.id!==row.id),row]);};
 const readBack=async(listId,rowId)=>typeof client.readItem==='function'?client.readItem(listId,rowId):(await scan(client,listId)).find(r=>r.id===rowId);
 let retired=0,updated=0;
 for(const old of prior.filter(x=>!live.has(keyOf(x)))){
  const k=taskKey(old.user,old.taskId),state=await storage.get(k),lkey=listKey(old.user),list=await storage.get(lkey);
  if(list?.listId&&list.columns&&state){
   const rows=await getRows(list.listId);
   // Stored row ID is authoritative. A user-created copy is not our row.
   let row=state.rowId?rows.find(r=>r.id===state.rowId):null;
   if(!row&&state.rowId&&editable)row=(await scan(client,list.listId,true)).find(r=>r.id===state.rowId);
   if(!row&&state.creatingRow&&!state.rowId){
    const recovered=findCampaignListItem(rows,list.columns,old.taskId);
    if(recovered){row=rows.find(r=>r.id===recovered);must(identity.botUserId&&row.created_by===identity.botUserId,'untrusted_recovery_row');}
   }
   if(row){await client.deleteItem(list.listId,row.id);cache.set(list.listId,rows.filter(r=>r.id!==row.id));}
  }else if(state)must(!state.rowId&&!state.creatingRow,'retirement_list_unavailable');
  if(list?.listId){
   list.taskIds=(list.taskIds||[]).filter(id=>id!==old.taskId);
   // If there is no remaining managed work, remove access. Never delete
   // unrelated personal rows or the Slack list itself.
   if(!list.taskIds.length&&list.access){await client.revokeRead(list.listId,old.user);list.access=null;}
   await storage.put(lkey,list);
  }
  if(state?.posting&&!state.cardTs)throw Error('uncertain_card_requires_operator');
  if(state?.cardTs&&!state.redacted){
   await update(env.SLACK_BOT_TOKEN,state.channel,state.cardTs,'Campaign task is no longer assigned to you.',{blocks:[{type:'section',text:cardPlain('Campaign task is no longer assigned to you.')}]});
   state.redacted=true;await storage.put(k,state);
  }
  await storage.delete(k);retired++;
 }
 for(const s of tasks){
  const user=s.slackUserId,lkey=listKey(user),k=taskKey(user,s.taskId);
  let list=await storage.get(lkey);
  if(!list){
   await storage.put(lkey,{user,assigneeId:s.assigneeId,teamId:identity.teamId,creating:true});
   let created;
   try{created=await client.createPrivateList();}catch(e){if(definiteNoWrite(e))await storage.delete(lkey);throw e;}
   list={user,assigneeId:s.assigneeId,teamId:identity.teamId,...created,taskIds:[]};await storage.put(lkey,list);
  }
  must(list.user===user&&list.assigneeId===s.assigneeId&&list.teamId===identity.teamId&&list.listId&&list.columns,'list_identity_or_create_uncertain');
  if(list.access!==access){if(editable)await client.grantWrite(list.listId,user);else await client.grantRead(list.listId,user);list.access=access;await storage.put(lkey,list);}
  if(!(list.taskIds||[]).includes(s.taskId)){list.taskIds=[...(list.taskIds||[]),s.taskId];await storage.put(lkey,list);}
  const listUrl='https://app.slack.com/lists/'+identity.teamId+'/'+list.listId;
  let state=(await storage.get(k))||{};
  const fingerprint=JSON.stringify([s.taskVersion,s.rootVersion,s.status,s.validatedComplete,s.startDate,s.dueDate,s.title,s.client,s.campaign,s.mode,s.lynxUrl,s.statusLabel,s.notify]);
  const card=campaignTaskCard(s,listUrl),notify=s.notify!==false&&!s.validatedComplete&&s.status!=='COMPLETED';
  let newCard=false;
  // Completed imports and future COE work are silent until actionable.
  if(notify&&!state.cardTs){
   must(!state.posting,'uncertain_card_requires_operator');
   const channel=await openDM(env.SLACK_BOT_TOKEN,user);must(/^D[A-Z0-9]{8,32}$/.test(channel),'invalid_dm');
   state={...state,channel,posting:true};await storage.put(k,state);
   let sent;
   try{sent=await post(env.SLACK_BOT_TOKEN,channel,card.text,{blocks:card.blocks});}
   catch(e){if(rateLimitedPost(e)){state.posting=false;await storage.put(k,state);}throw e;}
   must(sent?.ts&&sent.channel===channel,'card_post_uncertain');
   state={...state,cardTs:sent.ts,posting:false};await storage.put(k,state);newCard=true;
  }
  if(state.cardTs&&!state.cardUrl){state.cardUrl=await client.getPermalink(state.channel,state.cardTs);await storage.put(k,state);}
  const projection=ownedSnapshot(s,state.cardUrl||null),expected=projectCampaignTaskCells(list.columns,projection);
  const rows=await getRows(list.listId);
  let row=state.rowId?rows.find(x=>x.id===state.rowId):null;
  if(!row){
   const existing=findCampaignListItem(rows,list.columns,s.taskId);
   if(existing){row=rows.find(x=>x.id===existing);must(state.creatingRow&&identity.botUserId&&row.created_by===identity.botUserId,'untrusted_duplicate_task_key');}
   else if(state.creatingRow)throw Error('uncertain_row_requires_operator');
   // A managed row deleted by its editor is recreated only after a complete scan.
   // Remove an archived copy of that exact managed row before recreating it.
   if(!row&&state.rowId&&editable){const archived=(await scan(client,list.listId,true)).find(x=>x.id===state.rowId);if(archived)await client.deleteItem(list.listId,archived.id);}
  }
  let changed=false;
  if(!row){
   state={...state,rowId:null,creatingRow:true};await storage.put(k,state);
   let id;
   try{id=await client.createItem(list.listId,list.columns,projection);}
   catch(e){if(definiteNoWrite(e)){state.creatingRow=false;await storage.put(k,state);}throw e;}
   state={...state,rowId:id,creatingRow:false};await storage.put(k,state);
   row=await readBack(list.listId,id);changed=true;
  }else{
   state={...state,rowId:row.id,creatingRow:false};await storage.put(k,state);
   if(!campaignListRowMatches(row,expected)){
    await client.updateItem(list.listId,row.id,list.columns,projection);
    row=await readBack(list.listId,row.id);changed=true;
   }
  }
  must(campaignListRowMatches(row,expected),'projection_readback_mismatch');
  replaceCached(list.listId,row);
  if(state.cardTs&&!newCard&&state.fingerprint!==fingerprint)await update(env.SLACK_BOT_TOKEN,state.channel,state.cardTs,card.text,{blocks:card.blocks});
  if(changed||state.fingerprint!==fingerprint)updated++;
  await storage.put(k,{...state,fingerprint});
 }
 await storage.put(campaignKey,current);
 return {ok:true,updated,retired,eligible:snapshot.eligible};
}
