import test from 'node:test';
import assert from 'node:assert/strict';
import {campaignListsClient,resolveCampaignListColumns,projectCampaignTaskCells,findCampaignListItem,CampaignListApiError,CAMPAIGN_LIST_SCHEMA,campaignListEditable,campaignListRowMatches,campaignListSharingVerified} from '../src/integrations/slack/campaignLists.js';
const columns=resolveCampaignListColumns([...CAMPAIGN_LIST_SCHEMA,{key:'todo_completed',type:'todo_completed'},{key:'todo_assignee',type:'todo_assignee'},{key:'todo_due_date',type:'todo_due_date'}].map((x,i)=>({...x,id:'Col'+String(i).padStart(2,'0')})));
const task={authorized:true,simulation:false,activeClient:true,campaignStatus:'DRAFT',assigneeRole:'ATL',taskId:'2006-02-12-2026:TASK:CONTENT-02',status:'PENDING',validatedComplete:false,assigneeId:1000,listOwnerId:1000,slackUserId:'U0123456789',listOwnerSlackId:'U0123456789',title:'Prepare calling playbook',client:'Fixture client',campaign:'Fixture campaign',dueDate:'2026-12-18',cardUrl:'https://fixture.slack.com/archives/D0123456789/p1234567890123456',lynxUrl:'https://lynx.injindiaops.workers.dev/Campaigns'};
test('projection uses native due date, assignee and evidence-only completion',()=>{
 const cell=(s,key)=>projectCampaignTaskCells(columns,s).find(x=>x.column_id===columns[key]);
 assert.deepEqual(cell(task,'todo_due_date').date,['2026-12-18']);
 assert.deepEqual(cell(task,'todo_assignee').user,['U0123456789']);
 assert.equal(cell(task,'todo_completed').checkbox,false);
 assert.equal(cell({...task,status:'COMPLETED'},'todo_completed').checkbox,false);
 assert.equal(cell({...task,status:'COMPLETED',validatedComplete:true},'todo_completed').checkbox,true);
 assert.equal(cell({...task,status:'COMPLETED',validatedComplete:false},'todo_completed').checkbox,false);
});
test('rejects unauthorized, simulation, COE, mismatched identities and fabricated completion',()=>{
 for(const p of [{authorized:false},{simulation:true},{activeClient:false},{assigneeRole:'COE'},{assigneeRole:'TL'},{listOwnerId:1001},{listOwnerSlackId:'U0123456788'},{campaignStatus:'ARCHIVED'},{taskId:'2006-02-12-2026:TASK:LIST-01'},{validatedComplete:true},{dueDate:'2026-02-31'},{cardUrl:'http://fixture.slack.com/archives/D0123456789/p1234567890123456'},{lynxUrl:'https://evil.example/Campaigns'}])
  assert.throws(()=>projectCampaignTaskCells(columns,{...task,...p}));
});
test('duplicate reconciliation fails closed',()=>{
 const row={id:'Rec0123456789',fields:[{column_id:columns.task_key,text:task.taskId}]};
 assert.equal(findCampaignListItem([row],columns,task.taskId),row.id);
 assert.equal(findCampaignListItem([],columns,task.taskId),null);
 assert.throws(()=>findCampaignListItem([row,row],columns,task.taskId));
});
test('bot scopes, create/update/delete and permalink API payloads',async()=>{
 const calls=[];
 const client=campaignListsClient('fixture-token',async(url,init)=>{
  calls.push({url,init});
  const method=new URL(url).pathname.split('/').at(-1);
  let body={ok:true};
  if(method==='auth.test')body={ok:true,team_id:'T0123456789',bot_id:'B0123456789'};
  if(method==='slackLists.items.create')body={ok:true,item:{id:'Rec0123456789'}};
  if(method==='slackLists.items.list')body={ok:true,items:[],response_metadata:{next_cursor:''}};
  if(method==='chat.getPermalink')body={ok:true,permalink:task.cardUrl};
  return new Response(JSON.stringify(body),{headers:{'x-oauth-scopes':'chat:write,lists:read,lists:write'}});
 });
 assert.deepEqual(await client.probe(),{teamId:'T0123456789',botId:'B0123456789',botUserId:null,listsRead:true,listsWrite:true});
 assert.equal(calls[0].init.headers['Content-Type'],'application/x-www-form-urlencoded');
 assert.ok(calls[0].init.body instanceof URLSearchParams);
 await client.grantRead('F0123456789',task.slackUserId);
 assert.equal(JSON.parse(calls.at(-1).init.body).access_level,'read');
 await client.grantWrite('F0123456789',task.slackUserId);
 assert.equal(JSON.parse(calls.at(-1).init.body).access_level,'write');
 assert.equal(await client.createItem('F0123456789',columns,task),'Rec0123456789');
 await client.updateItem('F0123456789','Rec0123456789',columns,{...task,status:'COMPLETED',validatedComplete:true});
 assert.equal(JSON.parse(calls.at(-1).init.body).cells.find(c=>c.column_id===columns.todo_completed).checkbox,true);
 assert.deepEqual(await client.readPage('F0123456789'),{items:[],cursor:null});
 await client.deleteItem('F0123456789','Rec0123456789');
 assert.equal(JSON.parse(calls.at(-1).init.body).id,'Rec0123456789');
 assert.equal(await client.getPermalink('D0123456789','1234567890.123456'),task.cardUrl);
 assert.equal(calls.at(-1).init.method,'GET');
 assert.equal(new URL(calls.at(-1).url).searchParams.get('channel'),'D0123456789');
});
test('rate limit and uncertainty do not cause duplicate retries',async()=>{
 let calls=0;
 const c=campaignListsClient('fixture-token',async()=>{calls++;return new Response('{"ok":false,"error":"ratelimited"}',{status:429,headers:{'retry-after':'45'}})});
 await assert.rejects(()=>c.createItem('F0123456789',columns,task),e=>e instanceof CampaignListApiError&&e.retryAfter===45);
 assert.equal(calls,1);
 const uncertain=campaignListsClient('fixture-token',async()=>{throw Error('network')});
 await assert.rejects(()=>uncertain.createItem('F0123456789',columns,task),e=>e instanceof CampaignListApiError&&e.uncertain===true);
});

