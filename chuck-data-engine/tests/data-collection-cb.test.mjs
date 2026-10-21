import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {collectBremerEvidence, previewBremerPilot, diagnoseBremerPilotFingerprint, compareSlackSnapshotFields, canonicalSlackMessageForHash, canonicalSlackThreadForHash, CB_FINGERPRINT_VERSION, eligibilityForBremerPilot, fetchBremerSourceThread, indexMessageLines, inspectBremerArchive, removeBremerArchive} from '../src/features/intelligence/evidenceArchive.js';
import engine from '../src/data-engine-worker.js';

const root='1792077475.664159',channelId='C0BMTE5G97D',workspaceId='T0AGTJJ2562', sender='U0B4Q20EP71';
const parent={ts:root,user:sender,text:'*<https://circleback.ai/meetings/bremer-demo|*Bremer <> Fives - Introduction*>*'};
const text='*Overview*\n• Bremer does NOT provide steel castings\n  - Finish discussed conditionally\n\n*Action Items*\n<@U000000001|Person>: *Send NDA*\nConfirm 500 units/month after quote';
const reply={ts:'1792077475.790929',thread_ts:root,user:sender,bot_id:'B0B5ZPWUCBS',text,blocks:[{type:'rich_text',elements:[]}]};
const source=[parent,reply];
const schema=readFileSync(new URL('../migrations/inj-cb-001-evidence-archive.sql',import.meta.url),'utf8');

function mockEnvironment(messages=source) {
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE company_commodity_dictionary (value TEXT); INSERT INTO company_commodity_dictionary VALUES ('preserve-this');");
  db.exec(schema);
  const objects=new Map();
  const r2={
    async put(key,body){objects.set(key,body);},
    async head(key){return objects.has(key)?{key}:null;},
    async list({prefix,limit=1000}){return {objects:[...objects.keys()].filter(k=>k.startsWith(prefix)).slice(0,limit).map(key=>({key}))};},
    async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])objects.delete(key);}
  };
  const d1={
    prepare(query){return {bind(...a){return {first:async()=>db.prepare(query).get(...a),all:async()=>({results:db.prepare(query).all(...a)}),run:async()=>db.prepare(query).run(...a)};}};},
    async batch(stmts){db.exec('BEGIN');try{for(const s of stmts)await s.run();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}}
  };
  const env={CHUCK_INTEL_DB:d1,CHUCK_CB_ARCHIVE:r2,CHUCK_INTEL_ENABLED:'true',CHUCK_CB_EVIDENCE_ENABLED:'true',CHUCK_INTEL_RETENTION_DAYS:'90',SLACK_BOT_TOKEN:'test-bot'};
  const fetchImpl=async()=>Response.json({ok:true,messages,has_more:false,response_metadata:{next_cursor:''}});
  return {db,objects,env,fetchImpl};
}

test('pilot refuses internal, other-client, and spoofed parents',()=>{
  assert.equal(eligibilityForBremerPilot(parent,root).eligible,true);
  assert.equal(eligibilityForBremerPilot({...parent,text:'<https://circleback.ai/meetings/i|Bremer Internal Leadership Review>'},root).eligible,false);
  assert.equal(eligibilityForBremerPilot({...parent,text:'<https://circleback.ai/meetings/a|Acro <> Specto - Introduction>'},root).eligible,false);
  assert.equal(eligibilityForBremerPilot({...parent,user:'UOTHER'},root).eligible,false);
});

test('line index preserves blank lines, full offsets, negations, and action assignment',()=>{
  const lines=indexMessageLines(text);
  assert.equal(lines.length,text.split('\n').length);
  assert(lines.some(b=>b.kind==='blank'));
  assert(lines.some(b=>b.kind==='assignment'));
  assert(lines.some(b=>b.kind==='heading'));
  assert.equal(text.slice(lines[1].startOffset,lines[1].endOffset),'• Bremer does NOT provide steel castings');
});

