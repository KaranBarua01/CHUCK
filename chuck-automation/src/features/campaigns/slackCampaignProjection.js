/** Gated, canonical one-way campaign projection. Queue and DO are reused.
 * Only the trusted LYNX bridge supplies task state. No Slack checkbox is a business write.
 * Durable receipts prevent repeat create calls when the outcome is uncertain. */
import {campaignListsClient,projectCampaignTaskCells,findCampaignListItem} from '../../integrations/slack/campaignLists.js';
import {openSlackDM,postSlackMessage,updateSlackMessage} from '../../integrations/slack/client.js';
const campaignIdPattern=/^[1-9]\d*-\d{2}-\d{2}-\d{4}(?:-\d{2})?$/;
const userPattern=/^[UW][A-Z0-9]{8,16}$/;
const taskCodePattern=/^(?:PLAN-0[12]|LIST-02|CONTENT-0[12]|PREP-01|LAUNCH-01|REVIEW-0[12])$/;
const goodId=id=>typeof id==='string'&&id.length<=80&&campaignIdPattern.test(id);
const flags=env=>env.CHUCK_CAMPAIGN_SLACK_ENABLED==='true'&&typeof env.LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN==='string'&&env.LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN.length>=32&&env.LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN.length<=512;
const pilotUser=(env,user)=>userPattern.test(user||'')&&String(env.CHUCK_CAMPAIGN_SLACK_ALLOWED_USERS||'').split(',').map(x=>x.trim()).includes(user);
const respond=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}});
function must(value,message){if(!value)throw Error(message);}
function secretMatches(a,b){if(typeof a!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
export async function lynxCampaignCall(env,route,body,fetcher=fetch){
  must(flags(env)&&['snapshot','submit'].includes(route),'campaign_slack_disabled');
  const r=await fetcher('https://lynx.injindiaops.workers.dev/api/internal/chuck-campaigns/v1/'+route,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'content-type':'application/json','x-chuck-campaign-bridge':env.LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN},body:JSON.stringify(body)});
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
  const raw=await request.text();if(raw.length>256)return respond({ok:false},400);
  let body;try{body=JSON.parse(raw);}catch{return respond({ok:false},400);}
  if(!body||Object.keys(body).length!==1||!goodId(body.campaignId))return respond({ok:false},400);
  try{await enqueueCampaignSync(env,body.campaignId);return respond({ok:true,queued:true},202);}
  catch{return respond({ok:false,error:'campaign_sync_queue_unavailable'},503);}
}
export async function processCampaignSync(env,campaignId){
  if(!flags(env))return {status:'disabled'};
  must(goodId(campaignId)&&env.CONVERSATION_STATE,'invalid_campaign_sync');
  // One serialized pilot coordinator, separate from all conversation storage.
  const ns=env.CONVERSATION_STATE,name='chuck:campaign-lists:projection:v1';
  const stub=typeof ns.getByName==='function'?ns.getByName(name):ns.get(ns.idFromName(name));
  const r=await stub.fetch('https://runtime-state.local/infra/campaign-lists-project',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({campaignId})});
  if(!r.ok)throw Error('campaign_projection_not_confirmed');
  return r.json();
}
function validateSnapshot(result,id,env){
  must(result?.ok===true&&result.campaignId===id&&typeof result.eligible==='boolean'&&Array.isArray(result.tasks)&&result.tasks.length<=9,'invalid_canonical_snapshot');
  if(!result.eligible)must(!result.tasks.length,'ineligible_campaign_tasks');
  const seen=new Set();
  return result.tasks.map(s=>{
    must(s?.campaignId===id&&s.taskId===id+':TASK:'+s.taskCode&&taskCodePattern.test(s.taskCode)&&!seen.has(s.taskId),'invalid_snapshot_task');
    seen.add(s.taskId);
    must(pilotUser(env,s.slackUserId)&&['CONTENT','CONFIRM','LYNX_ONLY'].includes(s.mode)&&Number.isSafeInteger(s.taskVersion)&&s.taskVersion>=0&&Number.isSafeInteger(s.rootVersion)&&s.rootVersion===result.rootVersion,'snapshot_scope_or_revision');
    return s;
  });
}
const fakeColumns=Object.fromEntries(['title','client','campaign','task_key','state','task_card','lynx','todo_completed','todo_assignee','todo_due_date'].map((k,i)=>[k,'ColXX'+i]));
function ownedSnapshot(s,cardUrl){return {...s,listOwnerId:s.assigneeId,listOwnerSlackId:s.slackUserId,cardUrl};}
async function scan(client,listId){
  const rows=[],seen=new Set();let cursor=null;
  for(let i=0;i<20;i++){const page=await client.readPage(listId,cursor);rows.push(...page.items);if(!page.cursor)return rows;must(!seen.has(page.cursor),'list_cursor_loop');seen.add(page.cursor);cursor=page.cursor;}
  throw Error('list_scan_incomplete');
}
const cardPlain=text=>({type:'plain_text',text});
export function campaignTaskCard(s,listUrl){
  const state=s.validatedComplete?'Validated complete':s.status==='COMPLETED'?'Needs revalidation':s.status;
  const text=s.title+'\n'+s.client+' | '+s.campaign+'\nDue: '+s.dueDate+' | '+state;
  const buttons=[{type:'button',action_id:'campaign_task_lynx',text:cardPlain('Open in LYNX'),url:s.lynxUrl},{type:'button',action_id:'campaign_task_list',text:cardPlain('My campaign list'),url:listUrl}];
  if(!s.validatedComplete&&['CONFIRM','CONTENT'].includes(s.mode)){
    const value=JSON.stringify({campaignId:s.campaignId,taskId:s.taskId,taskCode:s.taskCode,slackUserId:s.slackUserId,taskVersion:s.taskVersion,rootVersion:s.rootVersion});
    buttons.unshift({type:'button',action_id:'campaign_task_confirm_v1',text:cardPlain('Submit evidence'),value,style:'primary'});
  }
  return {text:'CHUCK campaign task update',blocks:[{type:'section',text:cardPlain(text)},{type:'actions',elements:buttons},{type:'context',elements:[cardPlain('LYNX is authoritative. Only validated completion is checked off.')]}]};
}
export async function runCampaignProjection(storage,env,campaignId,{makeClient=campaignListsClient,canonical=lynxCampaignCall,openDM=openSlackDM,post=postSlackMessage,update=updateSlackMessage}={}){
  must(flags(env)&&goodId(campaignId),'campaign_projection_disabled');
  const client=makeClient(env.SLACK_BOT_TOKEN);
  const identity=await client.probe();
  must(identity.botId===env.CHUCK_SLACK_BOT_ID&&identity.listsRead===true&&identity.listsWrite===true&&/^T[A-Z0-9]{8,32}$/.test(identity.teamId||''),'slack_identity_or_scopes');
  const snapshot=await canonical(env,'snapshot',{campaignId});
  const tasks=validateSnapshot(snapshot,campaignId,env);
  // Validate every display value before any external side effect.
  for(const s of tasks)projectCampaignTaskCells(fakeColumns,ownedSnapshot(s,'https://example.slack.com/archives/D123456789/p1234567890123'));
  const prefix='campaign-slack:v1:',campaignKey=prefix+'campaign:'+campaignId;
  const prior=(await storage.get(campaignKey))||[];
  const current=tasks.map(s=>({user:s.slackUserId,taskId:s.taskId}));
  const keyOf=x=>x.user+'|'+x.taskId;
  const known=new Map([...prior,...current].map(x=>[keyOf(x),x]));
  // Retain both old and new IDs until cleanup and delivery are confirmed.
  await storage.put(campaignKey,[...known.values()]);
  const listKey=user=>prefix+'list:'+user;
  const taskKey=(user,id)=>prefix+'task:'+user+':'+id;
  const live=new Set(current.map(keyOf));
  let retired=0,updated=0;
  for(const old of prior.filter(x=>!live.has(keyOf(x)))){
    const k=taskKey(old.user,old.taskId),state=await storage.get(k);
    if(!state)continue;
    const list=await storage.get(listKey(old.user));
    if(state.posting&&!state.cardTs)throw Error('uncertain_card_requires_operator');
    if(state.cardTs&&!state.redacted){
      await update(env.SLACK_BOT_TOKEN,state.channel,state.cardTs,'Campaign task is no longer assigned to you.',{blocks:[{type:'section',text:cardPlain('Campaign task is no longer assigned to you.')} ]});
      state.redacted=true;await storage.put(k,state);
    }
    if(list?.listId&&list.columns){
      const rowId=findCampaignListItem(await scan(client,list.listId),list.columns,old.taskId);
      if(rowId)await client.deleteItem(list.listId,rowId);
    }else must(!state.rowId&&!state.creatingRow,'retirement_list_unavailable');
    await storage.delete(k);retired++;
  }
  for(const s of tasks){
    const user=s.slackUserId,lkey=listKey(user),k=taskKey(user,s.taskId);
    let list=await storage.get(lkey);
    if(!list){await storage.put(lkey,{user,assigneeId:s.assigneeId,teamId:identity.teamId,creating:true});
      const created=await client.createPrivateList();list={user,assigneeId:s.assigneeId,teamId:identity.teamId,...created};await storage.put(lkey,list);}
    must(list.user===user&&list.assigneeId===s.assigneeId&&list.teamId===identity.teamId&&list.listId&&list.columns,'list_identity_or_create_uncertain');
    if(!list.shared){await client.grantRead(list.listId,user);list.shared=true;await storage.put(lkey,list);}
    const listUrl='https://app.slack.com/lists/'+identity.teamId+'/'+list.listId;
    let state=(await storage.get(k))||{};
    const fingerprint=JSON.stringify([s.taskVersion,s.rootVersion,s.status,s.validatedComplete,s.dueDate,s.title,s.client,s.campaign,s.mode,s.lynxUrl]);
    if(state.fingerprint===fingerprint&&state.rowId&&state.cardUrl)continue;
    const card=campaignTaskCard(s,listUrl);
    if(!state.cardTs){
      must(!state.posting,'uncertain_card_requires_operator');
      const channel=await openDM(env.SLACK_BOT_TOKEN,user);must(/^D[A-Z0-9]{8,32}$/.test(channel),'invalid_dm');
      state={...state,channel,posting:true};await storage.put(k,state);
      const sent=await post(env.SLACK_BOT_TOKEN,channel,card.text,{blocks:card.blocks});
      must(sent?.ts&&sent.channel===channel,'card_post_uncertain');
      state={...state,cardTs:sent.ts,posting:false};await storage.put(k,state);
    }
    if(!state.cardUrl){state.cardUrl=await client.getPermalink(state.channel,state.cardTs);await storage.put(k,state);}
    const projection=ownedSnapshot(s,state.cardUrl);
    let rowId=findCampaignListItem(await scan(client,list.listId),list.columns,s.taskId);
    if(state.rowId)must(rowId===state.rowId,'stored_row_missing_or_changed');
    if(!rowId){must(!state.creatingRow,'uncertain_row_requires_operator');
      state.creatingRow=true;await storage.put(k,state);
      rowId=await client.createItem(list.listId,list.columns,projection);
    }else await client.updateItem(list.listId,rowId,list.columns,projection);
    state={...state,rowId,creatingRow:false};await storage.put(k,state);
    // Never advance the checkpoint if the actual row cannot be read back.
    const readback=(await scan(client,list.listId)).find(r=>r.id===rowId),cell=key=>readback?.fields?.find(f=>f.column_id===list.columns[key]);
    must(cell('todo_completed')?.checkbox===s.validatedComplete&&cell('todo_assignee')?.user?.length===1&&cell('todo_assignee')?.user[0]===user&&cell('todo_due_date')?.date?.[0]===s.dueDate,'projection_readback_mismatch');
    await update(env.SLACK_BOT_TOKEN,state.channel,state.cardTs,card.text,{blocks:card.blocks});
    await storage.put(k,{...state,fingerprint});updated++;
  }
  await storage.put(campaignKey,current);
  return {ok:true,updated,retired,eligible:snapshot.eligible};
}