import {runPrivateListPilot,handleCampaignListCommand,isCampaignListCommand} from '../src/features/campaigns/slackListsPilot.js';
const owner='U0AVDCE4CNB',channel='D0123456789';
const env={SLACK_BOT_TOKEN:'fixture-token',CHUCK_SLACK_BOT_ID:'B0123456789',CHUCK_SUPERADMIN_USER_IDS:owner};
function pilotFixture(){
 const store=new Map(),list=[],calls=[];
 const storage={get:async k=>structuredClone(store.get(k)),put:async(k,v)=>store.set(k,structuredClone(v))};
 const row=(snapshot)=>({id:'Rec0123456789',fields:projectCampaignTaskCells(columns,snapshot).map(c=>c.rich_text?{...c,text:c.rich_text[0].elements[0].elements[0].text}:c)});
 const client={
  probe:async()=>({teamId:'T0123456789',botId:env.CHUCK_SLACK_BOT_ID,listsRead:true,listsWrite:true}),
  createPrivateList:async()=>{calls.push('create list');return {listId:'F0123456789',columns}},
  grantRead:async()=>{calls.push('grant read')},
  getPermalink:async()=>task.cardUrl,
  readPage:async()=>({items:structuredClone(list),cursor:null}),
  createItem:async(id,c,s)=>{calls.push('create item');list.push(row(s));return list[0].id;},
  updateItem:async(id,r,c,s)=>{calls.push('update item');list[0]=row(s)}
 };
 const post=async()=>{calls.push('post card');return {channel,ts:'1234567890.123456'}};
 const run=(mode,who=owner)=>runPrivateListPilot(storage,env,{mode,user:who,channel},{makeClient:()=>client,post});
 return {run,client,calls,list,store};
}
test('isolated private pilot creates once, repeats without duplicate and completes on readback',async()=>{
 const f=pilotFixture();
 const created=await f.run('pilot');
 assert.equal(created.completed,false);
 assert.equal(created.listId,'F0123456789');
 await f.run('pilot');
 const completed=await f.run('pilot complete');
 assert.equal(completed.completed,true);
 assert.equal(f.calls.filter(x=>x==='create list').length,1);
 assert.equal(f.calls.filter(x=>x==='create item').length,1);
 assert.equal(f.calls.filter(x=>x==='post card').length,1);
 assert.equal((await f.run('pilot')).completed,true);
});
test('pilot fails closed for unauthorized actor and uncertain list creation',async()=>{
 const f=pilotFixture();
 await assert.rejects(()=>f.run('pilot','U0123456789'));
 assert.equal(f.calls.length,0);
 let attempts=0;
 f.client.createPrivateList=async()=>{attempts++;throw Error('transport failed');};
 await assert.rejects(()=>f.run('pilot'));
 await assert.rejects(()=>f.run('pilot'));
 assert.equal(attempts,1);
});
test('pilot recovers known card if only permalink lookup failed',async()=>{
 const f=pilotFixture();let attempts=0;
 f.client.getPermalink=async()=>{if(++attempts===1)throw Error('temporary');return task.cardUrl;};
 await assert.rejects(()=>f.run('pilot'));
 const result=await f.run('pilot');
 assert.equal(result.completed,false);
 assert.equal(f.calls.filter(x=>x==='post card').length,1);
});
test('owner-only diagnostic is read-only and unavailable to channel actors',async()=>{
 const messages=[];let probes=0;
 const send=async(ctx,msg)=>messages.push(msg);
 const makeClient=()=>({probe:async()=>{probes++;return {botId:env.CHUCK_SLACK_BOT_ID,listsRead:true,listsWrite:true};}});
 const base={type:'message',text:'campaign lists check',channel_type:'im',user:owner,channel};
 await handleCampaignListCommand({env},{...base,user:'U0123456789'},{send,makeClient});
 await handleCampaignListCommand({env},{...base,channel_type:'channel'},{send,makeClient});
 assert.equal(probes,0);
 await handleCampaignListCommand({env},base,{send,makeClient});
 assert.equal(probes,1);
 assert.match(messages.at(-1),/lists:read: granted/);
});

