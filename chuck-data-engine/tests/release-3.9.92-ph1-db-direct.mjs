import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`)}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error.message}`)}
}

function createQueue(){
  const messages=[];
  return {
    messages,
    async send(body){messages.push(structuredClone(body));return {ok:true}},
    async sendBatch(items){for(const item of items)messages.push(structuredClone(item.body));return {ok:true}}
  };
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
    CREATE TABLE bridge_contacts (
      bridge_id TEXT PRIMARY KEY, workbook_name TEXT, company_name TEXT, industry TEXT,
      first_name TEXT, last_name TEXT, email_id TEXT, job_title TEXT, contact_phone TEXT,
      extension TEXT, company_phone TEXT, linkedin_url TEXT, company_domain_name TEXT,
      state TEXT, country TEXT, time_zone TEXT, client TEXT, tags TEXT, product TEXT, appearances TEXT
    );
    CREATE INDEX idx_bridge_email_normalized ON bridge_contacts (LOWER(TRIM(email_id)));
    CREATE TABLE coe_workbooks (
      workbook_id TEXT PRIMARY KEY, workbook_name TEXT NOT NULL, workbook_owner TEXT NOT NULL,
      processed_at TEXT, total_rows INTEGER NOT NULL DEFAULT 0, appended_rows INTEGER NOT NULL DEFAULT 0,
      processed_rows INTEGER NOT NULL DEFAULT 0, new_contacts INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'CLEANED', status TEXT NOT NULL DEFAULT 'PENDING'
    );
  `);
  function wrap(stmt,params=[]){return {
    bind(...next){return wrap(stmt,next)},
    async run(){const out=stmt.run(...params);return {success:true,meta:{changes:Number(out.changes||0),last_row_id:Number(out.lastInsertRowid||0)},results:[]}},
    async all(){return {success:true,results:stmt.all(...params),meta:{}}},
    async first(column){const row=stmt.get(...params);return column?(row?.[column]??null):(row||null)}
  }}
  return {prepare(q){return wrap(sql.prepare(q))},async batch(statements){sql.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.run());sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}},__sql:sql};
}

await test('Cleaner owner approval posts team notification then queues D1 directly without Bridge', async()=>{
  const {saveCleanerSession}=await import('../src/features/coe-cleaner/session.js');
  const {handleCleanerInteraction,CLEANER_ACTION_APPROVE}=await import('../src/features/coe-cleaner/review.js');
  const db=await createSqliteD1(); const queue=createQueue(); const env=createRuntimeEnv();
  Object.assign(env,{COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:queue,SLACK_BOT_TOKEN:'xoxb-test',CLEANER_NEW_SHEET_CHANNEL_ID:'CNEW'});
  const context={env,teamId:'T1',channelId:'COWNER',channelType:'im',userId:'UOWNER',actorId:'UOWNER',messageTs:'1.1',timestamp:'1.1',threadTs:'',threadRootTs:'1.1'};
  await saveCleanerSession(context,{mode:'coe_cleaner',stage:'review_pending',channelId:'COWNER',userId:'UOWNER',reviewNonce:'nonce-direct-db',reviewCsvFile:{id:'FCSV',name:'Direct.csv'},reviewSummary:{callRows:2,emailRows:1},reviewMessageTs:'2.2'});
  const calls=[];const previousFetch=globalThis.fetch;
  globalThis.fetch=async (url,init={})=>{const href=String(url);let body={};try{body=JSON.parse(String(init.body||'{}'))}catch{};if(href.startsWith('https://slack.com/api/')){calls.push({href,body});return Response.json({ok:true,ts:body.ts||'3.3',channel:body.channel||''})}throw new Error(`Unexpected fetch ${href}`)};
  try{await handleCleanerInteraction({team:{id:'T1'},user:{id:'UOWNER'},channel:{id:'COWNER'},container:{channel_id:'COWNER',message_ts:'2.2'},message:{ts:'2.2'},actions:[{action_id:CLEANER_ACTION_APPROVE,value:'nonce-direct-db'}]},env)}finally{globalThis.fetch=previousFetch}
  assert.equal(queue.messages.filter(x=>x.type==='APPEND_PREPARE').length,1,'Cleaner approval must queue D1');
  assert.equal(calls.filter(c=>c.href.endsWith('/chat.postMessage')&&c.body.channel==='CNEW').length,1,'Cleaner approval must post the team notification');
  const src=await (await import('node:fs/promises')).readFile(new URL('../src/features/coe-cleaner/review.js',import.meta.url),'utf8');
  assert.doesNotMatch(src,/syncCleanerResultToBridge/);
  assert.match(src,/sendApprovedNewSheetNotification/);
});

await test('Cleaner review UX restores Send Notification to Team while Bridge remains absent', async()=>{
  const {buildCleanerReviewBlocks}=await import('../src/features/coe-cleaner/review.js');
  const blocks=buildCleanerReviewBlocks({callRows:10,emailRows:4},'nonce');
  const text=JSON.stringify(blocks);
  assert.match(text,/COE database/i);
  assert.doesNotMatch(text,/Bridge\.xlsx/i);
  assert.match(text,/Send Notification to Team/i);
});

await test('DB_Upsert command is recognized and legacy Bridge_Upsert remains an alias', async()=>{
  const feature=(await import('../src/features/bridgeUpsert.js')).default;
  assert.equal(await feature.match({text:'DB_Upsert',env:{}}),true);
  assert.equal(await feature.match({text:'Bridge_Upsert',env:{}}),true);
  assert.match(String(feature.label),/DB/i);
});

await test('DB_Upsert Slack flow accepts an already-cleaned XLSX and starts D1 without Cleaner', async()=>{
  const feature=(await import('../src/features/bridgeUpsert.js')).default;
  const db=await createSqliteD1(); const queue=createQueue(); const env=createRuntimeEnv();
  Object.assign(env,{COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:queue,SLACK_BOT_TOKEN:'xoxb-test'});
  const rows=[
    ['Date','Company Name','Industry','First Name','Last Name','Email ID','Job Title','Contact Phone','Company Domain Name','Campaign','Client','Tags','Product'],
    ['9/1/2026','ABC','Industrial','A','One','a@abc.com','Buyer','','abc.com','Camp','Client','Tag','Widget']
  ];
  const bytes=new TextEncoder().encode(JSON.stringify({rows}));
  const posts=[]; const previousFetch=globalThis.fetch;
  globalThis.fetch=async (url,init={})=>{
    const href=String(url); let body={}; try{body=JSON.parse(String(init.body||'{}'))}catch{}
    if(href.includes('/files.info?file=FUP')) return Response.json({ok:true,file:{id:'FUP',name:'Old_Cleaned.xlsx',url_private_download:'https://files.slack.test/old.xlsx',mimetype:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}});
    if(href==='https://files.slack.test/old.xlsx') return new Response(bytes,{status:200});
    if(href.endsWith('/chat.postMessage')){posts.push(body);return Response.json({ok:true,ts:'1.1',channel:body.channel||'DUP'})}
    throw new Error(`Unexpected fetch ${href}`);
  };
  const base={env,teamId:'T1',channelId:'DUP',channelType:'im',userId:'UOWNER',actorId:'UOWNER',messageTs:'1.0',timestamp:'1.0',threadTs:'',threadRootTs:'1.0'};
  try{
    await feature.run({...base,text:'DB_Upsert',event:{}});
    await feature.run({...base,text:'',event:{files:[{id:'FUP',name:'Old_Cleaned.xlsx',filetype:'xlsx'}]}});
  }finally{globalThis.fetch=previousFetch}
  assert.ok(posts.some(p=>/DB_Upsert activated/i.test(String(p.text||''))));
  assert.ok(posts.some(p=>/DB_Upsert started/i.test(String(p.text||''))));
  assert.equal(queue.messages.filter(x=>x.type==='APPEND_PREPARE_WORKBOOK').length,1);
  assert.equal(queue.messages.some(x=>x.type==='APPEND_PREPARE'),false,'historical XLSX must use workbook prepare, not Cleaner CSV prepare');
});

await test('historical cleaned workbook import creates a retry-safe D1 job and queues workbook preparation', async()=>{
  const mod=await import('../src/features/coe-cleaner/d1Pipeline.js');
  assert.equal(typeof mod.queueCleanedWorkbookDatabaseImport,'function');
  const db=await createSqliteD1(); const queue=createQueue();
  const context={env:{COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:queue},userId:'UOWNER'};
  const result=await mod.queueCleanedWorkbookDatabaseImport({context,fileRef:{id:'FXLSX',name:'Legacy_Cleaned.xlsx'},totalRows:199});
  assert.equal(result.queued,true);
  assert.equal(queue.messages.length,1);
  assert.equal(queue.messages[0].type,'APPEND_PREPARE_WORKBOOK');
  assert.equal(queue.messages[0].workbookFile.id,'FXLSX');
  const again=await mod.queueCleanedWorkbookDatabaseImport({context,fileRef:{id:'FOTHER',name:'Legacy_Cleaned.xlsx'},totalRows:199});
  assert.equal(again.alreadyQueued,true,'same workbook name must be retry-safe');
  assert.equal(queue.messages.length,1,'retry-safe request must not queue a duplicate job');
});

await test('DB_Upsert workbook prepare feeds append/dedupe and completes in D1', async()=>{
  const mod=await import('../src/features/coe-cleaner/d1Pipeline.js');
  const db=await createSqliteD1(); const queue=createQueue();
  const context={env:{COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:queue},userId:'UOWNER'};
  const fileRef={id:'FXLSX2',name:'Historical_Already_Cleaned.xlsx'};
  const queued=await mod.queueCleanedWorkbookDatabaseImport({context,fileRef,totalRows:2});
  const prepare=queue.messages.shift();
  const rows=[
    ['Date','Company Name','Industry','First Name','Last Name','Email ID','Job Title','Contact Phone','Company Domain Name','Campaign','Client','Tags','Product'],
    ['9/1/2026','ABC','Industrial','John','Smith',' John@ABC.com ','Buyer','','abc.com','Campaign','Client','Tag','Widget'],
    ['9/2/2026','ABC','Industrial','John','','john@abc.com','','123','','Campaign','Client','','Widget']
  ];
  const bytes=new TextEncoder().encode(JSON.stringify({rows}));
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async (url,init={})=>{
    const href=String(url);
    if(href.includes('/files.info?file=FXLSX2')) return Response.json({ok:true,file:{id:'FXLSX2',name:fileRef.name,url_private_download:'https://files.slack.test/historical.xlsx',mimetype:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}});
    if(href==='https://files.slack.test/historical.xlsx') return new Response(bytes,{status:200,headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}});
    if(href.endsWith('/conversations.open')) return Response.json({ok:true,channel:{id:'D-UOWNER'}});
    if(href.endsWith('/chat.postMessage')) return Response.json({ok:true,ts:'9.9',channel:'D-UOWNER'});
    throw new Error(`Unexpected fetch ${href}`);
  };
  const env={COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:queue,SLACK_BOT_TOKEN:'xoxb-test',CLEANER_D1_APPEND_BATCH_SIZE:'1',CLEANER_D1_DEDUPE_BATCH_SIZE:'1'};
  try{
    await mod.handleCleanerDatabaseQueueMessage(prepare,env);
    while(queue.messages.length){
      const next=queue.messages.shift();
      await mod.handleCleanerDatabaseQueueMessage(next,env);
    }
  }finally{globalThis.fetch=previousFetch}
  const contacts=db.__sql.prepare('SELECT * FROM bridge_contacts').all();
  assert.equal(contacts.length,1,'duplicate normalized email must collapse to one survivor');
  assert.equal(String(contacts[0].email_id).trim().toLowerCase(),'john@abc.com');
  assert.match(String(contacts[0].appearances),/Historical_Already_Cleaned\.xlsx/);
  const job=db.__sql.prepare('SELECT * FROM coe_workbooks WHERE workbook_id=?').get(queued.workbookId);
  assert.equal(job.stage,'COMPLETED');
  assert.equal(job.status,'COMPLETED');
  assert.equal(job.processed_rows,2);
});

await test('D1 pipeline recognizes workbook-prepare queue messages', async()=>{
  const mod=await import('../src/features/coe-cleaner/d1Pipeline.js');
  const src=await (await import('node:fs/promises')).readFile(new URL('../src/data/db/cleaner/d1Pipeline.js',import.meta.url),'utf8');
  assert.match(src,/APPEND_PREPARE_WORKBOOK/);
  assert.match(src,/readCleanedCallData/);
  assert.equal(typeof mod.handleCleanerDatabaseQueueMessage,'function');
});

await test('Help documents DB_Upsert and direct Cleaner to D1, not Bridge commit', async()=>{
  const src=await (await import('node:fs/promises')).readFile(new URL('../src/features/help.js',import.meta.url),'utf8');
  assert.match(src,/DB_Upsert/);
  assert.match(src,/COE database|D1/i);
  assert.doesNotMatch(src,/Send notification` commits the approved CALL_DATA to `Bridge\.xlsx/);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.92-ph1 DB-direct rebuild regression: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length)process.exit(1);
