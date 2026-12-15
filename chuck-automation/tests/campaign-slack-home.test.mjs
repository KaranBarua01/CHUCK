import test from 'node:test';
import assert from 'node:assert/strict';
import {readCampaignHome,campaignHomeView,publishCampaignHome,enqueueCampaignHome,processCampaignHome,handleCampaignHomeEvent,handleCampaignHomeInteraction} from '../src/features/campaigns/slackCampaignHome.js';
import {handleCampaignTaskInteraction} from '../src/features/campaigns/slackCampaignInteractions.js';
import {handleRequestPipelineMessage} from '../src/infrastructure/requestPipeline.js';
const user='U0123456789',other='U0123456788',campaignId='2006-02-12-2026';
const env={CHUCK_CAMPAIGN_HOME_ENABLED:'true',CHUCK_CAMPAIGN_SLACK_ENABLED:'true',CHUCK_CAMPAIGN_SLACK_ALLOWED_USERS:user+','+other,SLACK_BOT_TOKEN:'fixture-token',LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN:'a'.repeat(48)};
const employee={user_id:1001,display_name:'Fixture employee',primary_role_code:'ATL'};
const now=new Date('2026-12-15T20:00:00Z');
const task={authorized:true,simulation:false,activeClient:true,campaignStatus:'DRAFT',campaignId,clientId:2006,taskId:campaignId+':TASK:CONTENT-02',taskCode:'CONTENT-02',taskVersion:1,rootVersion:2,mode:'CONTENT',assigneeRole:'ATL',assigneeId:1001,slackUserId:user,title:'Prepare calling playbook',client:'Fixture client',campaign:'Fixture campaign',status:'PENDING',dueDate:'2026-12-16',validatedComplete:false,notify:true,lynxUrl:'https://lynx.injindiaops.workers.dev/Campaigns'};
const complete={...task,taskId:campaignId+':TASK:PLAN-02',taskCode:'PLAN-02',status:'COMPLETED',validatedComplete:true,notify:false};
const unrelated={...task,taskId:campaignId+':TASK:CONTENT-01',taskCode:'CONTENT-01',assigneeId:1002,slackUserId:other,title:'PRIVATE OTHER TASK'};
function fixture({person=employee,roots=[{campaign_id:campaignId,record_version:2}],tasks=[task,complete,unrelated],afterPerson=person,afterRoots=roots}={}){
 let identityReads=0,rootReads=0,calls=0;
 const db={prepare(sql){return {bind(...args){return {async all(){if(sql.startsWith('SELECT u.user_id')){
  assert.deepEqual(args,[user]);const p=identityReads++===0?person:afterPerson;return {success:true,results:p?[p]:[]};
 }assert.equal(args[0],employee.user_id);assert.ok(sql.includes('v_client_team_assignment_rows'));return {success:true,results:rootReads++===0?roots:afterRoots};}}}}}};
 return {env:{...env,CHUCK_DATA_DB:db},call:async(_,route,body)=>{calls++;assert.equal(route,'snapshot');assert.equal(body.campaignId,campaignId);return {ok:true,campaignId,eligible:true,rootVersion:2,tasks}},calls:()=>calls};
}
function actions(view){return view.blocks.flatMap(b=>b.type==='actions'?b.elements:b.accessory?[b.accessory]:[]);}
test('on-demand Home reads canonical snapshots, never renders another employee task',async()=>{
 const f=fixture(),m=await readCampaignHome(f.env,user,{call:f.call});
 assert.equal(f.calls(),1);assert.deepEqual(m.tasks.map(t=>t.taskId),[task.taskId,complete.taskId]);
 const view=campaignHomeView(m,{now}),body=JSON.stringify(view);
 assert.equal(view.type,'home');assert.ok(body.includes('Due today\\n1'));assert.ok(body.includes('Validated complete\\n1'));assert.ok(!body.includes('PRIVATE OTHER TASK'));
 assert.ok(body.includes('Prepare calling playbook'));assert.equal(actions(view).filter(a=>a.action_id==='campaign_task_confirm_v1').length,1);
 const action=actions(view).find(a=>a.action_id==='campaign_task_confirm_v1');
 assert.equal(JSON.parse(action.value).rootVersion,2);
 assert.equal(JSON.parse(action.value).slackUserId,user);
 let opened;
 const result=await handleCampaignTaskInteraction({type:'block_actions',user:{id:user},trigger_id:'trigger',view:{type:'home'},actions:[action]},env,{}, {open:async(_,trigger,modal)=>{assert.equal(trigger,'trigger');opened=modal}});
 assert.equal(result.handled,true);assert.equal(opened.type,'modal');assert.ok(opened.blocks.some(b=>b.block_id==='opening'));
 const wrong=await handleCampaignTaskInteraction({type:'block_actions',user:{id:other},actions:[action]},env,{}, {open:async()=>assert.fail('cross-user modal')});
 assert.equal(wrong.handled,true);
});
test('COE and unsupported work opens LYNX, only canonical completion is checked',()=>{
 const coe={...employee,primary_role_code:'COE'};
 const research={...task,assigneeRole:'COE',taskId:campaignId+':TASK:LIST-01',taskCode:'LIST-01',mode:'LYNX_ONLY',title:'Prepare workbook',status:'COMPLETED',validatedComplete:false,notify:false};
 const view=campaignHomeView({employee:coe,tasks:[research]},{now});
 assert.ok(JSON.stringify(view).includes('Needs revalidation'));
 assert.ok(actions(view).some(a=>a.action_id==='campaign_task_lynx'&&a.text.text==='Open in LYNX'));
 assert.ok(!actions(view).some(a=>a.action_id==='campaign_task_confirm_v1'));
 assert.ok(JSON.stringify(view).includes('Validated complete\\n0'));
});
test('identity revoked, role change, invalid date, changed root and disabled flag fail closed',async()=>{
 const revoked=fixture({afterPerson:null});
 assert.deepEqual((await readCampaignHome(revoked.env,user,{call:revoked.call})).tasks,[]);
 const changed=fixture({afterPerson:{...employee,primary_role_code:'PM'}});
 await assert.rejects(()=>readCampaignHome(changed.env,user,{call:changed.call}),/scope_changed/);
 const bad=fixture({tasks:[{...task,dueDate:'2026-02-31'}]});
 await assert.rejects(()=>readCampaignHome(bad.env,user,{call:bad.call}),/invalid_task/);
 const root=fixture({afterRoots:[{campaign_id:campaignId,record_version:3}]});
 await assert.rejects(()=>readCampaignHome(root.env,user,{call:root.call}),/scope_changed/);
 assert.equal((await readCampaignHome({...env,CHUCK_CAMPAIGN_HOME_ENABLED:'false'},user)).disabled,true);
 const denied=fixture({person:null});assert.equal((await readCampaignHome(denied.env,user,{call:denied.call})).employee,null);assert.equal(denied.calls(),0);
});
test('empty and bounded task pages, completed filter, partial count labels',()=>{
 const empty=campaignHomeView({employee,tasks:[]},{now});
 assert.ok(JSON.stringify(empty).includes('No assigned open campaign tasks'));
 const tasks=Array.from({length:75},(_,i)=>({...task,taskId:task.taskId+i,title:'Work '+i}));
 const first=campaignHomeView({employee,tasks,limited:true},{now});
 assert.ok(first.blocks.length<100);assert.equal(actions(first).filter(a=>a.action_id==='campaign_task_confirm_v1').length,20);assert.ok(JSON.stringify(first).includes('Partial portfolio'));
 const next=campaignHomeView({employee,tasks},{now,page:3});assert.equal(actions(next).filter(a=>a.action_id==='campaign_task_confirm_v1').length,15);
 const done=campaignHomeView({employee,tasks:[task,complete]},{now,filter:'COMPLETED'});
 assert.equal(actions(done).filter(a=>a.action_id==='campaign_task_confirm_v1').length,0);
});
test('only signed ingress caller-selected Slack identity is queued; Messages tab does not refresh',async()=>{
 const seen=[],enqueue=async(_,u,opts)=>seen.push({u,opts});
 assert.equal(await handleCampaignHomeEvent({type:'event_callback',event:{type:'app_home_opened',tab:'messages',user}},env,{enqueue}),true);
 assert.equal(seen.length,0);
 await handleCampaignHomeEvent({type:'event_callback',event:{type:'app_home_opened',tab:'home',user,view:{hash:'123.45'}}},env,{enqueue});
 assert.deepEqual(seen,[{u:user,opts:{hash:'123.45'}}]);
 await handleCampaignHomeInteraction({type:'block_actions',user:{id:user},view:{type:'home',hash:'123.46'},actions:[{action_id:'campaign_home_filter_completed_v1',value:JSON.stringify({filter:'COMPLETED',page:0,user:other})}]},env,{enqueue});
 assert.equal(seen.at(-1).u,user);assert.equal(seen.at(-1).opts.filter,'COMPLETED');
 await handleCampaignHomeInteraction({type:'block_actions',user:{id:user},view:{type:'modal'},actions:[{action_id:'campaign_home_refresh_v1'}]},env,{enqueue});
 assert.equal(seen.length,2);
 const jobs=[];await enqueueCampaignHome({...env,CHUCK_REQUEST_PIPELINE:{send:async j=>jobs.push(j)}},user);
 assert.equal(jobs[0].type,'CAMPAIGN_SLACK_HOME');assert.equal(jobs[0].user,user);
 const processed=await handleRequestPipelineMessage(jobs[0],env,{}, {processCampaignHome:async(_,job)=>({status:job.user})});assert.equal(processed.status,user);
});
test('publishes only a personal Slack Home; read failure renders safe refresh state, no credentials in errors',async()=>{
 const r=await publishCampaignHome(env,user,{type:'home',blocks:[]},{hash:'123.45',fetcher:async(url,init)=>{
  assert.equal(url,'https://slack.com/api/views.publish');assert.equal(init.redirect,'manual');assert.equal(init.headers.Authorization,'Bearer fixture-token');assert.equal(JSON.parse(init.body).user_id,user);assert.equal(JSON.parse(init.body).hash,'123.45');return new Response('{"ok":true}');
 }});assert.equal(r.status,'published');
 const stale=await publishCampaignHome(env,user,{type:'home',blocks:[]},{fetcher:async()=>new Response('{"ok":false,"error":"hash_conflict"}')});assert.equal(stale.status,'superseded');
 let view;
 await processCampaignHome(env,{type:'CAMPAIGN_SLACK_HOME',user},{read:async()=>{throw Error('private-data')},publish:async(_,u,v)=>{assert.equal(u,user);view=v;return {status:'published'}}});
 assert.ok(JSON.stringify(view).includes('could not be verified'));assert.ok(!JSON.stringify(view).includes('private-data'));
});

