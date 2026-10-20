import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {classifyThread,meetingType,parseParent,redact} from '../src/features/intelligence/circleback.js';
import {saveCirclebackThread,removeCirclebackMeeting,backfillState,checkpointBackfill,pruneOldMeetings,inspectCirclebackStorage} from '../src/features/intelligence/store.js';
import worker from '../src/data-engine-worker.js';

const channelId='C0BMTE5G97D', user='U0B4Q20EP71', workspaceId='T1',rootTs='1792077475.664159';
const parent={user,ts:rootTs,text:'*<https://circleback.ai/meetings/example123|*Bremer <> Fives Group - Introduction*>*'};
const reply={user,ts:'1792077475.790929',text:'*Overview*\n• Fives needs cylindrical grinding (ID/OD) and prefers one supplier that can cast and machine complete\n• Fives rarely buys aluminum castings\n• Send test@example.com the updated supplier presentation'};
const source={workspaceId,channelId,rootTs,messages:[parent,reply]};
const schema=readFileSync(new URL('../migrations/inj-int-001-circleback-intelligence.sql',import.meta.url),'utf8');

function mockD1() {
  const sqlite=new DatabaseSync(':memory:');
  // Simulate Domain Engine's existing shared-DB data. Its real schema is
  // intentionally not imported or modified by this CHUCK fixture.
  sqlite.exec(`CREATE TABLE company_commodity_dictionary (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company TEXT NOT NULL, commodity TEXT NOT NULL
  );
  INSERT INTO company_commodity_dictionary(company,commodity) VALUES ('domain-engine-sentinel','aluminum');`);
  sqlite.exec(schema);
  const db={
    prepare(query){
      return {bind(...params) {
        const bound=[...params];
        return {first:async()=>sqlite.prepare(query).get(...bound),
          all:async()=>({results:sqlite.prepare(query).all(...bound)}),
          run:async()=>sqlite.prepare(query).run(...bound)};
      }};
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {for(const s of statements)await s.run();sqlite.exec('COMMIT');}
      catch(err){sqlite.exec('ROLLBACK');throw err;}
    },
    sql:sqlite
  };
  return {CHUCK_INTEL_DB:db};
}
test('parses literal angle brackets and HTML-encoded meeting titles',()=>{
  assert.equal(parseParent(parent.text)?.title,'Bremer <> Fives Group - Introduction');
  assert.equal(parseParent('<https://circleback.ai/meetings/aBc_2|*Bremer &lt;&gt; Fives - Introduction*>')?.circlebackId,'aBc_2');
  assert.equal(parseParent('bad'),null);
});
test('account review distinct from client prospect and unknown reviewable',()=>{
  assert.equal(meetingType('Bremer - Account review'),'CLIENT_ACCOUNT_REVIEW');
  assert.equal(meetingType('Bremer <> Fives - Introduction'),'PROSPECT_INTRODUCTION');
  assert.equal(meetingType('Bremer + INJ weekly'),'UNCLASSIFIED');
});
test('source allowlist, Bremer-only scope and sender gating',()=>{
  assert.equal(classifyThread(source).eligible,true);
  assert.equal(classifyThread({...source,channelId:'Cbad'}).eligible,false);
  assert.equal(classifyThread({...source,messages:[{...parent,user:'Ufake'},reply]}).eligible,false);
  assert.equal(classifyThread({...source,messages:[{...parent,text:'<https://circleback.ai/meetings/X|*Corey - Account review*>'},reply]}).eligible,false);
});
test('source-linked facts redact contact data and have capped excerpts',()=>{
  const x=classifyThread(source);
  assert.equal(x.facts.length,3);
  assert.equal(x.facts[0].sourceMessageTs,reply.ts);
  assert(x.facts.every(f=>f.certainty==='unverified'&&f.excerpt.length<=320));
  assert.equal(redact('Send test@example.com now'),'Send [EMAIL] now');
});
test('D1 initializes and deduplicates identical source threads',async()=>{
  const env=mockD1();
  const first=await saveCirclebackThread(env,source);
  assert.equal(first.status,'created');
  const second=await saveCirclebackThread(env,source);
  assert.equal(second.status,'unchanged');
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_meetings').get().n,1);
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT source_version FROM intel_meetings').get().source_version,1);
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare("SELECT count(*) AS n FROM intel_facts WHERE state='active'").get().n,3);
});
test('late reply and edits reconcile old facts without duplication',async()=>{
  const env=mockD1();
  await saveCirclebackThread(env,source);
  const changedReply={...reply,text:'*Overview*\n• Fives needs precision machining instead'};
  const updated=await saveCirclebackThread(env,{...source,messages:[parent,changedReply]});
  assert.equal(updated.status,'updated');
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT source_version FROM intel_meetings').get().source_version,2);
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare("SELECT count(*) AS n FROM intel_facts WHERE state='active'").get().n,1);
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare("SELECT count(*) AS n FROM intel_facts WHERE state='superseded'").get().n,3);
  await saveCirclebackThread(env,{...source,messages:[parent,changedReply,{user,ts:'1792077475.820000',text:'*Next Steps*\n• Schedule follow up with supplier'}]});
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare("SELECT count(*) AS n FROM intel_facts WHERE state='active'").get().n,2);
});
test('deleted reply no longer contributes active facts',async()=>{
  const env=mockD1();
  await saveCirclebackThread(env,source);
  await saveCirclebackThread(env,{...source,messages:[parent]});
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare("SELECT count(*) AS n FROM intel_facts WHERE state='active'").get().n,0);
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare("SELECT state FROM intel_source_messages WHERE message_ts=?").get(reply.ts).state,'removed');
});
test('parent deletion removes all stored business content',async()=>{
  const env=mockD1();
  await saveCirclebackThread(env,source);
  const res=await removeCirclebackMeeting(env,{workspaceId,channelId,rootTs});
  assert.equal(res.status,'removed');
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_meetings').get().n,0);
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_facts').get().n,0);
});
test('resumable backfill checkpoint saves cursor and completion',async()=>{
  const env=mockD1(),runId='circleback-bremer-2026-10-20',oldest='1790000000';
  assert.equal((await backfillState(env,{runId})).cursor,'');
  await checkpointBackfill(env,{runId,oldest,cursor:'NEXT'});
  assert.equal((await backfillState(env,{runId})).cursor,'NEXT');
  await checkpointBackfill(env,{runId,oldest,done:true});
  assert.equal((await backfillState(env,{runId})).done,true);
});
test('retention pruning removes old meetings only',async()=>{
  const env=mockD1();
  const oldRoot='1700000000.100000';
  await saveCirclebackThread(env,{...source,rootTs:oldRoot,messages:[{...parent,ts:oldRoot}]});
  await saveCirclebackThread(env,source);
  await pruneOldMeetings(env,{retentionDays:90});
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_meetings').get().n,1);
  await assert.rejects(()=>pruneOldMeetings(env,{retentionDays:0}),/INVALID_RETENTION/);
});