import {runCampaignProjection,runCampaignSweep,handleCampaignSyncIngress,campaignTaskCard} from '../src/features/campaigns/slackCampaignProjection.js';
import {campaignTaskModal,campaignModalSubmission,handleCampaignTaskInteraction,enqueueCampaignSubmission} from '../src/features/campaigns/slackCampaignInteractions.js';
const cid='2006-02-12-2026', bridgeToken='fixture-only-bridge-token-'.repeat(2);
const syncEnv={...env,CHUCK_CAMPAIGN_SLACK_ENABLED:'true',CHUCK_CAMPAIGN_SLACK_ALLOWED_USERS:task.slackUserId,LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN:bridgeToken};
const canonicalTask={...task,campaignId:cid,taskCode:'CONTENT-02',taskVersion:1,rootVersion:1,mode:'CONTENT'};
function projectionFixture(){
 const store=new Map(),rows=[],calls=[];
 let snapshot={ok:true,campaignId:cid,eligible:true,rootVersion:1,tasks:[canonicalTask]};
 const storage={get:async k=>structuredClone(store.get(k)),put:async(k,v)=>store.set(k,structuredClone(v)),delete:async k=>store.delete(k)};
 const row=s=>({id:'Rec0123456789',fields:projectCampaignTaskCells(columns,s).map(c=>c.rich_text?{...c,text:c.rich_text[0].elements[0].elements[0].text}:c)});
 const client={
  probe:async()=>({teamId:'T0123456789',botId:syncEnv.CHUCK_SLACK_BOT_ID,botUserId:'U0123456777',listsRead:true,listsWrite:true}),
  readListFile:async id=>({id,user:'U0123456777',is_public:false,is_restricted_sharing_enabled:true}),
  createPrivateList:async()=>{calls.push('create list');return {listId:'F0123456789',columns}},
  grantRead:async()=>calls.push('grant read'),grantWrite:async()=>calls.push('grant write'),revokeRead:async()=>calls.push('revoke access'),getPermalink:async()=>task.cardUrl,
  readPage:async(id,cursor,archived)=>({items:archived?[]:structuredClone(rows),cursor:null}),
  createItem:async(id,c,s)=>{calls.push('create item');const item={...row(s),id:'Rec'+String(calls.length).padStart(10,'0')};rows.push(item);return item.id;},
  updateItem:async(id,r,c,s)=>{calls.push('update item');const index=rows.findIndex(x=>x.id===r);const previous=rows[index];rows[index]={...row(s),id:r,fields:[...row(s).fields,...previous.fields.filter(f=>!Object.values(columns).includes(f.column_id))]};},
  deleteItem:async(id,r)=>{calls.push('delete item');const i=rows.findIndex(x=>x.id===r);if(i>=0)rows.splice(i,1);}
 };
 const options={makeClient:()=>client,canonical:async()=>structuredClone(snapshot),openDM:async()=>channel,post:async()=>{calls.push('post card');return {channel,ts:'1234567890.123456'}},update:async(t,c,ts,msg)=>calls.push(msg.includes('no longer')?'redact':'update card')};
 return {run:(e=syncEnv)=>runCampaignProjection(storage,e,cid,options),set:s=>snapshot=s,client,rows,calls,store,options,storage};
}
test('campaign sync creates once, reuses delivery receipt, mirrors validation and retires old access',async()=>{
 const f=projectionFixture();
 assert.equal((await f.run()).updated,1);
 assert.equal((await f.run()).updated,0);
 f.set({ok:true,campaignId:cid,eligible:true,rootVersion:2,tasks:[{...canonicalTask,rootVersion:2,taskVersion:2,status:'COMPLETED',validatedComplete:true}]});
 assert.equal((await f.run()).updated,1);
 assert.equal(f.rows[0].fields.find(c=>c.column_id===columns.todo_completed).checkbox,true);
 for(const k of ['create list','create item','post card'])assert.equal(f.calls.filter(x=>x===k).length,1);
 f.set({ok:true,campaignId:cid,eligible:false,tasks:[]});
 assert.equal((await f.run()).retired,1);
 assert.deepEqual(f.rows,[]);assert.ok(f.calls.includes('redact'));
});
test('campaign sync denies unauthorized or invalid snapshots before Slack writes',async()=>{
 const f=projectionFixture();await assert.rejects(()=>f.run({...syncEnv,CHUCK_CAMPAIGN_SLACK_ENABLED:'false'}));assert.deepEqual(f.calls,[]);
 f.set({ok:true,campaignId:cid,eligible:true,rootVersion:1,tasks:[{...canonicalTask,slackUserId:'U0123456788'}]});
 await assert.rejects(()=>f.run());assert.deepEqual(f.calls,[]);
});
test('campaign queue ingress is gated and accepts only canonical campaign ID',async()=>{
 const jobs=[],e={...syncEnv,CHUCK_REQUEST_PIPELINE:{send:async x=>jobs.push(x)}};
 const req=(token,body)=>new Request('https://chuck.internal/internal/lynx-campaigns/v1/enqueue',{method:'POST',headers:{'x-chuck-campaign-bridge':token},body:JSON.stringify(body)});
 assert.equal((await handleCampaignSyncIngress(req('bad',{campaignId:cid}),e)).status,404);
 assert.equal((await handleCampaignSyncIngress(req(bridgeToken,{campaignId:cid,role:'PM'}),e)).status,400);
 assert.equal((await handleCampaignSyncIngress(req(bridgeToken,{campaignId:cid}),e)).status,202);
 assert.equal(jobs.length,1);assert.equal(jobs[0].type,'CAMPAIGN_SLACK_SYNC');assert.equal(jobs[0].campaignId,cid);
});
test('signed interaction modal sends canonical actor and revisions, not arbitrary completion',async()=>{
 const card=campaignTaskCard(canonicalTask,'https://app.slack.com/lists/T0123456789/F0123456789');
 const button=card.blocks[1].elements.find(x=>x.action_id==='campaign_task_confirm_v1');
 const m=JSON.parse(button.value),view=campaignTaskModal(m);
 const values=Object.fromEntries(['opening','valueProposition','discoveryQuestions','callToAction'].map(k=>[k,{value:{value:'Fixture '+k}}]));
 const submission=campaignModalSubmission(JSON.parse(view.private_metadata),values);
 assert.equal(submission.action,'content');assert.equal(submission.slackUserId,task.slackUserId);assert.equal(submission.expectedRootVersion,1);assert.deepEqual(submission.content.discoveryQuestions,['Fixture discoveryQuestions']);
 let opened=0;const payload={type:'block_actions',actions:[button],user:{id:'U0123456788'},trigger_id:'fixture'};
 assert.equal((await handleCampaignTaskInteraction(payload,syncEnv,{}, {open:async()=>opened++})).handled,true);
 assert.equal(opened,0);
 await handleCampaignTaskInteraction({...payload,user:{id:task.slackUserId}},syncEnv,{}, {open:async()=>opened++});
 assert.equal(opened,1);
});

