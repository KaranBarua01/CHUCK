import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

await test('3.9.98 identifies itself as the Phase-1 freeze candidate',async()=>{
  const {CHUCK_VERSION,PHASE_1_STATUS,PHASE_1_BASELINE_VERSION,CHUCK_PHASE}=await import('../src/config.js');
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
  assert.equal(CHUCK_VERSION,'3.9.98');
  assert.equal(PHASE_1_STATUS,'FREEZE_CANDIDATE');
  assert.equal(PHASE_1_BASELINE_VERSION,'3.9.98');
  assert.equal(CHUCK_PHASE.number,1);
  assert.match(CHUCK_PHASE.status,/Final Freeze Candidate/i);
  assert.match(CHUCK_PHASE.acceptance,/No Phase-2/i);
  assert.equal(pkg.version,'3.9.98');
  assert.equal(lock.version,'3.9.98');
  assert.equal(lock.packages[''].version,'3.9.98');
  assert.equal(pkg.scripts.test,'npm run test:3.9.98');
  assert.equal(pkg.scripts.check,'npm run check:3.9.98');
});

await test('normal analytical source authority is D1 and not mislabeled as direct QFR Truth',async()=>{
  const {sourceAuthorityForIntent}=await import('../src/core/contracts.js');
  for(const intent of ['qbo_summary','qbo_compare','meeting_search','rating_insight','universal_analysis','account_insight','sdr_insight','period_brief','call_insight']){
    assert.match(sourceAuthorityForIntent(intent),/D1/i,intent);
    assert.doesNotMatch(sourceAuthorityForIntent(intent),/^QFR Truth Layer$/i,intent);
  }
  assert.match(sourceAuthorityForIntent('slot_search'),/D1/i);
  assert.match(sourceAuthorityForIntent('organization_lookup'),/D1/i);
});

await test('human analytical renderers no longer claim every answer directly read the live QFR workbook',async()=>{
  for(const file of ['src/ai/composer.js','src/memory/answerEnvelope.js','src/intelligence/response.js']){
    const text=await readFile(new URL(`../${file}`,import.meta.url),'utf8');
    assert.doesNotMatch(text,/live QBO Form Results workbook/,file);
  }
});

await test('QFR-to-D1 sync remains UPSERT-only, Response-ID keyed and historical-safe',async()=>{
  const sync=await readFile(new URL('../src/features/qfr-record/d1Sync.js',import.meta.url),'utf8');
  assert.match(sync,/ON CONFLICT\(id\) DO UPDATE SET/);
  assert.match(sync,/missing Response ID/);
  assert.match(sync,/never[\s\S]{0,40}deletes/i);
  assert.doesNotMatch(sync,/DELETE\s+FROM\s+qbo_records/i);
});

await test('normal analytics remain fail-closed without CHUCK_DATA_DB',async()=>{
  const {loadD1AnalysisSnapshot}=await import('../src/features/qbo-d1/operationalReader.js');
  await assert.rejects(()=>loadD1AnalysisSnapshot({}, {period:{kind:'all-history'}}),/CHUCK_DATA_DB/i);
});

await test('Cloudflare bindings preserve separate Cleaner DB, Chuck data DB and staged request queue',async()=>{
  const wrangler=await readFile(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.match(wrangler,/"binding"\s*:\s*"COE_CLEANER_DB"/);
  assert.match(wrangler,/"database_name"\s*:\s*"coecleanerdb"/);
  assert.match(wrangler,/"binding"\s*:\s*"CHUCK_DATA_DB"/);
  assert.match(wrangler,/"database_name"\s*:\s*"injcoedb"/);
  assert.match(wrangler,/"binding"\s*:\s*"CHUCK_REQUEST_PIPELINE"/);
  assert.match(wrangler,/"queue"\s*:\s*"chuck-request-pipeline"/);
});

await test('freeze manifest protects the critical Phase-1 surface',async()=>{
  const manifest=JSON.parse(await readFile(new URL('../PHASE1-FREEZE-MANIFEST-3.9.98.json',import.meta.url),'utf8'));
  assert.equal(manifest.version,'3.9.98');
  assert.ok(manifest.files.length>=50);
  const paths=new Set(manifest.files.map(x=>x.path));
  for(const required of [
    'src/brains/truth/status.js','src/brains/truth/canonicalRecord.js','src/brains/analysis/qbo.js',
    'src/core/contracts.js','src/conversation/engine.js','src/memory/answerEnvelope.js',
    'src/features/qbo-d1/operationalReader.js','src/features/qfr-record/d1Sync.js',
    'src/infrastructure/requestPipeline.js','src/integrations/slack/router.js','src/features/coe-cleaner/engine.js'
  ]) assert.ok(paths.has(required),required);
});

await test('Phase-1 deployment document forbids known-bug deferral into Phase 2',async()=>{
  const deploy=await readFile(new URL('../DEPLOY-3.9.98.md',import.meta.url),'utf8');
  assert.match(deploy,/Known Phase-1 bugs.*must be fixed before freeze/is);
  assert.match(deploy,/3\.9\.98\.x/);
  assert.match(deploy,/forward-merged into Phase 2/i);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.98 Phase-1 freeze focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