test('shared D1 keeps Domain Engine data and schema intact through all intelligence operations', async()=>{
  const env=mockD1(), db=env.CHUCK_INTEL_DB.sql;
  const existingSchema=db.prepare("SELECT sql FROM sqlite_master WHERE name='company_commodity_dictionary'").get().sql;
  const beforeDomain=db.prepare('SELECT id, company, commodity FROM company_commodity_dictionary').all();
  assert.equal(beforeDomain.length,1);
  await saveCirclebackThread(env,source);
  await saveCirclebackThread(env,{...source,messages:[parent,{...reply,text:'*Overview*\\n• Fives needs precision machining'}]});
  await removeCirclebackMeeting(env,{workspaceId,channelId,rootTs});
  await pruneOldMeetings(env,{retentionDays:90});
  const afterDomain=db.prepare('SELECT id, company, commodity FROM company_commodity_dictionary').all();
  assert.deepEqual(afterDomain,beforeDomain);
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name='company_commodity_dictionary'").get().sql,existingSchema);
  assert.equal(db.prepare("SELECT count(*) AS n FROM intel_meetings").get().n,0);
  // Migration can be reapplied safely; it neither replaces nor empties Domain Engine data.
  db.exec(schema);
  assert.deepEqual(db.prepare('SELECT id, company, commodity FROM company_commodity_dictionary').all(),beforeDomain);
});


