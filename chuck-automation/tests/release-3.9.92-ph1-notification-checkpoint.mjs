import assert from 'node:assert/strict';

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`)}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error.message}`)}
}

function createRuntimeEnv(){
  const store=new Map();
  return {
    CONVERSATION_STATE:{
      getByName(name){return {async fetch(_url,init={}){
        const method=String(init.method||'GET').toUpperCase();
        if(method==='GET') return store.has(name)?Response.json({value:store.get(name)}):Response.json({error:'missing'},{status:404});
        if(method==='PUT'){const body=JSON.parse(String(init.body||'{}'));store.set(name,body.value);return Response.json({ok:true})}
        if(method==='DELETE'){store.delete(name);return Response.json({ok:true})}
        return Response.json({error:'unsupported'},{status:405});
      }}}
    },
    __store:store
  };
}

async function createSqliteD1(){
  const {DatabaseSync}=await import('node:sqlite');
  const sql=new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE coe_workbooks (
      workbook_id TEXT PRIMARY KEY, workbook_name TEXT NOT NULL, workbook_owner TEXT NOT NULL,
      processed_at TEXT, total_rows INTEGER NOT NULL DEFAULT 0, appended_rows INTEGER NOT NULL DEFAULT 0,
      processed_rows INTEGER NOT NULL DEFAULT 0, new_contacts INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'CLEANED', status TEXT NOT NULL DEFAULT 'PENDING'
    );
  `);
  function wrap(stmt,params=[]){return {
    bind(...next){return wrap(stmt,next)},
    async run(){const out=stmt.run(...params);return {success:true,meta:{changes:Number(out.changes||0)},results:[]}},
    async all(){return {success:true,results:stmt.all(...params),meta:{}}},
    async first(column){const row=stmt.get(...params);return column?(row?.[column]??null):(row||null)}
  }}
  return {prepare(q){return wrap(sql.prepare(q))},__sql:sql};
}

function approvalPayload(nonce='notify-checkpoint'){
  return {
    team:{id:'T1'}, user:{id:'UOWNER'}, channel:{id:'COWNER'},
    container:{channel_id:'COWNER',message_ts:'2.2'}, message:{ts:'2.2'},
    actions:[{action_id:'coe_cleaner_send_notification',value:nonce}]
  };
}

async function seedSession(env, nonce='notify-checkpoint'){
  const {saveCleanerSession}=await import('../src/features/coe-cleaner/session.js');
  const context={env,teamId:'T1',channelId:'COWNER',channelType:'im',userId:'UOWNER',actorId:'UOWNER',messageTs:'1.1',timestamp:'1.1',threadTs:'',threadRootTs:'1.1'};
  await saveCleanerSession(context,{
    mode:'coe_cleaner',stage:'review_pending',channelId:'COWNER',userId:'UOWNER',reviewNonce:nonce,
    reviewCsvFile:{id:'FCSV',name:'Acro_2026_September_3_Commercial and specialty vehicle.csv'},
    reviewSummary:{client:'Acro',campaign:'Commercial and specialty vehicle',tag:'Acro_2026_September_3_Commercial and specialty vehicle',callRows:305,emailRows:180},
    reviewMessageTs:'2.2',notificationSent:false,databaseQueued:false
  });
  return context;
}

await test('Cleaner approval button is Send Notification to Team while Excel Bridge remains absent', async()=>{
  const {buildCleanerReviewBlocks}=await import('../src/features/coe-cleaner/review.js');
  const text=JSON.stringify(buildCleanerReviewBlocks({callRows:10,emailRows:4},'nonce'));
  assert.match(text,/Send Notification to Team/i);
  assert.doesNotMatch(text,/Bridge\.xlsx/i);
});

await test('Cleaner approval posts team notification before D1 is enqueued', async()=>{
  const {handleCleanerInteraction}=await import('../src/features/coe-cleaner/review.js');
  const env=createRuntimeEnv();
  env.COE_CLEANER_DB=await createSqliteD1();
  const order=[];
  env.COE_CLEANER_PIPELINE={async send(body){order.push(`queue:${body.type}`);return {ok:true}}};
  env.SLACK_BOT_TOKEN='xoxb-test'; env.CLEANER_NEW_SHEET_CHANNEL_ID='CNEW';
  await seedSession(env);
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async (url,init={})=>{
    const href=String(url); let body={}; try{body=JSON.parse(String(init.body||'{}'))}catch{}
    if(href.endsWith('/chat.postMessage')){if(body.channel==='CNEW') order.push('notify');return Response.json({ok:true,ts:'3.3',channel:body.channel||''})}
    if(href.endsWith('/chat.update')) return Response.json({ok:true,ts:body.ts||'2.2',channel:body.channel||''});
    if(href.endsWith('/chat.postEphemeral')) return Response.json({ok:true,message_ts:'3.4'});
    throw new Error(`Unexpected fetch ${href}`);
  };
  try{await handleCleanerInteraction(approvalPayload(),env)}finally{globalThis.fetch=previousFetch}
  assert.deepEqual(order.slice(0,2),['notify','queue:APPEND_PREPARE']);
});

await test('D1 never starts when the team notification fails', async()=>{
  const {handleCleanerInteraction}=await import('../src/features/coe-cleaner/review.js');
  const env=createRuntimeEnv(); env.COE_CLEANER_DB=await createSqliteD1();
  let queueCalls=0;
  env.COE_CLEANER_PIPELINE={async send(){queueCalls++;return {ok:true}}};
  env.SLACK_BOT_TOKEN='xoxb-test'; env.CLEANER_NEW_SHEET_CHANNEL_ID='CNEW';
  await seedSession(env,'notify-failure');
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async (url,init={})=>{
    const href=String(url); let body={}; try{body=JSON.parse(String(init.body||'{}'))}catch{}
    if(href.endsWith('/chat.postMessage')&&body.channel==='CNEW') return Response.json({ok:false,error:'channel_not_found'});
    if(href.endsWith('/chat.postEphemeral')) return Response.json({ok:true,message_ts:'3.4'});
    if(href.endsWith('/chat.postMessage')) return Response.json({ok:true,ts:'3.5',channel:body.channel||''});
    if(href.endsWith('/chat.update')) return Response.json({ok:true,ts:body.ts||'2.2',channel:body.channel||''});
    throw new Error(`Unexpected fetch ${href}`);
  };
  try{await handleCleanerInteraction(approvalPayload('notify-failure'),env)}finally{globalThis.fetch=previousFetch}
  assert.equal(queueCalls,0,'D1 Queue must wait for successful team notification');
});

await test('retry after D1 enqueue failure does not send the team notification twice', async()=>{
  const {handleCleanerInteraction}=await import('../src/features/coe-cleaner/review.js');
  const env=createRuntimeEnv(); env.COE_CLEANER_DB=await createSqliteD1();
  let failQueue=true; let queued=0; let notifications=0;
  env.COE_CLEANER_PIPELINE={async send(){if(failQueue) throw new Error('queue unavailable');queued++;return {ok:true}}};
  env.SLACK_BOT_TOKEN='xoxb-test'; env.CLEANER_NEW_SHEET_CHANNEL_ID='CNEW';
  await seedSession(env,'notify-retry');
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async (url,init={})=>{
    const href=String(url); let body={}; try{body=JSON.parse(String(init.body||'{}'))}catch{}
    if(href.endsWith('/chat.postMessage')){if(body.channel==='CNEW') notifications++;return Response.json({ok:true,ts:'3.3',channel:body.channel||''})}
    if(href.endsWith('/chat.update')) return Response.json({ok:true,ts:body.ts||'2.2',channel:body.channel||''});
    if(href.endsWith('/chat.postEphemeral')) return Response.json({ok:true,message_ts:'3.4'});
    throw new Error(`Unexpected fetch ${href}`);
  };
  try{
    await handleCleanerInteraction(approvalPayload('notify-retry'),env);
    failQueue=false;
    await handleCleanerInteraction(approvalPayload('notify-retry'),env);
  }finally{globalThis.fetch=previousFetch}
  assert.equal(notifications,1,'team notification must be idempotent across D1 retry');
  assert.equal(queued,1,'D1 must enqueue once after retry succeeds');
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.92-ph1 notification checkpoint: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exit(1);
