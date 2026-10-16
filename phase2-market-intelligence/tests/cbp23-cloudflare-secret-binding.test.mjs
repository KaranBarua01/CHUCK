import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {
 CBP23_CF_BINDING_MODE,CBP23_CF_BINDING_SECRET,
 CBP23_CF_BINDING_TARGET_WORKER,
 previewCbp23CloudflareSecretBinding,
 renderCbp23SecretBindingInstructions,
} from '../shared/cbp23CloudflareSecretBinding.js';

const id='a1b2c3d4e5f60718293a4b5c6d7e8f90';
test('12A: fixed Secrets Store binding contract does not grant access or publisher permission',()=>{
 const p=previewCbp23CloudflareSecretBinding({storeId:id});
 assert.equal(p.mode,CBP23_CF_BINDING_MODE);
 assert.equal(p.status,'NONEXECUTING_PROPOSAL_NOT_BOUND_OR_VERIFIED');
 assert.equal(p.worker,'chph2-mi-collector');
 assert.equal(p.accountSecretScopeRequired,'workers');
 assert.equal(p.wranglerProposedEntry.binding,'CENSUS_CBP_API_KEY');
 assert.equal(p.wranglerProposedEntry.secret_name,'CENSUS_CBP_API_KEY');
 assert.equal(p.wranglerProposedEntry.store_id,id);
 assert.equal(p.storeIdIsNotAnApiKey,true);
 for(const k of [
  'actualSecretValueRead','secretExistsInCloudflareIndependentlyVerified',
  'bindingCreated','workerConfigModified','workerVersionSaved',
  'workerDeployed','livePublisherRequestAuthorized',
  'originalCensusResponseCaptured'
 ])assert.equal(p[k],false,k);
 for(const k of ['actualPublisherRequests','productionD1Writes','newPaidResources'])
  assert.equal(p[k],0,k);
 assert.ok(Object.isFrozen(p));
 assert.ok(Object.isFrozen(p.wranglerProposedEntry));
 assert.equal(CBP23_CF_BINDING_TARGET_WORKER,'chph2-mi-collector');
 assert.equal(CBP23_CF_BINDING_SECRET,'CENSUS_CBP_API_KEY');
});
test('12A: reject malicious values, unexpected approvals, fake URLs, secret contents or unknown fields',()=>{
 const bad=[
  null,{},[],{storeId:0},{storeId:''},
  {storeId:'0'.repeat(31)},{storeId:'0'.repeat(33)},
  {storeId:'z'.repeat(32)},{storeId:'0'.repeat(32)+'\n'},
  {storeId:'<COPY_STORE_ID>'},
  {storeId:id,secretValue:'TOP_SECRET_DO_NOT_STORE'},
  {storeId:id,apiKey:'TOP_SECRET_DO_NOT_STORE'},
  {storeId:id,approved:true},
  {storeId:id,liveGetNow:true},
  {storeId:id,worker:'chuck-data-engine'},
  {storeId:id,secret_name:'ANOTHER_SECRET'},
  {storeId:id,storeUrl:'https://cloudflare.com/?key=TOP_SECRET_DO_NOT_STORE'},
 ];
 for(const v of bad){
  assert.throws(()=>previewCbp23CloudflareSecretBinding(v),{
   name:'TypeError'
  });
  try{previewCbp23CloudflareSecretBinding(v);}
  catch(error){assert.equal(String(error).includes('TOP_SECRET_DO_NOT_STORE'),false);}
 }
});
test('12A: disabled collector and frozen production wrangler config remain untouched',()=>{
 const root=new URL('../chph2-mi-collector/',import.meta.url);
 const wrangler=JSON.parse(readFileSync(new URL('wrangler.jsonc',root),'utf8'));
 const handler=readFileSync(new URL('src/index.js',root),'utf8');
 assert.equal(wrangler.name,CBP23_CF_BINDING_TARGET_WORKER);
 assert.equal(wrangler.vars.PHASE2_CRAWLER_ENABLED,'false');
 assert.equal(wrangler.workers_dev,false);
 assert.equal(wrangler.preview_urls,false);
 assert.equal(wrangler.keep_vars,true);
 assert.equal(wrangler.d1_databases[0].database_name,'chph2-mi-db');
 assert.equal(wrangler.d1_databases[0].database_id,'0dd4c6e7-98e7-4427-96b4-6e50ccc66618');
 assert.equal(Object.hasOwn(wrangler,'secrets_store_secrets'),false);
 assert.match(handler,/return new Response\('Not Found', \{status: 404\}\)/);
 assert.doesNotMatch(handler,/await\s+env\.\w+\.get\(|\bfetch\s*\(\s*['\"`]|https\.request\s*\(/);
});
test('12A: print-only documentation contains no API key or live binder',()=>{
 const out=renderCbp23SecretBindingInstructions();
 assert.match(out,/review only/);
 assert.match(out,/CENSUS_CBP_API_KEY/);
 assert.match(out,/DO NOT bind the secret/);
 assert.match(out,/COPY_32_HEX_STORE_ID/);
 assert.doesNotMatch(out,/https:\/\/api\.census\.gov\/data\/2023\/cbp\?key=/);
 assert.doesNotMatch(out,/TOP_SECRET_DO_NOT_STORE/);
 assert.doesNotMatch(out,/^\s*\"store_id\": \"a1b2c3/m);
});
test('12A: CLI accepts zero args and reports no deployment',()=>{
 const cli=new URL('../scripts/preview-cbp23-cloudflare-binding.mjs',import.meta.url);
 const good=spawnSync(process.execPath,[cli.pathname],{encoding:'utf8'});
 assert.equal(good.status,0,good.stderr);
 assert.match(good.stdout,/review only/);
 assert.match(good.stdout,/DO NOT paste a Census key/);
 assert.match(good.stdout,/chph2-mi-collector/);
 for(const flags of [
  ['--live'],['--deploy'],['--key','TOP_SECRET_DO_NOT_STORE'],
  ['--store-id',id],['--write-config'],
 ]){
  const bad=spawnSync(process.execPath,[cli.pathname,...flags],{encoding:'utf8'});
  assert.notEqual(bad.status,0);
  assert.doesNotMatch(bad.stdout+bad.stderr,/TOP_SECRET_DO_NOT_STORE/);
 }
});
test('12A: no transport, Cloudflare mutation, secret retrieval, environment read or Worker code path',()=>{
 const module=readFileSync(new URL('../shared/cbp23CloudflareSecretBinding.js',import.meta.url),'utf8');
 const cli=readFileSync(new URL('../scripts/preview-cbp23-cloudflare-binding.mjs',import.meta.url),'utf8');
 for(const txt of [module,cli]){
  assert.doesNotMatch(txt,/\bfetch\s*\(|https\.request\s*\(|http\.request\s*\(/);
  assert.doesNotMatch(txt,/process\.env|wrangler\s+deploy|\bsecret\s+put\b/);
  assert.doesNotMatch(txt,/\.get\s*\(\s*\)|\bMI_DB\b|cloudflare:workers/);
 }
});