test('shared D1 migration is additive and strictly limited to intel_-prefixed objects',()=>{
  const statements=schema.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean);
  assert(statements.length>=5);
  for(const stmt of statements){
    assert.match(stmt,/^CREATE\s+(?:TABLE|INDEX)\s+IF\s+NOT\s+EXISTS\s+(?:intel_[A-Za-z0-9_]+|idx_intel_[A-Za-z0-9_]+)/i);
    assert.doesNotMatch(stmt,/\b(?:DROP|UPDATE|DELETE|ALTER|REPLACE|TRUNCATE)\b/i);
    if(/^CREATE\s+INDEX/i.test(stmt)) assert.match(stmt,/\bON\s+intel_[A-Za-z0-9_]+/i);
  }
});


test('authenticated preflight validates D1 tables while ingestion stays disabled',async()=>{
  const env={...mockD1(),CHUCK_INTEL_ENABLED:'false',
    CHUCK_INTEL_RETENTION_DAYS:'90',CHUCK_INTEL_BRIDGE_TOKEN:'S'.repeat(48)};
  const data=await inspectCirclebackStorage(env);
  assert.equal(data.ok,true);
  assert.equal(data.databaseBound,true);
  assert.equal(data.schemaReady,true);
  assert.equal(data.retentionConfigured,true);
  assert.equal(data.ingestionEnabled,false);
  assert.deepEqual(data.missingTables,[]);
  const endpoint='https://chuck-data-engine/v1/intelligence/circleback/check-storage';
  const unauthorized=await worker.fetch(new Request(endpoint,{method:'POST',body:'{}'}),env);
  assert.equal(unauthorized.status,403);
  const authorized=await worker.fetch(new Request(endpoint,{
    method:'POST',body:'{}',headers:{'x-chuck-intel-secret':'S'.repeat(48)}
  }),env);
  assert.equal(authorized.status,200);
  const result=await authorized.json();
  assert.equal(result.ingestionEnabled,false);
  assert.equal(result.ok,true);
  // Preflight access must never activate mutations on an otherwise disabled worker.
  const write=await worker.fetch(new Request('https://chuck-data-engine/v1/intelligence/circleback/ingest',{
    method:'POST',body:'{}',headers:{'x-chuck-intel-secret':'S'.repeat(48)}
  }),env);
  assert.equal(write.status,503);
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_meetings').get().n,0);
});
test('preflight fails closed if D1 is unbound or retention invalid',async()=>{
  const missing=await inspectCirclebackStorage({CHUCK_INTEL_RETENTION_DAYS:'90'});
  assert.equal(missing.ok,false);
  assert.equal(missing.databaseBound,false);
  const env={...mockD1(),CHUCK_INTEL_RETENTION_DAYS:'0',CHUCK_INTEL_ENABLED:'false'};
  const value=await inspectCirclebackStorage(env);
  assert.equal(value.schemaReady,true);
  assert.equal(value.retentionConfigured,false);
  assert.equal(value.ok,false);
});