test('Slack source retrieval keeps complete original Slack objects and rejects incomplete pages',async()=>{
  const {env,fetchImpl}=mockEnvironment();
  const messages=await fetchBremerSourceThread(env,{workspaceId,channelId,rootTs:root},{fetchImpl});
  assert.deepEqual(messages,source);
  const incomplete=async()=>Response.json({ok:true,messages:[parent],has_more:true});
  await assert.rejects(()=>fetchBremerSourceThread(env,{workspaceId,channelId,rootTs:root},{fetchImpl:incomplete}),/INCOMPLETE/);
});

test('archive writes full evidence, deduplicates retries and preserves earlier message revisions',async()=>{
  const {db,objects,env,fetchImpl}=mockEnvironment();
  const input={workspaceId,channelId,rootTs:root,jobId:'EV-1'};
  const first=await collectBremerEvidence(env,input,{fetchImpl});
  assert.equal(first.status,'created');
  assert.equal(first.sourceMessages,2);
  assert.equal(objects.size,2);
  assert([...objects.values()].some(body=>JSON.parse(body).message.text===text));
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_blocks').get().n,indexMessageLines(parent.text).length+indexMessageLines(text).length);
  const repeated=await collectBremerEvidence(env,input,{fetchImpl});
  assert.equal(repeated.status,'unchanged');
  assert.equal(objects.size,2);
  const edited={...reply,text:reply.text+'\n• Buyer needs 5-6 weeks of lead time'};
  const changed=await collectBremerEvidence(env,{...input,jobId:'EV-2'},{
    fetchImpl:async()=>Response.json({ok:true,messages:[parent,edited],has_more:false,response_metadata:{next_cursor:''}})
  });
  assert.equal(changed.status,'updated');
  assert.equal(objects.size,3);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_message_versions WHERE message_ts=?').get(reply.ts).n,2);
  assert.equal(db.prepare('SELECT source_version FROM intel_cb_meetings').get().source_version,2);
  assert.equal(db.prepare('SELECT value FROM company_commodity_dictionary').get().value,'preserve-this');
});

test('archive is inaccessible when disabled, and health probe remains safe',async()=>{
  const {db,env}=mockEnvironment();
  env.CHUCK_CB_EVIDENCE_ENABLED='false';
  const report=await inspectBremerArchive(env);
  assert.equal(report.ok,true);
  assert.equal(report.ingestionEnabled,false);
  assert.equal(report.archiveRetentionPolicy,'manual-no-expiry');
  await assert.rejects(()=>collectBremerEvidence(env,{workspaceId,channelId,rootTs:root}),/DISABLED/);
  const url='https://chuck-data-engine/v1/intelligence/circleback/evidence-collect';
  const result=await engine.fetch(new Request(url,{method:'POST',headers:{'x-chuck-intel-secret':'a'.repeat(36)},body:'{}'}),{
    ...env,CHUCK_INTEL_BRIDGE_TOKEN:'a'.repeat(36)
  });
  assert.equal(result.status,503);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
});