test('native edit gate requires explicit owner-only sharing confirmation',async()=>{
 const f=projectionFixture(),editable={...syncEnv,CHUCK_CAMPAIGN_SLACK_EDITABLE:'true'};
 assert.equal(campaignListEditable(editable),false);
 await f.run(editable);assert.ok(f.calls.includes('grant read'));assert.ok(!f.calls.includes('grant write'));
 const verified={...editable,CHUCK_CAMPAIGN_SLACK_OWNER_ONLY_SHARING_CONFIRMED:'true'};
 assert.equal(campaignListEditable(verified),true);
 const metadata=f.client.readListFile;
 f.client.readListFile=async id=>({...await metadata(id),is_restricted_sharing_enabled:false});
 await f.run(verified);assert.ok(!f.calls.includes('grant write'));
 f.client.readListFile=metadata;
 await f.run(verified);assert.ok(f.calls.includes('grant write'));
 f.client.readListFile=async()=>{throw new CampaignListApiError('files.info','missing_scope')};
 await f.run(verified);assert.equal(f.calls.filter(x=>x==='grant read').length,2);
});
test('native checkbox, title, deadline and task key drift repaired by stored row ID without overwriting personal notes',async()=>{
 const f=projectionFixture();await f.run();
 const row=f.rows[0],id=row.id,field=k=>row.fields.find(x=>x.column_id===columns[k]);
 field('todo_completed').checkbox=true;field('task_key').text='edited key';field('title').text='edited title';field('todo_due_date').date=['2026-12-30'];
 row.fields.push({column_id:'ColPersonal',text:'My personal note'});
 assert.equal((await f.run()).updated,1);
 assert.equal(f.rows[0].id,id);assert.equal(f.rows[0].fields.find(x=>x.column_id===columns.todo_completed).checkbox,false);
 assert.equal(f.rows[0].fields.find(x=>x.column_id===columns.task_key).text,task.taskId);
 assert.equal(f.rows[0].fields.find(x=>x.column_id===columns.title).text,task.title);
 assert.deepEqual(f.rows[0].fields.find(x=>x.column_id===columns.todo_due_date).date,[task.dueDate]);
 assert.equal(f.rows[0].fields.find(x=>x.column_id==='ColPersonal').text,'My personal note');
 assert.equal(f.calls.filter(x=>x==='create item').length,1);
});
test('deleted managed row repaired once and unowned personal rows retained',async()=>{
 const f=projectionFixture();await f.run();const old=f.rows[0].id;
 f.rows.splice(0,1,{id:'RecPersonal0001',fields:[{column_id:columns.title,text:'Personal task'}]});
 await f.run();await f.run();
 assert.equal(f.calls.filter(x=>x==='create item').length,2);
 assert.ok(f.rows.some(r=>r.id==='RecPersonal0001'));
 assert.ok(!f.rows.some(r=>r.id===old));
});
test('confirmed rate limit allows retry but uncertain creates do not blindly repeat',async()=>{
 const f=projectionFixture(),original=f.client.createItem;
 let attempts=0;f.client.createItem=async(...a)=>{if(++attempts===1)throw new CampaignListApiError('slackLists.items.create','ratelimited',60,false);return original(...a);};
 await assert.rejects(()=>f.run());await f.run();assert.equal(attempts,2);
 const g=projectionFixture();let uncertain=0;g.client.createItem=async()=>{uncertain++;throw new CampaignListApiError('slackLists.items.create','transport_error',null,true)};
 await assert.rejects(()=>g.run());await assert.rejects(()=>g.run());assert.equal(uncertain,1);
});
test('COE schedule uses canonical start and due dates, stays silent until eligible and has no Slack write form',async()=>{
 const f=projectionFixture(),research={...canonicalTask,taskId:cid+':CYCLE:0001:SHEET:01',taskCode:'LIST-01',assigneeRole:'COE',mode:'LYNX_ONLY',startDate:'2026-12-14',dueDate:'2026-12-20',notify:false,statusLabel:'Waiting for targeting',cardUrl:null};
 f.set({ok:true,campaignId:cid,eligible:true,rootVersion:1,tasks:[research]});
 await f.run();assert.equal(f.calls.filter(x=>x==='post card').length,0);
 assert.deepEqual(f.rows[0].fields.find(x=>x.column_id===columns.start_date).date,[research.startDate]);
 assert.ok(!campaignTaskCard(research,'https://app.slack.com/lists/T0123456789/F0123456789').blocks[1].elements.some(x=>x.action_id==='campaign_task_confirm_v1'));
 f.set({ok:true,campaignId:cid,eligible:true,rootVersion:1,tasks:[{...research,notify:true,statusLabel:'PENDING'}]});await f.run();await f.run();
 assert.equal(f.calls.filter(x=>x==='post card').length,1);
 assert.throws(()=>projectCampaignTaskCells(columns,{...research,mode:'CONFIRM'}));
});
test('completed imports produce a managed list row without a new DM',async()=>{
 const f=projectionFixture();f.set({ok:true,campaignId:cid,eligible:true,rootVersion:1,tasks:[{...canonicalTask,status:'COMPLETED',validatedComplete:true}]});await f.run();
 assert.equal(f.calls.filter(x=>x==='post card').length,0);
 assert.equal(f.rows[0].fields.find(x=>x.column_id===columns.todo_completed).checkbox,true);
});
test('catalog cursor survives queue failures and resets after last page',async()=>{
 const store=new Map(),queued=[],storage={get:async k=>store.get(k),put:async(k,v)=>store.set(k,v)};
 const ids=['1-01-12-2026','2-01-12-2026'];
 const canonical=async(e,r,b)=>({ok:true,campaignIds:b.after?[]:ids,next:b.after?null:ids.at(-1)});
 await assert.rejects(()=>runCampaignSweep(storage,syncEnv,{canonical,enqueue:async()=>{throw Error('queue unavailable')}}));assert.equal(store.size,0);
 await runCampaignSweep(storage,syncEnv,{canonical,enqueue:async(e,id)=>queued.push(id)});assert.deepEqual(queued,ids);
 await runCampaignSweep(storage,syncEnv,{canonical,enqueue:async(e,id)=>queued.push(id)});assert.equal([...store.values()][0],'');
});
test('block and resume forms queue exact signed actor and preserve modal on enqueue failure',async()=>{
 const card=campaignTaskCard(canonicalTask,'https://app.slack.com/lists/T0123456789/F0123456789'),button=card.blocks[1].elements.find(x=>x.action_id==='campaign_task_block_v1');
 const view=campaignTaskModal(JSON.parse(button.value)),m=JSON.parse(view.private_metadata);
 const values={reason:{value:{value:'Waiting for the approved targeting brief'}}},submission=campaignModalSubmission(m,values);
 assert.equal(submission.action,'block');assert.equal(submission.slackUserId,task.slackUserId);
 const jobs=[];await enqueueCampaignSubmission({...syncEnv,CHUCK_REQUEST_PIPELINE:{send:async j=>jobs.push(j)}},m,submission);
 assert.equal(jobs[0].type,'CAMPAIGN_SLACK_SUBMIT');assert.deepEqual(jobs[0].submission,submission);
 const payload={type:'view_submission',user:{id:task.slackUserId},view:{...view,state:{values}}};
 const failed=await handleCampaignTaskInteraction(payload,syncEnv,{}, {submit:async()=>{throw Error('queue')}});
 assert.equal(failed.responseBody.response_action,'errors');
});