test('Circleback account review keeps unbulleted action assignments and details',()=>{
  const reviewRoot='1792400000.100000';
  const parent={ts:reviewRoot,user,text:'<https://circleback.ai/meetings/account001|*Bremer - Account review*>'};
  const notes={ts:'1792400000.200000',user,text:[
    '*Overview*',
    '• The client prefers complex low-volume aluminum casting work',
    '*Action Items*',
    '<@U0B07Q1JREX|Manager>: *Send the updated casting capability presentation*',
    'Confirm lead time and email review@example.com by next Tuesday.',
    '<mailto:other@example.com|other@example.com>: *Schedule the next supplier qualification meeting*',
    'The meeting should cover updated equipment capabilities.',
  ].join('\n')};
  const x=classifyThread({workspaceId,channelId,rootTs:reviewRoot,messages:[parent,notes]});
  assert.equal(x.eligible,true);
  assert.equal(x.meeting.meetingType,'CLIENT_ACCOUNT_REVIEW');
  const tasks=x.facts.filter(y=>y.kind==='action_item');
  assert.equal(tasks.length,2);
  assert(tasks[0].excerpt.includes('Send the updated casting capability presentation'));
  assert(tasks[0].excerpt.includes('Confirm lead time'));
  assert(!tasks[0].excerpt.includes('review@example.com'));
  assert(tasks[0].excerpt.includes('[EMAIL]'));
  assert.equal(tasks[0].sourceMessageTs,notes.ts);
  assert(tasks.every(f=>f.certainty==='unverified'));
});
test('No action item is fabricated from an explicit None',()=>{
  const root='1792400001.000001';
  const x=classifyThread({workspaceId,channelId,rootTs:root,messages:[
    {ts:root,user,text:'<https://circleback.ai/meetings/example|*Bremer <> Buyer - Introduction*>'},
    {ts:'1792400001.000002',user,text:'*Action Items*\nNone'}
  ]});
  assert.equal(x.facts.length,0);
});

test('reclassified parent removes stale Bremer intelligence automatically',async()=>{
  const env=mockD1();
  const first=await saveCirclebackThread(env,source);
  assert.equal(first.status,'created');
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_meetings').get().n,1);
  const changed=await saveCirclebackThread(env,{...source,messages:[
    {...parent,text:'<https://circleback.ai/meetings/example123|*Corey Associates - Account review*>'},
    reply
  ]});
  assert.equal(changed.status,'source-no-longer-eligible');
  assert.equal(changed.reason,'not-approved-client');
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_meetings').get().n,0);
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_facts').get().n,0);
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_source_messages').get().n,0);
});
test('out-of-channel input cannot revoke stored Bremer facts',async()=>{
  const env=mockD1();
  await saveCirclebackThread(env,source);
  const result=await saveCirclebackThread(env,{...source,channelId:'Cwrong',messages:[
    {...parent,text:'<https://circleback.ai/meetings/example123|*Corey - Account review*>'},
    reply
  ]});
  assert.equal(result.status,'skipped');
  assert.equal(env.CHUCK_INTEL_DB.sql.prepare('SELECT count(*) AS n FROM intel_meetings').get().n,1);
});

test('explicit multi-client allowlist recognizes one approved client, not an ambiguous name',()=>{
  const cfg=JSON.stringify({bremer:['Bremer','Brimer'],corey:['Corey Associates']});
  const source2={...source,clientAllowlist:cfg,messages:[
    {...parent,text:'<https://circleback.ai/meetings/example123|*Corey Associates - Account review*>'},reply
  ]};
  const identified=classifyThread(source2);
  assert.equal(identified.eligible,true);
  assert.equal(identified.meeting.clientId,'corey');
  const ambiguous=classifyThread({...source2,messages:[{
    ...source2.messages[0],text:'<https://circleback.ai/meetings/example123|*Corey Associates meets Bremer*>'
  },reply]});
  assert.equal(ambiguous.eligible,false);
});
test('confirmation pointer persists one Slack thread message per meeting',async()=>{
  const {confirmationState,recordConfirmation}=await import('../src/features/intelligence/store.js');
  const env=mockD1();
  const made=await saveCirclebackThread(env,source);
  assert.equal((await confirmationState(env,{meetingId:made.meetingId})).messageTs,'');
  const saved=await recordConfirmation(env,{meetingId:made.meetingId,messageTs:'1792077475.999999'});
  assert.equal(saved.messageTs,'1792077475.999999');
  await recordConfirmation(env,{meetingId:made.meetingId,messageTs:'1792077475.888888'});
  assert.equal((await confirmationState(env,{meetingId:made.meetingId})).messageTs,'1792077475.999999');
});
