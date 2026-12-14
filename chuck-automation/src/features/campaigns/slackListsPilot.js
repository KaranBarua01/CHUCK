/**
 * Isolated, owner-only Slack Lists pilot. Synthetic data, no campaign DB writes.
 * Run through the signed Slack event pipeline; never accept a browser actor.
 * Persistent coordination uses one dedicated object in CONVERSATION_STATE.
 */
import {enqueueCampaignSync,currentListAccess} from './slackCampaignProjection.js';
import {isChuckSuperAdmin} from '../../admin/permissions.js';
import {campaignListsClient,projectCampaignTaskCells,findCampaignListItem,campaignListRowMatches,CampaignListApiError} from '../../integrations/slack/campaignLists.js';
import {reply} from '../../actions/slack/reply.js';
const command=/^campaign lists (check|pilot|pilot status|pilot complete|sync [1-9]\d*-\d{2}-\d{2}-\d{4}(?:-\d{2})?)$/i;
const ownerId=/^[UW][A-Z0-9]{8,16}$/;
const KEY='campaign-lists:pilot:v2';
const modes=['pilot','pilot status','pilot complete'];
const stages=new Set(['creating_list','list_created','posting_card','card_posted','card_ready','shared','creating_item','item_created','item_known','verified','list_create_rejected','item_create_rejected']);
export function safePilotError(error){
  if(error instanceof CampaignListApiError&&/^(?:auth\.test|slackLists\.[a-zA-Z.]+|chat\.getPermalink)$/.test(error.method)&&/^[a-z_0-9]{1,80}$/.test(error.code))return {method:error.method,code:error.code,uncertain:error.uncertain===true};
  const known=new Set(['pilot_denied','bot_identity_mismatch','lists_scopes_not_confirmed','team_not_confirmed','pilot_identity_mismatch','pilot_not_created','list_creation_or_schema_uncertain','card_post_uncertain','list_cursor_loop','list_scan_incomplete','pilot_row_missing_or_changed','item_creation_uncertain','completion_readback_mismatch','assignee_readback_mismatch','date_readback_mismatch','list_sharing_unsafe','projection_readback_mismatch']);
  return {code:known.has(error?.message)?error.message:'pilot_not_confirmed'};
}
// The connected Slack client appends this observed attribution footer. Strip it
// only on synthetic diagnostics. Authentication still comes from the signed
// Slack event's verified owner user, never from a mention or the footer.
function parseCommand(text){
  if(typeof text!=='string')return null;
  const direct=command.exec(text.trim());if(direct)return direct;
  const synthetic=/^campaign lists (check|pilot|pilot status|pilot complete)\s+\*Sent using\*\s+<@U0BHURGRXLL>$/i.exec(text.trim());
  return synthetic;
}
export function isCampaignListCommand(text){return !!parseCommand(text);}
const scope=v=>v===true?'granted':v===false?'missing':'not reported';
export async function handleCampaignListCommand(context,event,{makeClient=campaignListsClient,send=reply}={}){
  const match=parseCommand(event?.text);
  if(!match)return false;
  const env=context.env,user=event.user;
  if(event.type!=='message'||event.channel_type!=='im'||event.bot_id||event.subtype||
     !ownerId.test(user||'')||!isChuckSuperAdmin(env,user)){
    await send(context,'Campaign Lists diagnostics are restricted to the CHUCK owner in a direct message.');
    return true;
  }
  const mode=match[1].toLowerCase();
  try{
    if(mode.startsWith('sync ')){
      await enqueueCampaignSync(env,mode.slice(5));
      await send(context,'Campaign refresh queued. Check LYNX for current canonical status.');
      return true;
    }
    if(mode==='check'){
      const info=await makeClient(env.SLACK_BOT_TOKEN).probe();
      await send(context,'*CHUCK Campaign Lists — token diagnostic*\n'+
        'lists:read: '+scope(info.listsRead)+'\n'+
        'lists:write: '+scope(info.listsWrite)+'\n'+
        'Bot identity: '+(info.botId&&info.botId===env.CHUCK_SLACK_BOT_ID?'verified':'check configured bot ID')+
        '\nThis check does not create a list or modify campaigns.');
      return true;
    }
    if(!env.CONVERSATION_STATE||typeof env.SLACK_BOT_TOKEN!=='string')throw Error('Pilot storage or bot not configured');
    // A separate object name ensures ordinary conversation alarms never clear pilot receipts.
    const ns=env.CONVERSATION_STATE;
    const name='chuck:campaign-lists:private-pilot:'+user;
    const stub=typeof ns.getByName==='function'?ns.getByName(name):ns.get(ns.idFromName(name));
    const result=await stub.fetch('https://runtime-state.local/infra/campaign-lists-pilot',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode,user,channel:event.channel})
    });
    const body=await result.json();
    if(!result.ok||!body.ok){
      const detail=body?.diagnostic;
      if(detail?.method&&/^(?:auth\.test|slackLists\.[a-zA-Z.]+|chat\.getPermalink)$/.test(detail.method)&&/^[a-z_0-9]{1,80}$/.test(detail.code)){
        await send(context,'Campaign Lists private test stopped at '+detail.method+': '+detail.code+'. No live campaign write was attempted.'+(detail.uncertain?' Do not recreate an uncertain list or item.':''));
        return true;
      }
      throw Error('Pilot not confirmed');
    }
    if(mode==='pilot status'){
      await send(context,'*CHUCK Campaign Lists — saved private test receipt*\nStage: '+(stages.has(body.stage)?body.stage:'not started')+'\nList ID recorded: '+(body.hasList?'yes':'no')+'\nRow ID recorded: '+(body.hasRow?'yes':'no')+'\nNo Slack or LYNX data was changed.');
      return true;
    }
    await send(context,'*CHUCK Campaign Lists — private test*\n'+
      '<https://app.slack.com/lists/'+body.teamId+'/'+body.listId+'|Open private test list>\n'+
      'Access: '+(body.access||'read')+'\nSynthetic task: '+(body.completed?'completed and read back':'created and read back')+
      '\nNo real campaign records were changed.'+
      (body.completed?'':'\nSend \`campaign lists pilot complete\` in this DM to check off the test item.'));
  }catch(error){
    const detail=safePilotError(error);
    console.warn('campaign_lists_command_failure',{mode,...detail});
    await send(context,'Campaign Lists diagnostic or private test could not be confirmed. '+(detail.method?detail.method+': '+detail.code+'. ':'')+'No live campaign write was attempted. Check the pilot receipt before retrying an uncertain create.');
  }
  return true;
}
function cell(row,col){return row?.fields?.find(f=>f.column_id===col);}
function must(condition,message){if(!condition)throw Error(message);}
const pilotTaskId='999999-01-12-2026:TASK:CONTENT-02';
/** Serialized by the existing Durable Object. All external creates have a durable pre-call
 * checkpoint. An uncertain list create or card post requires operator recovery, never replay.
 */