test('pilot status is read-only, and definitive rejection can be retried without duplicating an uncertain list',async()=>{
 const f=pilotFixture();let probes=0;
 const probe=f.client.probe;f.client.probe=async()=>{probes++;return probe();};
 assert.deepEqual(await f.run('pilot status'),{ok:true,stage:'not_started',hasList:false,hasRow:false});assert.equal(probes,0);
 const create=f.client.createPrivateList;let attempts=0;
 f.client.createPrivateList=async()=>{if(++attempts===1)throw new CampaignListApiError('slackLists.create','ratelimited',60,false);return create();};
 await assert.rejects(()=>f.run('pilot'),e=>e.method==='slackLists.create');
 assert.deepEqual(await f.run('pilot status'),{ok:true,stage:'list_create_rejected',hasList:false,hasRow:false});
 await f.run('pilot');assert.equal(attempts,2);
 assert.deepEqual(await f.run('pilot status'),{ok:true,stage:'verified',hasList:true,hasRow:true});
 const g=pilotFixture();let uncertain=0;g.client.createPrivateList=async()=>{uncertain++;throw new CampaignListApiError('slackLists.create','timeout',null,true);};
 await assert.rejects(()=>g.run('pilot'));assert.equal((await g.run('pilot status')).stage,'creating_list');
 await assert.rejects(()=>g.run('pilot'));assert.equal(uncertain,1);
});
test('reassignment retires the old row and access before creating the new assignee projection',async()=>{
 const storageMap=new Map(),lists=new Map(),grants=new Map(),effects=[];
 const storage={get:async k=>structuredClone(storageMap.get(k)),put:async(k,v)=>storageMap.set(k,structuredClone(v)),delete:async k=>storageMap.delete(k)};
 const newUser='U0123456788',newAssignee=1001;
 const e={...syncEnv,CHUCK_CAMPAIGN_SLACK_ALLOWED_USERS:task.slackUserId+','+newUser};
 let snapshot={ok:true,campaignId:cid,eligible:true,rootVersion:1,tasks:[canonicalTask]};
 const mock={
  probe:async()=>({teamId:'T0123456789',botId:e.CHUCK_SLACK_BOT_ID,botUserId:'U0123456777',listsRead:true,listsWrite:true}),
  createPrivateList:async()=>{const id='F'+String(lists.size+1).padStart(10,'0');lists.set(id,[]);return {listId:id,columns};},
  grantRead:async(id,user)=>{grants.set(id,user);effects.push(['grant',id,user]);},
  revokeRead:async(id,user)=>{assert.equal(grants.get(id),user);grants.delete(id);effects.push(['revoke',id,user]);},
  readPage:async(id,cursor,archived)=>({items:archived?[]:structuredClone(lists.get(id)),cursor:null}),
  createItem:async(id,c,s)=>{const row={id:'Rec'+String(effects.length+1).padStart(10,'0'),fields:projectCampaignTaskCells(c,s).map(f=>f.rich_text?{...f,text:f.rich_text[0].elements[0].elements[0].text}:f)};lists.get(id).push(row);effects.push(['create',id,s.slackUserId]);return row.id;},
  deleteItem:async(id,rowId)=>{lists.set(id,lists.get(id).filter(r=>r.id!==rowId));effects.push(['delete',id]);},
  getPermalink:async()=>task.cardUrl
 };
 const opt={makeClient:()=>mock,canonical:async()=>structuredClone(snapshot),openDM:async()=>channel,post:async()=>({channel,ts:'1234567890.123456'}),update:async()=>effects.push(['redact'])};
 await runCampaignProjection(storage,e,cid,opt);const first=[...lists.keys()][0];
 snapshot={ok:true,campaignId:cid,eligible:true,rootVersion:2,tasks:[{...canonicalTask,taskVersion:2,rootVersion:2,slackUserId:newUser,assigneeId:newAssignee,listOwnerId:newAssignee,listOwnerSlackId:newUser}]};
 const result=await runCampaignProjection(storage,e,cid,opt);const second=[...lists.keys()][1];
 assert.equal(result.retired,1);assert.equal(result.updated,1);
 assert.equal(lists.get(first).length,0);assert.equal(grants.has(first),false);assert.equal(grants.get(second),newUser);
 assert.deepEqual(lists.get(second)[0].fields.find(f=>f.column_id===columns.todo_assignee).user,[newUser]);
 assert.ok(effects.findIndex(x=>x[0]==='revoke')<effects.findIndex(x=>x[0]==='grant'&&x[2]===newUser));
 assert.equal((await runCampaignProjection(storage,e,cid,opt)).updated,0);
 assert.equal(lists.get(second).length,1);
});

 test('connector attribution cannot grant privileges or authorize live campaign sync',async()=>{
 const trailer='\n\n*Sent using* <@U0BHURGRXLL>';
 assert.equal(isCampaignListCommand('campaign lists pilot status'+trailer),true);
 assert.equal(isCampaignListCommand('campaign lists sync '+cid+trailer),false);
 assert.equal(isCampaignListCommand('campaign lists check\nother text'+trailer),false);
 let probes=0;const messages=[];
 const options={send:async(ctx,msg)=>messages.push(msg),makeClient:()=>({probe:async()=>{probes++;return {botId:env.CHUCK_SLACK_BOT_ID,listsRead:true,listsWrite:true};}})};
 const event={type:'message',text:'campaign lists check'+trailer,channel_type:'im',user:owner,channel};
 await handleCampaignListCommand({env},{...event,user:'U0123456788'},options);assert.equal(probes,0);
 await handleCampaignListCommand({env},{...event,bot_id:'B0123456789'},options);assert.equal(probes,0);
 await handleCampaignListCommand({env},event,options);assert.equal(probes,1);
 assert.match(messages.at(-1),/lists:write: granted/);
});

 test('pinned Workers runtime uses manual redirect handling and never forwards credentials',async()=>{
 let calls=0;const transport=campaignListsClient('fixture-token',async(url,init)=>{
  calls++;assert.equal(init.redirect,'manual');assert.equal(init.headers.Authorization,'Bearer fixture-token');
  return new Response(null,{status:302,headers:{location:'https://untrusted.example/redirect'}});
 });
 await assert.rejects(()=>transport.probe(),e=>e instanceof CampaignListApiError&&e.code==='unexpected_redirect'&&e.uncertain===false);
 await assert.rejects(()=>transport.createPrivateList(),e=>e instanceof CampaignListApiError&&e.code==='unexpected_redirect'&&e.uncertain===true);
 assert.equal(calls,2);
});

