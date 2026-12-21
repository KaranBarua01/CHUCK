import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {SAGI_SCHEMA_STATEMENTS,SAGI_EXPECTED_TABLE_COLUMNS,SAGI_CALL_PROVIDER_FIELD_NAMES,SAGI_CALL_PROVIDER_FIELD_MIGRATION} from '../src/features/sagi/storage/schema.js';
import {SAGI_BACKFILL_STATE_SCHEMA} from '../src/features/sagi/backfill.js';
import {upsertSagiBackfillPage,syncSagiWorkspace} from '../src/features/sagi/ingest.js';
import {fieldBackfillOneWorkspace,runSagiFieldsBackfill,fieldsStateKey,maxPagesFor,fieldsBackfillTuning,probeSagiPageLimits,fieldsPassDone} from '../src/features/sagi/fieldBackfill.js';
import {syncAllSagiWorkspaces,runScheduledSagi,SAGI_LATE_CRON,SAGI_HOURLY_CRON} from '../src/features/sagi/hourlySync.js';
import {SAGI_WORKSPACES,workspaceSecretName,loadAvailableSagiWorkspaceKeys} from '../src/features/sagi/workspaceConfig.js';
import {readSagiAggregates} from '../src/features/sagi/gateway.js';

const MIGRATION=new URL('../migrations/sagi-003-call-provider-fields.sql',import.meta.url);
const migrationStatements=()=>readFileSync(MIGRATION,'utf8').split('\n')
 .filter(l=>l.trim()&&!l.trim().startsWith('--')).join('\n').split(';').map(s=>s.trim()).filter(Boolean);

/** Minimal D1-compatible adapter over node:sqlite. */
function d1(raw){
 const make=(sql,values=[])=>({
  bind:(...v)=>make(sql,v),
  first:async()=>raw.prepare(sql).get(...values)??null,
  all:async()=>({results:raw.prepare(sql).all(...values)}),
  run:async()=>{const r=raw.prepare(sql).run(...values);return {success:true,meta:{changes:Number(r.changes)}};}
 });
 let queue=Promise.resolve();
 return {
  prepare:sql=>make(sql),
  // D1 batches are atomic; serialize them so concurrent workspaces never nest transactions here.
  batch(list){
   const run=async()=>{
    raw.exec('BEGIN');
    try{const out=[];for(const s of list)out.push(await s.run());raw.exec('COMMIT');return out;}
    catch(e){raw.exec('ROLLBACK');throw e;}
   };
   const result=queue.then(run,run);
   queue=result.catch(()=>{});
   return result;
  }
 };
}
function database({migrated=true}={}){
 const raw=new DatabaseSync(':memory:');
 for(const ddl of SAGI_SCHEMA_STATEMENTS)raw.exec(ddl);
 raw.exec(SAGI_BACKFILL_STATE_SCHEMA);
 if(migrated)for(const sql of migrationStatements())raw.exec(sql);
 return {raw,db:d1(raw)};
}
const pad=n=>String(n).padStart(2,'0');
/** Provider-shaped call, as returned by callsClient (camelCase, already cleaned). */
const call=(id,{minute=0,workspaceId='42203',userId='59477',number='+1 555 0100',notes='note '+id}={})=>({
 callId:String(id),workspaceId,userId,sdrName:'Agent A',callDate:'2026-12-10',
 callTime:'15:'+pad(Math.floor(minute/60)%60)+':'+pad(minute%60),direction:'outbound',disposition:'No Answer',
 status:'completed',durationSeconds:30,superagiNumber:number,superagiNumberName:'Line A',costIncurred:0.02,
 contactNumber:'+1 555 2000',contactEmail:'prospect@example.test',contactName:'Prospect P',
 callNotes:notes,callRecordingUrl:'https://rec.example.test/'+id+'.mp3'
});
/** Newest-first provider over a fixed list (ids descending means newest first). */
function provider(calls,{calls:log=[]}={}){
 return async({page,pageSize,sortOrder})=>{
  log.push({page,pageSize,sortOrder});
  const ordered=sortOrder==='asc'?[...calls].reverse():calls;
  return {page,perPage:pageSize,total:ordered.length,calls:ordered.slice((page-1)*pageSize,page*pageSize),invalidRecords:0};
 };
}
const keyEnv=(labels=SAGI_WORKSPACES.map(w=>w.label))=>Object.fromEntries(labels.map((l,i)=>[workspaceSecretName(l),'test-key-'+String(i).padStart(4,'0')+'-xxxxxxxx']));