export async function runPrivateListPilot(storage,env,input,{makeClient=campaignListsClient,post}={}){
  const {mode,user,channel}=input||{};
  must(modes.includes(mode)&&isChuckSuperAdmin(env,user)&&/^D[A-Z0-9]{8,32}$/.test(channel||''),'pilot_denied');
  let state=await storage.get(KEY);
  if(state)must(state.user===user,'pilot_identity_mismatch');
  if(mode==='pilot status')return {ok:true,stage:stages.has(state?.stage)?state.stage:'not_started',hasList:!!state?.listId,hasRow:!!state?.rowId};
  console.info('campaign_lists_pilot_checkpoint',{stage:stages.has(state?.stage)?state.stage:'not_started'});
  const client=makeClient(env.SLACK_BOT_TOKEN);
  const identity=await client.probe();
  must(identity.botId&&identity.botId===env.CHUCK_SLACK_BOT_ID,'bot_identity_mismatch');
  must(identity.listsRead===true&&identity.listsWrite===true,'lists_scopes_not_confirmed');
  must(/^T[A-Z0-9]{8,32}$/.test(identity.teamId||''),'team_not_confirmed');
  const save=async(patch)=>{state={...state,...patch};await storage.put(KEY,state);console.info('campaign_lists_pilot_checkpoint',{stage:state.stage,hasList:!!state.listId,hasRow:!!state.rowId});};
  if(state)must(state.user===user&&state.teamId===identity.teamId,'pilot_identity_mismatch');
  if(!state||state.stage==='list_create_rejected'){
    must(mode==='pilot','pilot_not_created');
    await save({user,teamId:identity.teamId,stage:'creating_list'});
    let created;
    try{created=await client.createPrivateList({pilot:true});}
    catch(error){if(error instanceof CampaignListApiError&&error.method==='slackLists.create'&&!error.uncertain)await save({stage:'list_create_rejected'});throw error;}
    await save({listId:created.listId,columns:created.columns,stage:'list_created'});
  }
  if(state.listId&&!state.columns&&typeof client.readListSchema==='function')await save({columns:await client.readListSchema(state.listId),stage:'list_created'});
  must(state.listId&&state.columns,'list_creation_or_schema_uncertain');
  if(!state.cardUrl&&state.cardTs){
    await save({cardUrl:await client.getPermalink(state.cardChannel,state.cardTs),stage:"card_ready"});
  }
  if(!state.cardUrl){
    must(state.stage!=='posting_card','card_post_uncertain');
    must(mode==='pilot','pilot_not_created');
    await save({stage:'posting_card'});
    // Only the owner receives a synthetic notification; no customer data.
    const sent=await post(env.SLACK_BOT_TOKEN,channel,'CHUCK Campaign Lists private test — synthetic task only.',{
      blocks:[
        {type:'section',text:{type:'mrkdwn',text:'*CHUCK Campaign Lists — TEST ONLY*\nSynthetic calling playbook task. No live campaign or prospect data.'}},
        {type:'context',elements:[{type:'mrkdwn',text:'Use the private CHUCK test list. This is not a campaign completion.'}]}
      ]
    });
    must(sent?.ts&&sent.channel===channel,'card_post_uncertain');
    await save({cardTs:sent.ts,cardChannel:channel,stage:'card_posted'});
    await save({cardUrl:await client.getPermalink(channel,sent.ts),stage:'card_ready'});
  }
  const accessState=await currentListAccess(client,env,identity,state,user);
  await save({shared:!!accessState.access,access:accessState.access,everEditable:accessState.everEditable,sharingUnsafe:accessState.sharingUnsafe,stage:state.stage==='card_ready'?'shared':state.stage});
  must(!state.sharingUnsafe,'list_sharing_unsafe');
  // Read complete bounded list. Only this dedicated test list is eligible.
  async function rows(){
    const result=[];let cursor=null;const seen=new Set();
    for(let i=0;i<20;i++){
      const page=await client.readPage(state.listId,cursor);
      result.push(...page.items);
      if(!page.cursor)return result;
      must(!seen.has(page.cursor),'list_cursor_loop');seen.add(page.cursor);cursor=page.cursor;
    }
    throw Error('list_scan_incomplete');
  }
  const completed=mode==='pilot complete'||state.completed===true;
  // Synthetic representation only; it does not enter LYNX or D1.
  const snapshot={authorized:true,simulation:false,activeClient:true,campaignStatus:'DRAFT',
    assigneeRole:'PM',taskId:pilotTaskId,status:completed?'COMPLETED':'PENDING',
    validatedComplete:completed,assigneeId:1,listOwnerId:1,slackUserId:user,listOwnerSlackId:user,
    title:'TEST ONLY — Calling playbook',client:'Synthetic client',campaign:'Private integration test',
    dueDate:'2026-12-18',cardUrl:state.cardUrl,lynxUrl:'https://lynx.injindiaops.workers.dev/Campaigns'};
  projectCampaignTaskCells(state.columns,snapshot);
  const existing=await rows();
  const rowId=findCampaignListItem(existing,state.columns,pilotTaskId);
  if(state.rowId)must(rowId===state.rowId,'pilot_row_missing_or_changed');
  if(!rowId){
    must(mode==='pilot'&&state.stage!=='creating_item','item_creation_uncertain');
    await save({stage:'creating_item'});
    let created;
    try{created=await client.createItem(state.listId,state.columns,snapshot);}
    catch(error){if(error instanceof CampaignListApiError&&error.method==='slackLists.items.create'&&!error.uncertain)await save({stage:'item_create_rejected'});throw error;}
    await save({rowId:created,stage:'item_created'});
  }else{
    if(!state.rowId)must(state.stage==='creating_item'&&identity.botUserId&&existing.find(r=>r.id===rowId)?.created_by===identity.botUserId,'item_creation_uncertain');
    await save({rowId,stage:'item_known'});
    await client.updateItem(state.listId,rowId,state.columns,snapshot);
  }
  const actual=typeof client.readItem==='function'?await client.readItem(state.listId,state.rowId):(await rows()).find(r=>r.id===state.rowId);
  must(campaignListRowMatches(actual,projectCampaignTaskCells(state.columns,snapshot)),'projection_readback_mismatch');
  must(cell(actual,state.columns.todo_completed)?.checkbox===completed,'completion_readback_mismatch');
  must(cell(actual,state.columns.todo_assignee)?.user?.length===1&&cell(actual,state.columns.todo_assignee).user[0]===user,'assignee_readback_mismatch');
  must(cell(actual,state.columns.todo_due_date)?.date?.[0]===snapshot.dueDate,'date_readback_mismatch');
  await save({completed,stage:'verified'});
  return {ok:true,listId:state.listId,teamId:state.teamId,completed,access:state.access};
}