test('items.info accepts native record envelope and rejects foreign row identity',async()=>{
 const listId='F0123456789',id='Rec0123456789',row={id,list_id:listId,fields:[]};
 const calls=[];
 const c=campaignListsClient('fixture-token',async(url,init)=>{
  calls.push({url,init});
  if(new URL(url).pathname.endsWith('/files.info'))return Response.json({ok:true,file:{id:listId,user:'U0123456777',is_public:false,is_restricted_sharing_enabled:true}});
  return Response.json({ok:true,record:row});
 });
 assert.deepEqual(await c.readItem(listId,id),row);
 assert.equal(campaignListSharingVerified(await c.readListFile(listId),listId,'U0123456777'),true);
 assert.equal(calls.at(-1).init.method,'GET');
 assert.equal(new URL(calls.at(-1).url).searchParams.get('file'),listId);
 assert.equal(campaignListSharingVerified({id:listId,user:'U0123456777',is_public:false},listId,'U0123456777'),false);
 assert.equal(campaignListSharingVerified({id:listId,user:'U0123456777',is_public:true,is_restricted_sharing_enabled:true},listId,'U0123456777'),false);
 await assert.rejects(()=>c.readItem('F0123456788',id));
});
test('unknown write response is uncertain; rate limit and already-deleted row are safe',async()=>{
 const c=campaignListsClient('fixture-token',async()=>Response.json({ok:false,error:'unfamiliar_error'}));
 await assert.rejects(()=>c.createPrivateList(),e=>e.uncertain===true);
 const d=campaignListsClient('fixture-token',async()=>Response.json({ok:false,error:'record_not_found'}));
 await d.deleteItem('F0123456789','Rec0123456789');
 const e=campaignListsClient('fixture-token',async()=>Response.json({ok:false,error:'ratelimited'},{headers:{'Retry-After':'75'}}));
 await assert.rejects(()=>e.createPrivateList(),e=>e.uncertain===false&&e.retryAfter===75);
});
test('localized task failure does not starve unrelated task; receipt is retained',async()=>{
 const f=projectionFixture(),other={...canonicalTask,taskId:cid+':TASK:PREP-01',taskCode:'PREP-01',mode:'CONFIRM'};
 f.set({ok:true,campaignId:cid,eligible:true,rootVersion:1,tasks:[canonicalTask,other]});
 const create=f.client.createItem;let fail=true;
 f.client.createItem=async(id,c,s)=>{if(fail&&s.taskId===canonicalTask.taskId)throw new CampaignListApiError('slackLists.items.create','invalid_arguments');return create(id,c,s)};
 await assert.rejects(()=>f.run(),/campaign_projection_partial/);
 assert.equal(f.rows.length,1);
 assert.equal(f.rows[0].fields.find(x=>x.column_id===columns.task_key).text,other.taskId);
 assert.ok([...f.store.keys()].some(k=>k.includes('failure:')));
 fail=false;await f.run();assert.equal(f.rows.length,2);
 assert.equal((await f.run()).updated,0);
 assert.ok(![...f.store.keys()].some(k=>k.includes('failure:')));
});
test('canonical assignment change before delivery is rejected without Slack writes',async()=>{
 const f=projectionFixture();let n=0;
 f.options.canonical=async()=>++n===1?{ok:true,campaignId:cid,eligible:true,rootVersion:1,tasks:[canonicalTask]}:{ok:true,campaignId:cid,eligible:true,rootVersion:2,tasks:[]};
 await assert.rejects(()=>f.run(),/canonical_snapshot_changed/);
 assert.deepEqual(f.calls,[]);
});
test('confirmed deleted List is replaced once; ambiguous missing List is quarantined',async()=>{
 const f=projectionFixture();await f.run();const old='F0123456789',replacement='F0123456788';
 const read=f.client.readPage,meta=f.client.readListFile;let confirmed=false;
 f.client.readPage=async(id,...args)=>{if(id===old)throw new CampaignListApiError('slackLists.items.list','list_not_found');return read(id,...args)};
 f.client.readListFile=async id=>id===old?{...await meta(id),is_deleted:confirmed}:meta(id);
 f.client.createPrivateList=async()=>{f.calls.push('create list');f.rows.length=0;return {listId:replacement,columns}};
 await assert.rejects(()=>f.run());assert.equal(f.calls.filter(x=>x==='create list').length,1);
 confirmed=true;await f.run();await f.run();
 assert.equal(f.calls.filter(x=>x==='create list').length,2);
 assert.equal(f.rows.length,1);
 assert.equal(f.calls.filter(x=>x==='post card').length,1);
});
test('failed retirement blocks the replacement assignee until old projection is removed',async()=>{
 const f=projectionFixture();await f.run();
 const recipient='U0123456788',newTask={...canonicalTask,assigneeId:1001,listOwnerId:1001,slackUserId:recipient,listOwnerSlackId:recipient,taskVersion:2,rootVersion:2};
 f.set({ok:true,campaignId:cid,eligible:true,rootVersion:2,tasks:[newTask]});
 f.client.deleteItem=async()=>{throw new CampaignListApiError('slackLists.items.delete','internal_error',null,true)};
 await assert.rejects(()=>f.run({...syncEnv,CHUCK_CAMPAIGN_SLACK_ALLOWED_USERS:task.slackUserId+','+recipient}));
 assert.equal(f.rows.length,1);assert.equal(f.calls.filter(x=>x==='create list').length,1);
});
test('unsafe file metadata quarantines the List and blocks new delivery',async()=>{
 const f=projectionFixture();f.client.readListFile=async id=>({id,user:'U0123456777',is_public:true,is_restricted_sharing_enabled:true});
 await assert.rejects(()=>f.run());assert.ok(!f.calls.includes('grant read'));assert.ok(!f.calls.includes('post card'));assert.equal(f.rows.length,0);
});
test('waiting evidence and future review cards do not offer completion',()=>{
 const card=campaignTaskCard({...canonicalTask,notify:false},'https://app.slack.com/lists/T0123456789/F0123456789');
 assert.ok(!card.blocks[1].elements.some(b=>b.action_id==='campaign_task_confirm_v1'));
});

test('pilot never loses uncertain item creation checkpoint during access verification',async()=>{
 const f=pilotFixture();let creates=0;
 f.client.createItem=async()=>{creates++;throw new CampaignListApiError('slackLists.items.create','timeout',null,true)};
 await assert.rejects(()=>f.run('pilot'));assert.equal((await f.run('pilot status')).stage,'creating_item');
 await assert.rejects(()=>f.run('pilot'));assert.equal(creates,1);
});
test('malformed display data isolates one task without blocking valid tasks',async()=>{
 const f=projectionFixture(),other={...canonicalTask,taskId:cid+':TASK:PREP-01',taskCode:'PREP-01',mode:'CONFIRM',title:''};
 f.set({ok:true,campaignId:cid,eligible:true,rootVersion:1,tasks:[other,canonicalTask]});
 await assert.rejects(()=>f.run(),/campaign_projection_partial/);
 assert.equal(f.rows.length,1);assert.equal(f.rows[0].fields.find(x=>x.column_id===columns.task_key).text,canonicalTask.taskId);
});