test('explicit source removal deletes R2 objects, indexes and leaves Domain Engine untouched',async()=>{
  const {env,db,objects,fetchImpl}=mockEnvironment();
  await collectBremerEvidence(env,{workspaceId,channelId,rootTs:root},{fetchImpl});
  assert.equal((await removeBremerArchive(env,{workspaceId,channelId,rootTs:root})).status,'removed');
  assert.equal(objects.size,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
  assert.equal(db.prepare('SELECT value FROM company_commodity_dictionary').get().value,'preserve-this');
});


test('historical Bremer threads remain eligible regardless of age',async()=>{
  const historicalRoot='1700000000.000001';
  const oldParent={...parent,ts:historicalRoot};
  const oldReply={...reply,ts:'1700000000.000002',thread_ts:historicalRoot};
  const {env,db,objects}=mockEnvironment();
  const result=await collectBremerEvidence(env,{
    workspaceId,channelId,rootTs:historicalRoot,jobId:'historical-pilot'
  },{fetchImpl:async()=>Response.json({
    ok:true,messages:[oldParent,oldReply],has_more:false,response_metadata:{next_cursor:''}
  })});
  assert.equal(result.status,'created');
  assert.equal(result.sourceMessages,2);
  assert.equal(db.prepare('SELECT expires_at FROM intel_cb_meetings').get().expires_at,0);
  assert.equal(objects.size,2);
});

test('scheduled cleanup is disabled by default even when collection flags are enabled',async()=>{
  const {env,db,objects,fetchImpl}=mockEnvironment();
  const input={workspaceId,channelId,rootTs:root,jobId:'no-auto-delete'};
  await collectBremerEvidence(env,input,{fetchImpl});
  await engine.scheduled({},env);
  assert.equal(objects.size,2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,1);
});


test('manual single-thread preview is read-only with global collection disabled',async()=>{
  const {env,db,objects,fetchImpl}=mockEnvironment();
  env.CHUCK_INTEL_ENABLED='false';
  env.CHUCK_CB_EVIDENCE_ENABLED='false';
  const preview=await previewBremerPilot(env,{workspaceId,channelId,rootTs:root},{fetchImpl});
  assert.equal(preview.status,'eligible');
  assert.equal(preview.clientId,'bremer');
  assert.equal(preview.sourceMessages,2);
  assert.match(preview.sourceHash,/^[a-f0-9]{64}$/);
  assert(preview.sourceBytes>text.length);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
  assert.equal(objects.size,0);
});

test('manual pilot writes only a snapshot approved by preview, with global ingestion OFF',async()=>{
  const {env,db,objects,fetchImpl}=mockEnvironment();
  env.CHUCK_INTEL_ENABLED='false';
  env.CHUCK_CB_EVIDENCE_ENABLED='false';
  const identity={workspaceId,channelId,rootTs:root};
  const preview=await previewBremerPilot(env,identity,{fetchImpl});
  await assert.rejects(
    ()=>collectBremerEvidence(env,{...identity,expectedHash:'f'.repeat(64)},{fetchImpl,manualPilot:true}),
    /CIRCLEBACK_PILOT_SOURCE_CHANGED_OR_NOT_PREVIEWED/
  );
  assert.equal(objects.size,0);
  const saved=await collectBremerEvidence(env,{...identity,expectedHash:preview.sourceHash,jobId:'pilot-test'},
    {fetchImpl,manualPilot:true});
  assert.equal(saved.status,'created');
  assert.equal(objects.size,2);
  assert.equal(db.prepare('SELECT run_type FROM intel_cb_runs').get().run_type,'pilot');
  assert.equal(db.prepare('SELECT expires_at FROM intel_cb_meetings').get().expires_at,0);
  const repeat=await collectBremerEvidence(env,{...identity,expectedHash:preview.sourceHash,jobId:'pilot-test'},
    {fetchImpl,manualPilot:true});
  assert.equal(repeat.status,'unchanged');
  assert.equal(objects.size,2);
});

test('manual pilot refuses collection when either global ingestion flag is on',async()=>{
  const {env,db,objects,fetchImpl}=mockEnvironment();
  const identity={workspaceId,channelId,rootTs:root};
  for (const flag of ['CHUCK_INTEL_ENABLED','CHUCK_CB_EVIDENCE_ENABLED']) {
    const pilotEnv={...env,CHUCK_INTEL_ENABLED:'false',CHUCK_CB_EVIDENCE_ENABLED:'false',[flag]:'true'};
    await assert.rejects(()=>previewBremerPilot(pilotEnv,identity,{fetchImpl}),
      /CIRCLEBACK_PILOT_REQUIRES_GLOBAL_INGESTION_OFF/);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
  assert.equal(objects.size,0);
});

test('manual pilot skips unrelated and internal meeting titles without writing or deleting',async()=>{
  const {env,db,objects}=mockEnvironment();
  env.CHUCK_INTEL_ENABLED='false';
  env.CHUCK_CB_EVIDENCE_ENABLED='false';
  for (const title of ['Corey - Account Review','Bremer Internal Leadership Review']) {
    const payload=[{...parent,text:'<https://circleback.ai/meetings/test|*'+title+'*>'},reply];
    const fetchImpl=async()=>Response.json({ok:true,messages:payload,has_more:false,response_metadata:{next_cursor:''}});
    const preview=await previewBremerPilot(env,{workspaceId,channelId,rootTs:root},{fetchImpl});
    assert.equal(preview.status,'skipped');
    assert.equal(objects.size,0);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
});

test('private manual pilot routes reject wrong bridge credentials and active flags',async()=>{
  const {env,db}=mockEnvironment();
  env.CHUCK_INTEL_ENABLED='false';
  env.CHUCK_CB_EVIDENCE_ENABLED='false';
  env.CHUCK_INTEL_BRIDGE_TOKEN='x'.repeat(40);
  const url='https://chuck-data-engine/v1/intelligence/circleback/pilot-preview';
  const wrong=await engine.fetch(new Request(url,{method:'POST',body:'{}'}),env);
  assert.equal(wrong.status,403);
  const active=await engine.fetch(new Request(url,{method:'POST',headers:{'x-chuck-intel-secret':'x'.repeat(40)},body:'{}'}),{
    ...env,CHUCK_INTEL_ENABLED:'true'
  });
  assert.equal(active.status,409);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
});


test('diagnostic identifies changing Slack metadata without returning source values or writing storage',async()=>{
  const {env,db,objects}=mockEnvironment();
  env.CHUCK_INTEL_ENABLED='false';
  env.CHUCK_CB_EVIDENCE_ENABLED='false';
  const privateValue='never-return-this-source-value';
  const before=[parent,{...reply,bot_profile:{updated:101,display_name:privateValue}}];
  const after=[parent,{...reply,bot_profile:{updated:102,display_name:privateValue}}];
  let calls=0;
  const fetchImpl=async()=>Response.json({
    ok:true,messages:calls++===0?before:after,
    has_more:false,response_metadata:{next_cursor:''}
  });
  const result=await diagnoseBremerPilotFingerprint(env,{workspaceId,channelId,rootTs:root},{fetchImpl});
  assert.equal(calls,2);
  assert.equal(result.ok,true);
  assert.equal(result.status,'diagnostic');
  assert.equal(result.sourceMessages,2);
  assert.equal(result.rawHashesMatch,false);
  assert.equal(result.contentHashesMatch,false);
  assert.equal(result.bodyTextMatches,true);
  assert.deepEqual(result.changedFieldPaths,['messages[1].bot_profile.updated']);
  assert.equal(result.changedFieldCount,1);
  assert(!JSON.stringify(result).includes(privateValue));
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
  assert.equal(objects.size,0);
});

test('diagnostic detects actual source-body changes and does not write',async()=>{
  const {env,db,objects}=mockEnvironment();
  env.CHUCK_INTEL_ENABLED='false';
  env.CHUCK_CB_EVIDENCE_ENABLED='false';
  let calls=0;
  const fetchImpl=async()=>Response.json({
    ok:true,messages:calls++===0?source:[parent,{...reply,text:text+' real meeting edit'}],
    has_more:false,response_metadata:{next_cursor:''}
  });
  const result=await diagnoseBremerPilotFingerprint(env,{workspaceId,channelId,rootTs:root},{fetchImpl});
  assert.equal(result.bodyTextMatches,false);
  assert.deepEqual(result.changedFieldPaths,['messages[1].text']);
  assert.equal(objects.size,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
});

test('diagnostic recognizes JSON object-key order differences without reporting field edits',async()=>{
  const a=[{ts:root,user:sender,text:'same source'}];
  const b=[{text:'same source',user:sender,ts:root}];
  assert.notEqual(JSON.stringify(a),JSON.stringify(b));
  assert.deepEqual(compareSlackSnapshotFields(a,b).changedFieldPaths,[]);
});

test('diagnostic rejects use while global ingestion is enabled',async()=>{
  const {env,objects,db,fetchImpl}=mockEnvironment();
  await assert.rejects(
    ()=>diagnoseBremerPilotFingerprint(env,{workspaceId,channelId,rootTs:root},{fetchImpl}),
    /CIRCLEBACK_PILOT_REQUIRES_GLOBAL_INGESTION_OFF/
  );
  assert.equal(objects.size,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
});


test('canonical fingerprint omits ONLY direct Slack blocks[].block_id; never mutates raw source',()=>{
  const msg={...reply,blocks:[
    {type:'rich_text',block_id:'volatile-original',
      elements:[{type:'rich_text_section',elements:[{type:'text',text:'Bremer manufacturing details'}]}]}
  ],attachments:[{fallback:'original NDA mentioned',id:'attachment-1'}]};
  const original=JSON.stringify(msg);
  const variant={
    attachments:[{id:'attachment-1',fallback:'original NDA mentioned'}],
    blocks:[{elements:[{elements:[{text:'Bremer manufacturing details',type:'text'}],
      type:'rich_text_section'}],block_id:'volatile-new',type:'rich_text'}],
    text:msg.text,bot_id:msg.bot_id,user:msg.user,thread_ts:msg.thread_ts,ts:msg.ts
  };
  const canonical=canonicalSlackMessageForHash(msg);
  assert.equal(canonical.blocks[0].block_id,undefined);
  assert.equal(canonicalSlackThreadForHash([msg]),canonicalSlackThreadForHash([variant]));
  assert.notEqual(JSON.stringify(msg),JSON.stringify(variant));
  assert.equal(JSON.stringify(msg),original);
  assert.equal(msg.blocks[0].block_id,'volatile-original');
  assert.match(CB_FINGERPRINT_VERSION,/v2/);
  const editNestedBlock={...msg,blocks:[{
    ...msg.blocks[0],block_id:'volatile-new',
    elements:[{type:'rich_text_section',elements:[{type:'text',text:'EDITED substantive block'}]}]
  }]};
  assert.notEqual(canonicalSlackThreadForHash([msg]),canonicalSlackThreadForHash([editNestedBlock]));
  const editAttachment={...msg,attachments:[{id:'attachment-1',fallback:'changed NDA'}]};
  assert.notEqual(canonicalSlackThreadForHash([msg]),canonicalSlackThreadForHash([editAttachment]));
  const editMessage={...msg,text:msg.text+' changed'};
  assert.notEqual(canonicalSlackThreadForHash([msg]),canonicalSlackThreadForHash([editMessage]));
  const editOtherMetadata={...msg,bot_profile:{updated:101}};
  assert.notEqual(canonicalSlackThreadForHash([msg]),canonicalSlackThreadForHash([editOtherMetadata]));
  const editNestedIdentifier={...msg,blocks:[{
    ...msg.blocks[0],elements:[{...msg.blocks[0].elements[0],block_id:'substantive-nested-ID'}]
  }]};
  assert.notEqual(canonicalSlackThreadForHash([msg]),canonicalSlackThreadForHash([editNestedIdentifier]));
});

test('preview-to-collect accepts rotated block_ids and R2 keeps complete original Slack JSON',async()=>{
  const [p,r]=source;
  const content=[{type:'rich_text_section',elements:[{type:'text',text:'full actionable meeting content'}]}];
  const withBlockIds=id=>[
    {...p,blocks:[{type:'rich_text',block_id:'parent-'+id,elements:content}]},
    {...r,blocks:[{type:'rich_text',block_id:'reply-'+id,elements:content}]}
  ];
  const {env,db,objects}=mockEnvironment();
  env.CHUCK_INTEL_ENABLED='false';
  env.CHUCK_CB_EVIDENCE_ENABLED='false';
  let reads=0;
  const fetchImpl=async()=>Response.json({
    ok:true,messages:withBlockIds(++reads===2?'different':'first'),
    has_more:false,response_metadata:{next_cursor:''}
  });
  const identity={workspaceId,channelId,rootTs:root};
  const preview=await previewBremerPilot(env,identity,{fetchImpl});
  assert.equal(preview.status,'eligible');
  assert.equal(objects.size,0);
  const collected=await collectBremerEvidence(env,{
    ...identity,jobId:'pilot-rotating-block',expectedHash:preview.sourceHash
  },{fetchImpl,manualPilot:true});
  assert.equal(reads,2);
  assert.equal(collected.status,'created');
  assert.equal(objects.size,2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_message_versions').get().n,2);
  const persisted=[...objects.values()].map(x=>JSON.parse(x));
  assert.equal(persisted.length,2);
  assert(persisted.some(obj=>obj.message.ts===p.ts && obj.message.blocks[0].block_id==='parent-different'));
  assert(persisted.some(obj=>obj.message.ts===r.ts && obj.message.blocks[0].block_id==='reply-different'));
  assert(persisted.some(obj=>obj.message.ts===r.ts && obj.message.text===text));
  const repeated=await collectBremerEvidence(env,{
    ...identity,jobId:'pilot-rotating-block',expectedHash:preview.sourceHash
  },{fetchImpl,manualPilot:true});
  assert.equal(repeated.status,'unchanged');
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_message_versions').get().n,2);
  assert.equal(db.prepare('SELECT source_version FROM intel_cb_meetings').get().source_version,1);
  assert.equal(objects.size,2);
});

test('preview-to-collect rejects substantive block or metadata changes despite block_id rotation',async()=>{
  const rich={type:'rich_text',block_id:'first',
    elements:[{type:'rich_text_section',elements:[{type:'text',text:'Meeting terms original'}]}]};
  const baseline=[parent,{...reply,blocks:[rich],attachments:[{fallback:'file A'}]}];
  const edits=[
    {...baseline[1],blocks:[{...rich,block_id:'second',elements:[{type:'rich_text_section',elements:[{type:'text',text:'Meeting terms changed'}]}]}]},
    {...baseline[1],blocks:[{...rich,block_id:'second'}],attachments:[{fallback:'file B'}]},
    {...baseline[1],blocks:[{...rich,block_id:'second'}],text:'Genuine source text changed'},
    {...baseline[1],blocks:[{...rich,block_id:'second'}],bot_profile:{updated:200}}
  ];
  for(const edited of edits){
    const {env,db,objects}=mockEnvironment();
    env.CHUCK_INTEL_ENABLED='false';
    env.CHUCK_CB_EVIDENCE_ENABLED='false';
    let call=0;
    const fetchImpl=async()=>Response.json({
      ok:true,messages:++call===1?baseline:[parent,edited],
      has_more:false,response_metadata:{next_cursor:''}
    });
    const identity={workspaceId,channelId,rootTs:root};
    const preview=await previewBremerPilot(env,identity,{fetchImpl});
    await assert.rejects(()=>collectBremerEvidence(env,{
      ...identity,jobId:'pilot-substantive-change',expectedHash:preview.sourceHash
    },{fetchImpl,manualPilot:true}),/CIRCLEBACK_PILOT_SOURCE_CHANGED_OR_NOT_PREVIEWED/);
    assert.equal(objects.size,0);
    assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
  }
});

test('fingerprint diagnostic distinguishes volatile block identifiers from source content',async()=>{
  const originals=[{...parent,blocks:[{type:'rich_text',block_id:'a',elements:[]}]},
    {...reply,blocks:[{type:'rich_text',block_id:'b',elements:[]}]}];
  const rotated=[{...originals[0],blocks:[{type:'rich_text',block_id:'a-rotated',elements:[]}]},
    {...originals[1],blocks:[{type:'rich_text',block_id:'b-rotated',elements:[]}]}];
  const {env,db,objects}=mockEnvironment();
  env.CHUCK_INTEL_ENABLED='false';
  env.CHUCK_CB_EVIDENCE_ENABLED='false';
  let call=0;
  const fetchImpl=async()=>Response.json({
    ok:true,messages:++call===1?originals:rotated,
    has_more:false,response_metadata:{next_cursor:''}
  });
  const r=await diagnoseBremerPilotFingerprint(env,{workspaceId,channelId,rootTs:root},{fetchImpl});
  assert.equal(r.rawHashesMatch,false);
  assert.equal(r.contentHashesMatch,true);
  assert.equal(r.firstContentHash,r.secondContentHash);
  assert.equal(r.bodyTextMatches,true);
  assert.equal(r.fingerprintVersion,CB_FINGERPRINT_VERSION);
  assert.deepEqual(r.changedFieldPaths,['messages[0].blocks[0].block_id','messages[1].blocks[0].block_id']);
  assert.equal(r.changedFieldCount,2);
  assert.equal(objects.size,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intel_cb_meetings').get().n,0);
});

test('migration only creates additive intelligence-prefixed objects',()=>{
  const statements=schema.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean);
  for (const sql of statements){
    assert.match(sql,/^CREATE (?:TABLE|INDEX) IF NOT EXISTS (?:intel_cb_|idx_intel_cb_)/);
    assert.doesNotMatch(sql,/\b(?:DROP|ALTER|DELETE|UPDATE|TRUNCATE)\b/i);
  }
});