test('SAGI-003 migration adds exactly ten nullable columns and leaves keys and existing columns unchanged',()=>{
 const {raw}=database();
 const cols=raw.prepare("SELECT name,\"notnull\" nn,pk FROM pragma_table_info('sagi_call_logs')").all();
 assert.deepEqual(cols.map(c=>c.name),[...SAGI_EXPECTED_TABLE_COLUMNS.sagi_call_logs,...SAGI_CALL_PROVIDER_FIELD_NAMES]);
 assert.deepEqual(cols.filter(c=>c.pk).map(c=>c.name),['workspace_label','sagi_call_id']);
 for(const c of cols.slice(-10))assert.equal(c.nn,0,c.name+' must be nullable');
 assert.equal(SAGI_CALL_PROVIDER_FIELD_NAMES.length,10);
 assert.deepEqual(migrationStatements(),[...SAGI_CALL_PROVIDER_FIELD_MIGRATION]);
 assert.equal(raw.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'").get().n,4,'no new tables or views');
 assert.throws(()=>raw.exec(migrationStatements()[0]),/duplicate column/i);
 assert(!SAGI_CALL_PROVIDER_FIELD_NAMES.includes('user_email'));
});

test('flag off: ingest keeps the legacy write and works on an unmigrated table',async()=>{
 const {raw,db}=database({migrated:false});
 await upsertSagiBackfillPage(db,{workspace:'SAGI_Bremer',client:'Bremer',calls:[call(1)]});
 assert.equal(raw.prepare('SELECT COUNT(*) n FROM sagi_call_logs').get().n,1);
});

test('flag on: provider fields are stored; agent 0 becomes NULL; label is the configured one',async()=>{
 const {raw,db}=database();
 await upsertSagiBackfillPage(db,{workspace:'SAGI_Bremer',client:'Bremer',withFields:true,
  calls:[call(1,{workspaceId:'99999'}),call(2,{userId:'0'})]});
 const row=raw.prepare("SELECT * FROM sagi_call_logs WHERE sagi_call_id='1'").get();
 assert.equal(row.workspace_label,'SAGI_Bremer');
 assert.equal(row.provider_workspace_id,'99999');
 assert.equal(row.provider_user_id,'59477');
 assert.equal(row.superagi_number,'+1 555 0100');
 assert.equal(row.cost_incurred,0.02);
 assert.equal(row.contact_email,'prospect@example.test');
 assert.equal(row.call_recording_url,'https://rec.example.test/1.mp3');
 assert.equal(raw.prepare("SELECT provider_user_id FROM sagi_call_logs WHERE sagi_call_id='2'").get().provider_user_id,null);
});

test('hourly upsert refreshes provider values but never erases them with an absent value',async()=>{
 const {raw,db}=database();
 await upsertSagiBackfillPage(db,{workspace:'SAGI_Bremer',withFields:true,calls:[call(1,{notes:'first'})]});
 await upsertSagiBackfillPage(db,{workspace:'SAGI_Bremer',withFields:true,calls:[{...call(1),callNotes:null,superagiNumber:null}]});
 let row=raw.prepare("SELECT call_notes,superagi_number FROM sagi_call_logs").get();
 assert.equal(row.call_notes,'first');assert.equal(row.superagi_number,'+1 555 0100');
 await upsertSagiBackfillPage(db,{workspace:'SAGI_Bremer',withFields:true,calls:[call(1,{notes:'edited'})]});
 assert.equal(raw.prepare("SELECT call_notes FROM sagi_call_logs").get().call_notes,'edited');
});

test('field backfill: fills only NULL provider fields, inserts missing calls, never changes keys or stored values',async()=>{
 const {raw,db}=database();
 // An existing legacy row (no provider fields) with its own stored values, plus one with a stored number.
 raw.prepare("INSERT INTO sagi_call_logs (workspace_label,sagi_call_id,client_account,sdr_name,started_at_utc,call_date_local,call_hour_local,call_timezone,direction,disposition,call_status,duration_seconds) VALUES ('SAGI_Bremer','3','Bremer','Stored Name','2026-12-10T15:00:03.000Z','2026-12-10',15,'UTC','outbound','Meeting','completed',600)").run();
 raw.prepare("INSERT INTO sagi_call_logs (workspace_label,sagi_call_id,started_at_utc,call_date_local,call_hour_local,call_timezone,direction,superagi_number) VALUES ('SAGI_Bremer','2','2026-12-10T15:00:02.000Z','2026-12-10',15,'UTC','outbound','KEEP-ME')").run();
 const calls=[call(3,{minute:3}),call(2,{minute:2}),call(1,{minute:1})];
 const env={CHUCK_DATA_DB:db};
 const r=await fieldBackfillOneWorkspace(env,{workspace:'SAGI_Bremer',apiKey:'test-key-0000-xxxxxxxx',dryRun:false,
  columnsPresent:true,fetchPage:provider(calls),sleep:async()=>{}});
 assert.equal(r.status,'complete');assert.equal(r.inserts,1);assert.equal(r.fills,2);
 const three=raw.prepare("SELECT * FROM sagi_call_logs WHERE sagi_call_id='3'").get();
 assert.equal(three.sdr_name,'Stored Name');assert.equal(three.disposition,'Meeting');
 assert.equal(three.duration_seconds,600);assert.equal(three.workspace_label,'SAGI_Bremer');
 assert.equal(three.call_notes,'note 3');assert.equal(three.provider_user_id,'59477');
 assert.equal(raw.prepare("SELECT superagi_number FROM sagi_call_logs WHERE sagi_call_id='2'").get().superagi_number,'KEEP-ME');
 assert.equal(raw.prepare('SELECT COUNT(*) n FROM sagi_call_logs').get().n,3);
 const state=raw.prepare('SELECT phase,next_page,rows_fetched,provider_workspace_id FROM sagi_backfill_state WHERE workspace_label=?').get(fieldsStateKey('desc','SAGI_Bremer'));
 assert.equal(state.phase,'complete');assert.equal(state.rows_fetched,3);assert.equal(state.provider_workspace_id,'42203');
 // Re-running is a no-op: the workspace is complete.
 const again=await fieldBackfillOneWorkspace(env,{workspace:'SAGI_Bremer',apiKey:'test-key-0000-xxxxxxxx',dryRun:false,
  columnsPresent:true,fetchPage:async()=>{throw Error('must not fetch')},sleep:async()=>{}});
 assert.equal(again.status,'complete');
});

test('field backfill dry run writes nothing and reports counts; resumable pages; capped before the provider offset limit',async()=>{
 const {raw,db}=database();
 const calls=Array.from({length:5},(_,i)=>call(5-i,{minute:5-i}));
 const env={CHUCK_DATA_DB:db};
 const dry=await fieldBackfillOneWorkspace(env,{workspace:'SAGI_Bremer',apiKey:'test-key-0000-xxxxxxxx',dryRun:true,
  columnsPresent:true,fetchPage:provider(calls),sleep:async()=>{}});
 assert.equal(dry.inserts,5);
 assert.equal(raw.prepare('SELECT COUNT(*) n FROM sagi_call_logs').get().n,0);
 assert.equal(raw.prepare('SELECT COUNT(*) n FROM sagi_backfill_state').get().n,0);
 assert.equal(maxPagesFor(500),20);assert.equal(maxPagesFor(50),200);
 // Resume: a stored checkpoint past the limit is capped without any request.
 raw.prepare("INSERT INTO sagi_backfill_state (workspace_label,phase,page_size,next_page) VALUES (?,'pending',500,21)").run(fieldsStateKey('desc','Sagi_Acro'));
 const capped=await fieldBackfillOneWorkspace(env,{workspace:'Sagi_Acro',apiKey:'test-key-0000-xxxxxxxx',dryRun:false,
  columnsPresent:true,fetchPage:async()=>{throw Error('must not fetch')},sleep:async()=>{}});
 assert.equal(capped.status,'capped');
});

test('field backfill stops if a key returns a different provider workspace (label is never re-pointed)',async()=>{
 const {raw,db}=database();
 raw.prepare("INSERT INTO sagi_backfill_state (workspace_label,phase,page_size,next_page,provider_workspace_id) VALUES (?,'pending',500,1,'11111')").run(fieldsStateKey('desc','SAGI_Bremer'));
 const r=await fieldBackfillOneWorkspace({CHUCK_DATA_DB:db},{workspace:'SAGI_Bremer',apiKey:'test-key-0000-xxxxxxxx',dryRun:false,
  columnsPresent:true,fetchPage:provider([call(1)]),sleep:async()=>{}});
 assert.equal(r.status,'error');assert.equal(r.code,'SAGI_FIELDS_WORKSPACE_MISMATCH');
 assert.equal(raw.prepare('SELECT COUNT(*) n FROM sagi_call_logs').get().n,0);
});

test('runner: off by default, write mode blocked without migration or flag, missing keys skipped, report has no values',async()=>{
 const unmigrated=database({migrated:false});
 assert.equal((await runSagiFieldsBackfill({CHUCK_DATA_DB:unmigrated.db})).status,'disabled');
 const blocked=await runSagiFieldsBackfill({CHUCK_DATA_DB:unmigrated.db,SAGI_FIELDS_BACKFILL_ENABLED:'true',SAGI_FIELDS_BACKFILL_MODE:'write',SAGI_CALL_FIELDS_ENABLED:'true',...keyEnv()});
 assert.deepEqual([blocked.status,blocked.reason],['blocked','SAGI_FIELDS_COLUMNS_MISSING']);
 const {db}=database();
 const off=await runSagiFieldsBackfill({CHUCK_DATA_DB:db,SAGI_FIELDS_BACKFILL_ENABLED:'true',SAGI_FIELDS_BACKFILL_MODE:'write',...keyEnv()});
 assert.deepEqual([off.status,off.reason],['blocked','SAGI_CALL_FIELDS_DISABLED']);
 const labels=SAGI_WORKSPACES.map(w=>w.label);
 const report=await runSagiFieldsBackfill({CHUCK_DATA_DB:db,SAGI_FIELDS_BACKFILL_ENABLED:'true',...keyEnv(labels.slice(1))},
  {fetchPage:provider([call(2,{minute:2}),call(1,{minute:1})]),sleep:async()=>{},maxWorkspaces:2});
 assert.equal(report.mode,'dry-run');
 assert.deepEqual(report.skippedMissingKey,[labels[0]]);
 assert(report.results.every(r=>r.workspace!==labels[0]));
 const text=JSON.stringify(report);
 for(const value of ['prospect@example.test','+1 555','note 1','rec.example.test','Prospect P','test-key-'])assert(!text.includes(value),value);
});

test('hourly sync pages back until it reaches stored calls, and never requests offsets past the provider limit',async()=>{
 const {raw,db}=database();
 // 100 calls already stored; 230 newer calls arrived since the last run.
 const all=Array.from({length:330},(_,i)=>call(330-i,{minute:330-i}));
 for(const c of all.slice(230))await upsertSagiBackfillPage(db,{workspace:'SAGI_Bremer',calls:[c]});
 raw.prepare("INSERT INTO sagi_sync_state (workspace_label,cursor,status,calls_synced_total) VALUES ('SAGI_Bremer','201','error',10000)").run();
 const log=[];
 const r=await syncSagiWorkspace({CHUCK_DATA_DB:db},{workspace:'SAGI_Bremer',apiKey:'test-key-0000-xxxxxxxx',
  fetchPage:provider(all,{calls:log}),pageSize:50,maxPages:3,recentPages:2});
 assert.equal(r.status,'success');assert.equal(r.historyCapped,true);assert.equal(r.refreshGap,false);
 assert.deepEqual(log.map(x=>x.page),[1,2,3,4,5]);
 assert(log.every(x=>(x.page-1)*50<10000));
 assert.equal(raw.prepare('SELECT COUNT(*) n FROM sagi_call_logs').get().n,330);
 assert.equal(raw.prepare("SELECT status FROM sagi_sync_state").get().status,'success');
});

test('a configured workspace without its secret is skipped alone; the late cron is accepted',async()=>{
 const labels=SAGI_WORKSPACES.map(w=>w.label);
 const env=keyEnv(labels.slice(1));
 const loaded=loadAvailableSagiWorkspaceKeys(env);
 assert.deepEqual(loaded.missing,[labels[0]]);assert.equal(loaded.keys.size,labels.length-1);
 assert(!JSON.stringify(loaded.missing).includes('test-key-'));
 const {db}=database();
 const report=await syncAllSagiWorkspaces({...env,CHUCK_DATA_DB:db,SAGI_SYNC_ENABLED:'true'},
  {fetchPage:provider([call(1)]),workspaces:SAGI_WORKSPACES.slice(0,3)});
 assert.equal(report.skipped,1,JSON.stringify(report.results));assert.equal(report.attempted,2);assert.equal(report.failed,0,JSON.stringify(report.results));assert.equal(report.status,'completed_with_skips');
 assert.equal((await runScheduledSagi({cron:'5 5 * * *'},{})).status,'ignored');
 for(const cron of [SAGI_HOURLY_CRON,SAGI_LATE_CRON])
  assert.equal((await runScheduledSagi({cron},{SAGI_SYNC_ENABLED:'false'})).status,'disabled');
});

test('no query returns call rows: no SELECT * on sagi_call_logs, aggregates never read the new columns',async()=>{
 const root=new URL('../src/',import.meta.url).pathname;
 const files=[];
 const walk=dir=>{for(const name of readdirSync(dir)){const p=join(dir,name);statSync(p).isDirectory()?walk(p):p.endsWith('.js')&&files.push(p);}};
 walk(root);
 for(const file of files){
  const text=readFileSync(file,'utf8');
  assert(!/SELECT\s+\*\s+FROM\s+sagi_call_logs/i.test(text),file);
 }
 let seenSql='';
 const fake={CHUCK_DATA_DB:{prepare:sql=>{seenSql=sql;return {bind:()=>({all:async()=>({results:[]})})};}}};
 await readSagiAggregates(fake,{from:'2026-12-01',to:'2026-12-02'});
 for(const column of SAGI_CALL_PROVIDER_FIELD_NAMES)assert(!seenSql.includes(column),column);
});

test('tuning vars: defaults stay conservative, valid values apply, invalid values are ignored',()=>{
 assert.deepEqual(fieldsBackfillTuning({}),{maxWorkspaces:2,pagesPerWorkspace:1,minDelayMs:1500,maxOffset:10000,budgetMs:90000,since:null});
 assert.deepEqual(fieldsBackfillTuning({SAGI_FIELDS_BACKFILL_WORKSPACES_PER_TICK:'4',SAGI_FIELDS_BACKFILL_PAGES_PER_WORKSPACE:'3',
  SAGI_FIELDS_BACKFILL_DELAY_MS:'800',SAGI_FIELDS_BACKFILL_MAX_OFFSET:'100000',SAGI_FIELDS_BACKFILL_TICK_BUDGET_MS:'60000'}),
  {maxWorkspaces:4,pagesPerWorkspace:3,minDelayMs:800,maxOffset:100000,budgetMs:60000,since:null});
 assert.deepEqual(fieldsBackfillTuning({SAGI_FIELDS_BACKFILL_WORKSPACES_PER_TICK:'50',SAGI_FIELDS_BACKFILL_PAGES_PER_WORKSPACE:'x',
  SAGI_FIELDS_BACKFILL_MAX_OFFSET:'1'}).maxWorkspaces,2);
 assert.equal(maxPagesFor(500,100000),200);
});

test('runner honours pages-per-workspace and a raised offset cap, and stops at the tick budget',async()=>{
 const {raw,db}=database();
 const calls=Array.from({length:12},(_,i)=>call(12-i,{minute:12-i}));
 const pageCalls=[];
 const fetchPage=async({page,pageSize,sortOrder})=>{pageCalls.push(page);
  return {page,perPage:pageSize,total:calls.length,calls:calls.slice((page-1)*pageSize,page*pageSize),invalidRecords:0};};
 const env={CHUCK_DATA_DB:db,SAGI_FIELDS_BACKFILL_ENABLED:'true',SAGI_FIELDS_BACKFILL_MODE:'write',SAGI_CALL_FIELDS_ENABLED:'true',
  SAGI_FIELDS_BACKFILL_PAGES_PER_WORKSPACE:'3',...keyEnv(['SAGI_Bremer'])};
 // Small pages via a state row: page_size 50 is an allowed value; 12 calls -> one page completes.
 const r=await runSagiFieldsBackfill(env,{fetchPage,sleep:async()=>{},maxWorkspaces:1});
 assert.equal(r.status,'progress');assert.equal(r.inserts,12);
 assert.equal(raw.prepare('SELECT phase FROM sagi_backfill_state WHERE workspace_label=?').get(fieldsStateKey('desc','SAGI_Bremer')).phase,'complete');
 // Deadline: with a clock already past the budget after the first page, only one page is fetched.
 const {raw:raw2,db:db2}=database();
 raw2.prepare("INSERT INTO sagi_backfill_state (workspace_label,phase,page_size,next_page) VALUES (?,'pending',50,1)").run(fieldsStateKey('desc','SAGI_Bremer'));
 const many=Array.from({length:150},(_,i)=>call(150-i,{minute:(150-i)%3600}));
 let t=0;const clock=()=>t;
 const fetch2=async({page,pageSize})=>{t+=60000;return {page,perPage:pageSize,total:many.length,calls:many.slice((page-1)*pageSize,page*pageSize),invalidRecords:0};};
 const r2=await fieldBackfillOneWorkspace({CHUCK_DATA_DB:db2},{workspace:'SAGI_Bremer',apiKey:'test-key-0000-xxxxxxxx',dryRun:false,
  columnsPresent:true,pages:3,fetchPage:fetch2,sleep:async()=>{},clock,deadlineMs:90000});
 assert.equal(r2.pages,2);
 const st=raw2.prepare('SELECT phase,next_page FROM sagi_backfill_state WHERE workspace_label=?').get(fieldsStateKey('desc','SAGI_Bremer'));
 assert.deepEqual([st.phase,st.next_page],['pending',3]);
 // Raised cap lets a 50-row page walk past the 10,000 default.
 raw2.prepare("UPDATE sagi_backfill_state SET next_page=201,phase='pending' WHERE workspace_label=?").run(fieldsStateKey('desc','SAGI_Bremer'));
 const capped=await fieldBackfillOneWorkspace({CHUCK_DATA_DB:db2},{workspace:'SAGI_Bremer',apiKey:'test-key-0000-xxxxxxxx',dryRun:false,
  columnsPresent:true,fetchPage:async()=>{throw Error('must not fetch')},sleep:async()=>{}});
 assert.equal(capped.status,'capped');
});

test('page probe reports counts, timings and codes only, and stops on 429',async()=>{
 let n=0;
 const fetchPage=async({page,pageSize})=>{n++;if(n===3)throw Error('SAGI_HTTP_500');if(n===4)throw Error('SAGI_HTTP_429');
  return {page,perPage:pageSize,total:20000,calls:Array.from({length:Math.min(pageSize,5)},(_,i)=>call(i+1)),invalidRecords:0};};
 const r=await probeSagiPageLimits({},{workspace:'SAGI_Bremer',apiKey:'test-key-0000-xxxxxxxx',fetchPage,sleep:async()=>{}});
 assert.equal(r.results.length,4);assert.equal(r.rateLimited,true);
 assert.equal(r.results[2].code,'SAGI_HTTP_500');
 const text=JSON.stringify(r);
 for(const value of ['prospect@example.test','+1 555','rec.example.test','note '])assert(!text.includes(value),value);
});

test('cutoff: a pass stops once a page is older than SAGI_FIELDS_BACKFILL_SINCE and resumes from its page when the cutoff is lowered',async()=>{
 assert.equal(fieldsBackfillTuning({SAGI_FIELDS_BACKFILL_SINCE:'2026-10-18'}).since,'2026-10-18');
 for(const bad of ['2026-13-01','18-10-2026','2026-02-30',''])assert.equal(fieldsBackfillTuning({SAGI_FIELDS_BACKFILL_SINCE:bad}).since,null);
 const {raw,db}=database();
 const key=fieldsStateKey('desc','SAGI_Bremer');
 raw.prepare("INSERT INTO sagi_backfill_state (workspace_label,phase,page_size,next_page) VALUES (?,'pending',50,1)").run(key);
 // 200 calls, newest first: page 1 in December, page 2 crosses into September, pages 3-4 older.
 const dates=i=>i<50?'2026-12-10':i<75?'2026-10-20':i<100?'2026-09-30':'2026-08-01';
 const all=Array.from({length:200},(_,i)=>({...call(1000-i,{minute:(1000-i)%3600}),callDate:dates(i)}));
 const fetched=[];
 const fetchPage=async({page,pageSize})=>{fetched.push(page);return {page,perPage:pageSize,total:all.length,calls:all.slice((page-1)*pageSize,page*pageSize),invalidRecords:0};};
 const opts={workspace:'SAGI_Bremer',apiKey:'test-key-0000-xxxxxxxx',dryRun:false,columnsPresent:true,pages:5,fetchPage,sleep:async()=>{}};
 const r=await fieldBackfillOneWorkspace({CHUCK_DATA_DB:db},{...opts,since:'2026-10-18'});
 assert.equal(r.status,'since_reached');assert.deepEqual(fetched,[1,2]);
 let st=raw.prepare('SELECT * FROM sagi_backfill_state WHERE workspace_label=?').get(key);
 assert.deepEqual([st.phase,st.next_page,st.last_error_code,st.oldest_call_date],['complete',2,'SAGI_FIELDS_SINCE_REACHED','2026-09-30']);
 // Only calls on or after the cutoff were written from the crossing page.
 assert.equal(raw.prepare('SELECT COUNT(*) n FROM sagi_call_logs').get().n,75);
 assert.equal(raw.prepare("SELECT COUNT(*) n FROM sagi_call_logs WHERE call_date_local<'2026-10-18'").get().n,0);
 assert.equal(fieldsPassDone(st,'2026-10-18'),true);
 // Same cutoff: nothing fetched.
 assert.equal((await fieldBackfillOneWorkspace({CHUCK_DATA_DB:db},{...opts,since:'2026-10-18'})).status,'since_reached');
 assert.deepEqual(fetched,[1,2]);
 // Runner skips it too.
 const env={CHUCK_DATA_DB:db,SAGI_FIELDS_BACKFILL_ENABLED:'true',SAGI_FIELDS_BACKFILL_MODE:'write',SAGI_CALL_FIELDS_ENABLED:'true',
  SAGI_FIELDS_BACKFILL_SINCE:'2026-10-18',...keyEnv(['SAGI_Bremer'])};
 const skip=await runSagiFieldsBackfill(env,{fetchPage,sleep:async()=>{}});
 assert.equal(skip.status,'complete');assert.equal(skip.since,'2026-10-18');assert.deepEqual(fetched,[1,2]);
 // Removing the cutoff re-reads only the crossing page 2, then completes.
 assert.equal(fieldsPassDone(st,null),false);
 const rest=await fieldBackfillOneWorkspace({CHUCK_DATA_DB:db},{...opts,since:null});
 assert.equal(rest.status,'complete');assert.deepEqual(fetched,[1,2,2,3,4]);
 st=raw.prepare('SELECT phase,last_error_code FROM sagi_backfill_state WHERE workspace_label=?').get(key);
 assert.deepEqual([st.phase,st.last_error_code],['complete',null]);
 assert.equal(raw.prepare('SELECT COUNT(*) n FROM sagi_call_logs').get().n,200);
 // A genuinely complete pass stays done whatever the cutoff.
 assert.equal(fieldsPassDone(st,'2026-10-18'),true);
});
