// Acceptance drill: production readers/engines over independent fictional stores.
// R2Mock models storage here; native R2 semantics are covered by mi10-r2-runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readyWorkspace} from './support/workspace-fixture.mjs';
import {R2Mock} from './support/workspace-r2.mjs';
import {setup,actor as sourceActor,company,privateScope,submission,review} from './support/external-fixture.mjs';
import {sha256} from '../src/features/intelligence/workspaceJobManifest.js';
import {submitExternalEvidence,reviewExternalEvidence,readExternalEvidence,resolveExternalDependency} from '../src/features/intelligence/externalEvidence.js';
import {createWorkspaceCaseService} from '../src/features/intelligence/workspaceCases.js';
import {requireGrant} from '../src/features/intelligence/workspaceSourceRights.js';
import {loadAuthorizedConnectedGraph} from '../src/features/intelligence/connectedIntelligence.js';
import {createWorkspaceOverviewService} from '../src/features/intelligence/workspaceOverview.js';

const quote=name=>'"'+name.replaceAll('"','""')+'"';
function databaseBinding(db){return {prepare(sql){return {bind(...values){return {
 first:async()=>db.prepare(sql).get(...values),all:async()=>({results:db.prepare(sql).all(...values)}),
 run:async()=>db.prepare(sql).run(...values)
}}}}};}

test('MI10 integrated restore preserves archived sources, graph, signed rights, assessment, cases and exact event identities',async()=>{
 const fixture=await readyWorkspace();let restoredDb;
 try{
  const rights=setup(),env={...fixture.env,...rights,CHUCK_CB_ARCHIVE:fixture.env.CHUCK_CB_ARCHIVE};
  const analyst={...sourceActor(),roles:['reader','writer'],grants:[...sourceActor().grants,
   {scopeKey:'client_private:bremer',permissions:['read','case.write']}]};
  const reviewer=sourceActor('b'),saved=await submitExternalEvidence(env,analyst,submission('restore-source-submit'));
  const approved=await reviewExternalEvidence(env,reviewer,review(saved,'approved','restore-source-approve'));
  const source=await readExternalEvidence(env,analyst,{scope:company,sourceId:approved.sourceId});
  const cases=createWorkspaceCaseService({scope:privateScope,authorize:(actor,permission)=>requireGrant(actor,privateScope,permission),resolveSource:resolveExternalDependency});
  const created=await cases.createCase(env,analyst,{question:'Fictional source and graph restore?',hypothesis:'Independent verification absent',
   market:'Fictional market',application:'Fictional component',idempotencyKey:'restore-integrated-case',
   assessmentId:fixture.assessmentId,expectedReportHash:fixture.report.reportHash,
   sourceRefs:[{scope:company,sourceId:approved.sourceId,revision:approved.revision,contentHash:source.source.sourceHash}]});
  const event={caseId:created.caseId,expectedRevision:1,category:'outcome',code:'order_placed',
   reason:'Fictional reported outcome only',occurredAt:'2020-01-01T00:00:00Z',idempotencyKey:'restore-unverified-outcome'};
  const receipt=await cases.appendCaseEvent(env,analyst,event),before=await cases.readCase(env,analyst,{caseId:created.caseId});
  const schema=fixture.db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END,name").all();
  const tables=schema.filter(item=>item.type==='table').map(item=>({name:item.name,rows:fixture.db.prepare('SELECT * FROM '+quote(item.name)).all()}));
  const objects=await Promise.all([...env.CHUCK_CB_ARCHIVE.objects.entries()].map(async([key,value])=>({key,body:value.body,hash:await sha256(value.body)})));
  const snapshot={schema,tables,objects},expectedHash=await sha256(snapshot);
  assert.equal(JSON.stringify(snapshot).includes(env.CHUCK_LYNX_WRITE_TOKEN),false,'key material is supplied separately, never in the backup');
  const corrupt=structuredClone(snapshot);corrupt.objects[0].body='{}';
  assert.notEqual(await sha256(corrupt),expectedHash,'out-of-band inventory hash detects a changed export');
  assert.equal(await sha256(snapshot),expectedHash);
  const restoredBucket=new R2Mock();
  for(const entry of snapshot.objects){assert.equal(await sha256(entry.body),entry.hash);await restoredBucket.put(entry.key,entry.body,{onlyIf:{etagDoesNotMatch:'*'}});}
  restoredDb=new DatabaseSync(':memory:');
  for(const entry of snapshot.schema)if(entry.type==='table')restoredDb.exec(entry.sql);
  for(const table of snapshot.tables)for(const row of table.rows){
   const names=Object.keys(row),sql='INSERT INTO '+quote(table.name)+' ('+names.map(quote).join(',')+') VALUES ('+names.map(()=>'?').join(',')+')';
   restoredDb.prepare(sql).run(...names.map(name=>row[name]));
  }
  for(const entry of snapshot.schema)if(entry.type!=='table')restoredDb.exec(entry.sql);
  const restored={...env,CHUCK_CB_ARCHIVE:restoredBucket,CHUCK_INTEL_DB:databaseBinding(restoredDb)};
  await assert.rejects(readExternalEvidence({...restored,CHUCK_LYNX_WRITE_TOKEN:'fictional-wrong-restoration-key-'.repeat(3)},analyst,
   {scope:company,sourceId:approved.sourceId}),/SIGN|INTEGRITY/);
  assert.equal((await loadAuthorizedConnectedGraph(restored)).pointer.graphHash,fixture.graph.graphHash);
  assert.deepEqual(await cases.readCase(restored,analyst,{caseId:created.caseId}),before);
  assert.deepEqual(await cases.appendCaseEvent(restored,analyst,event),receipt);
  const overview=createWorkspaceOverviewService({listCasesImpl:cases.listCases,listCaseEventsImpl:cases.listCaseEvents});
  const summary=await overview(restored,analyst,{});
  assert.equal(summary.metrics.find(metric=>metric.id==='reported_outcomes_unverified').value,1);
  assert.equal(summary.metrics.find(metric=>metric.id==='verified_outcomes').value,null);
  restoredDb.prepare('UPDATE intel_cb_meetings SET source_version=source_version+1').run();
  assert.equal((await cases.readCase(restored,analyst,{caseId:created.caseId})).status,'stale');
  restoredDb.prepare('UPDATE intel_cb_meetings SET source_version=source_version-1').run();
  assert.equal((await cases.readCase(restored,analyst,{caseId:created.caseId})).status,'current');
  await reviewExternalEvidence(restored,reviewer,review(approved,'rights_revoked','restore-rights-revoke'));
  assert.equal((await cases.readCase(restored,analyst,{caseId:created.caseId})).status,'stale');
  assert.equal((await overview(restored,analyst,{})).metrics.find(metric=>metric.id==='visible_cases').value,0);
  assert.equal((await cases.readCase(env,analyst,{caseId:created.caseId})).status,'current','original source namespace is unchanged');
 }finally{restoredDb?.close();fixture.db.close();}
});