test('Workers-compatible manual transport never follows credential-bearing redirects',async()=>{
 let calls=0;
 await assert.rejects(()=>publishCampaignHome(env,user,{type:'home',blocks:[]},{fetcher:async(_,init)=>{calls++;assert.equal(init.redirect,'manual');return new Response('',{status:302,headers:{location:'https://example.invalid'}})}}),/campaign_home_publish_redirect/);
 assert.equal(calls,1);
});

import {refreshChangedCampaignHomes,validateSnapshot} from '../src/features/campaigns/slackCampaignProjection.js';
import {validCampaignListTaskId,projectCampaignTaskCells} from '../src/integrations/slack/campaignLists.js';
const weeklyReview={...task,taskId:campaignId+':CYCLE:0001:SHEET:01:VERIFY',taskCode:'LIST-02',mode:'LYNX_ONLY',status:'AWAITING_APPROVAL',statusLabel:'Ready for ATL verification',notify:true};
test('weekly ATL review has a distinct read-only task ID and never opens a research write modal',async()=>{
 const f=fixture({tasks:[weeklyReview]}),m=await readCampaignHome(f.env,user,{call:f.call});
 const view=campaignHomeView(m,{now});assert.equal(m.tasks.length,1);
 assert.ok(JSON.stringify(view).includes('Ready for ATL verification'));assert.ok(JSON.stringify(view).includes('Awaiting verification / approval\\n1'));
 assert.ok(actions(view).some(a=>a.text.text==='Review workbook'));assert.ok(!actions(view).some(a=>a.action_id==='campaign_task_confirm_v1'));
 assert.equal(validCampaignListTaskId(weeklyReview.taskId),true);
 const snapshot=t=>({ok:true,campaignId,eligible:true,rootVersion:2,tasks:[t]});
 for(const bad of [{assigneeRole:'COE'},{taskCode:'LIST-01'},{mode:'CONFIRM'}])assert.throws(()=>validateSnapshot(snapshot({...weeklyReview,...bad}),campaignId,env));
});
test('Home refreshes affected recipients only, including removal and reassignment',async()=>{
 const saved=new Map(),storage={get:async k=>structuredClone(saved.get(k)),put:async(k,v)=>saved.set(k,structuredClone(v))},sent=[];
 const options={enqueue:async(_,u)=>{sent.push(u);return {queued:true}}};
 const refresh=(items,prior=[])=>refreshChangedCampaignHomes(storage,env,campaignId,items,prior,options);
 assert.equal(await refresh([task]),1);assert.deepEqual(sent,[user]);
 assert.equal(await refresh([task]),0);assert.equal(sent.length,1);
 const moved={...task,taskVersion:2,slackUserId:other,assigneeId:1002};
 assert.equal(await refresh([moved]),2);assert.deepEqual(sent.slice(1).sort(),[other,user].sort());
 assert.equal(await refresh([moved]),0);
 assert.equal(await refresh([]),1);assert.equal(sent.at(-1),other);
 assert.equal(await refresh([], [{user:other,taskId:moved.taskId}]),0,'retired List state does not cause repeated Home refresh');
});
test('failed Home enqueue retains the pending change and retries only that recipient',async()=>{
 const saved=new Map(),storage={get:async k=>structuredClone(saved.get(k)),put:async(k,v)=>saved.set(k,structuredClone(v))},sent=[];
 let fail=true;
 const enqueue=async(_,u)=>{sent.push(u);if(u===user&&fail)throw Error('queue unavailable');return {queued:true}};
 const items=[task,unrelated];
 await assert.rejects(()=>refreshChangedCampaignHomes(storage,env,campaignId,items,[],{enqueue}),/queue unavailable/);
 assert.deepEqual(sent,[other,user]);fail=false;
 assert.equal(await refreshChangedCampaignHomes(storage,env,campaignId,items,[],{enqueue}),1);
 assert.deepEqual(sent,[other,user,user]);
});
test('Home offers blocker and resume controls without completing waiting tasks',()=>{
 const blocked={...task,status:'BLOCKED',notify:false};
 const view=campaignHomeView({employee,tasks:[blocked]},{now});
 assert.ok(actions(view).some(a=>a.action_id==='campaign_task_resume_v1'));
 assert.ok(!actions(view).some(a=>a.action_id==='campaign_task_confirm_v1'));
 const open=campaignHomeView({employee,tasks:[task]},{now});assert.ok(actions(open).some(a=>a.action_id==='campaign_task_block_v1'));
});

test('COE earns submission completion credit while outstanding ATL verification stays visible',()=>{
 const coe={...employee,primary_role_code:'COE'};
 const submitted={...task,assigneeRole:'COE',taskId:campaignId+':CYCLE:0001:SHEET:01',taskCode:'LIST-01',mode:'LYNX_ONLY',status:'COMPLETED',validatedComplete:true,statusLabel:'Submitted - review pending',notify:false};
 const view=campaignHomeView({employee:coe,tasks:[submitted]},{now,filter:'COMPLETED'});
 assert.ok(JSON.stringify(view).includes('Validated complete\\n1'));assert.ok(JSON.stringify(view).includes('Awaiting verification / approval\\n1'));
 assert.ok(JSON.stringify(view).includes('Submitted - review pending'));
});
