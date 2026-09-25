import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

function runtimeEnv(){
  const store=new Map();
  return {CHUCK_ADMIN_PASSWORD:'secret',SLACK_BOT_TOKEN:'x',CONVERSATION_STATE:{getByName(name){return{async fetch(url,init={}){const method=String(init.method||'GET').toUpperCase();const path=new URL(url).pathname;if(path!=='/infra/value')return Response.json({error:'bad'},{status:405});if(method==='GET')return store.has(name)?Response.json({value:store.get(name)}):Response.json({error:'missing'},{status:404});if(method==='PUT'){store.set(name,JSON.parse(String(init.body||'{}')).value);return Response.json({ok:true});}if(method==='DELETE'){store.delete(name);return Response.json({ok:true});}return Response.json({error:'bad'},{status:405});}};}},__store:store};
}
const {createPendingCoeDataAction,getPendingCoeDataAction}=await import('../src/features/coe/data/authState.js');
const {handleCoeDataImmediateInteraction,COE_DATA_APPROVE_ACTION_ID,COE_DATA_AUTH_CALLBACK_ID,coeDataCommandRequiresPassword}=await import('../src/features/coe/data/interactions.js');
const env=runtimeEnv();

assert.equal(coeDataCommandRequiresPassword('DB_UPSERT'),false);
assert.equal(coeDataCommandRequiresPassword('COE_REUSE'),false);
assert.equal(coeDataCommandRequiresPassword('BRIDGE_TO_COE_MASTER'),false);
assert.equal(coeDataCommandRequiresPassword('OUTREACH_UPDATE'),true);
assert.equal(coeDataCommandRequiresPassword('FUTURE_UNKNOWN_COMMAND'),true);

// DB_Upsert is confirmation-only: Apply dispatches directly and no modal opens.
const dbPending=await createPendingCoeDataAction(env,{userId:'UCOE',channelId:'DCOE'},{command:'DB_UPSERT',payload:{fileId:'F1'},preview:{totalRows:10}});
let opened=null, dispatched=null;
const dbClick=await handleCoeDataImmediateInteraction({type:'block_actions',user:{id:'UCOE'},trigger_id:'T1',actions:[{action_id:COE_DATA_APPROVE_ACTION_ID,value:dbPending.id}]},env,{openSlackModal:async(_t,_tr,m)=>{opened=m;},dispatchAuthorizedCoeDataAction:async(_env,p)=>{dispatched=p;return{queued:true}}});
assert.equal(dbClick.handled,true);
assert.equal(opened,null,'DB_Upsert must not open a password modal');
assert.equal(dispatched.command,'DB_UPSERT');
assert.equal(await getPendingCoeDataAction(env,dbPending.id,'UCOE'),null);

// Outreach Update remains password protected.
const outreachPending=await createPendingCoeDataAction(env,{userId:'UCOE',channelId:'DCOE'},{command:'OUTREACH_UPDATE',payload:{fileId:'F2'},preview:{totalRows:10}});
opened=null; dispatched=null;
const outreachClick=await handleCoeDataImmediateInteraction({type:'block_actions',user:{id:'UCOE'},trigger_id:'T2',actions:[{action_id:COE_DATA_APPROVE_ACTION_ID,value:outreachPending.id}]},env,{openSlackModal:async(_t,_tr,m)=>{opened=m;},dispatchAuthorizedCoeDataAction:async()=>{throw new Error('must not dispatch before password')}});
assert.equal(outreachClick.handled,true);
assert.equal(opened.callback_id,COE_DATA_AUTH_CALLBACK_ID);
const wrong=await handleCoeDataImmediateInteraction({type:'view_submission',user:{id:'UCOE'},view:{callback_id:COE_DATA_AUTH_CALLBACK_ID,private_metadata:JSON.stringify({pendingId:outreachPending.id}),state:{values:{coe_data_password:{password:{value:'wrong'}}}}}},env,{dispatchAuthorizedCoeDataAction:async()=>{throw new Error('must not dispatch')}});
assert.equal(wrong.responseBody.response_action,'errors');
const good=await handleCoeDataImmediateInteraction({type:'view_submission',user:{id:'UCOE'},view:{callback_id:COE_DATA_AUTH_CALLBACK_ID,private_metadata:JSON.stringify({pendingId:outreachPending.id}),state:{values:{coe_data_password:{password:{value:'secret'}}}}}},env,{dispatchAuthorizedCoeDataAction:async(_env,p)=>{dispatched=p;return{queued:true}}});
assert.equal(good.responseBody.response_action,'clear');
assert.equal(dispatched.command,'OUTREACH_UPDATE');
assert.equal(await getPendingCoeDataAction(env,outreachPending.id,'UCOE'),null);

assert.equal(JSON.stringify(env.__store).includes('secret'),false);
console.log('3.9.99.5 auth policy PASS');
