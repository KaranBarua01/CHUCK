import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

await test('3.9.98.5 identifies itself as the final Phase-1 repair freeze candidate',async()=>{
  const {CHUCK_VERSION,PHASE_1_STATUS,PHASE_1_BASELINE_VERSION,CHUCK_PHASE}=await import('../src/config.js');
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
  assert.equal(CHUCK_VERSION,'3.9.98.5');
  assert.equal(PHASE_1_STATUS,'FREEZE_CANDIDATE');
  assert.equal(PHASE_1_BASELINE_VERSION,'3.9.98.5');
  assert.equal(CHUCK_PHASE.number,1);
  assert.match(CHUCK_PHASE.status,/3\.9\.98\.5/);
  assert.match(CHUCK_PHASE.acceptance,/No Phase-2/i);
  assert.equal(pkg.version,'3.9.98.5');
  assert.equal(lock.version,'3.9.98.5');
  assert.equal(lock.packages[''].version,'3.9.98.5');
  assert.equal(pkg.scripts.test,'npm run test:3.9.98.5');
  assert.equal(pkg.scripts.check,'npm run check:3.9.98.5');
});

await test('3.9.98.5 keeps the Phase-1 D1/QFR authority split',async()=>{
  const {sourceAuthorityForIntent}=await import('../src/core/contracts.js');
  for(const intent of ['qbo_summary','qbo_compare','meeting_search','rating_insight','universal_analysis','account_insight','sdr_insight','period_brief','call_insight']){
    assert.match(sourceAuthorityForIntent(intent),/D1/i,intent);
    assert.doesNotMatch(sourceAuthorityForIntent(intent),/^QFR Truth Layer$/i,intent);
  }
});

await test('3.9.98.5 keeps QFR-to-D1 sync UPSERT-only and Response-ID keyed',async()=>{
  const sync=await readFile(new URL('../src/features/qfr-record/d1Sync.js',import.meta.url),'utf8');
  assert.match(sync,/ON CONFLICT\(id\) DO UPDATE SET/);
  assert.match(sync,/missing Response ID/);
  assert.doesNotMatch(sync,/DELETE\s+FROM\s+qbo_records/i);
});

await test('3.9.98.5 freeze manifest protects the repaired Phase-1 surface',async()=>{
  const manifest=JSON.parse(await readFile(new URL('../PHASE1-FREEZE-MANIFEST-3.9.98.5.json',import.meta.url),'utf8'));
  assert.equal(manifest.version,'3.9.98.5');
  assert.ok(manifest.files.length>=50);
  const paths=new Set(manifest.files.map(x=>x.path));
  for(const required of [
    'src/ai/planner.js','src/conversation/understanding.js','src/conversation/responseIntelligence.js',
    'src/features/mappingAdmin.js','src/features/mapping-admin/state.js','src/features/diagnostics.js','src/core/context.js','src/features/help.js','src/diagnostics/engine.js',
    'src/identity/ownership.js','src/features/qbo-d1/operationalReader.js',
    'src/infrastructure/requestPipeline.js','src/integrations/slack/router.js'
  ]) assert.ok(paths.has(required),required);
});

await test('3.9.98.5 deployment contract includes the live failures fixed in this build',async()=>{
  const deploy=await readFile(new URL('../DEPLOY-3.9.98.5.md',import.meta.url),'utf8');
  for(const phrase of ['who is that COE','add SDR @member','ATL','TL','conversation-scoped','Chuck detailed test','COMPLETE','best-effort']) assert.match(deploy,new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'),phrase);
  assert.match(deploy,/button/i);
  assert.match(deploy,/out of scope/i);
});


await test('3.9.98.5 keeps organization admin in the same version',async()=>{
  const {CHUCK_VERSION}=await import('../src/config.js');
  assert.equal(CHUCK_VERSION,'3.9.98.5');
  const org=await readFile(new URL('../src/features/mapping-admin/organization.js',import.meta.url),'utf8');
  for(const role of ['SDR','ATL','TL','COE','COE_ATL','COE_TL','APM','PM']) assert.match(org,new RegExp(role));
});

await test('clean release packager excludes accumulated historical release paperwork',async()=>{
  const pack=await readFile(new URL('../scripts/build-clean-3.9.98.5-release.mjs',import.meta.url),'utf8');
  assert.match(pack,/BASE-VERSION\.txt/);
  assert.doesNotMatch(pack,/CHANGED-FILES-3\.9\.97/);
  assert.doesNotMatch(pack,/DEPLOY-3\.9\.97/);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.98.5 freeze focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
