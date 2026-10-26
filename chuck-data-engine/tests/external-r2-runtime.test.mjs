import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {submitExternalEvidence,reviewExternalEvidence,readExternalEvidence,externalEvidenceHistory} from '../src/features/intelligence/externalEvidence.js';
import {setup,actor,company,submission,review} from './support/external-fixture.mjs';
test('MI07 actual local workerd R2 conditional creates, competing reviews and receipt recovery preserve one commit',async()=>{
 const options=convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('fictional local evidence fixture')}}",compatibilityDate:'2026-08-17',r2Buckets:['CHUCK_CB_ARCHIVE']});options.telemetry={enabled:false};
 const mf=new Miniflare(options);
 try{
  const env={...setup(),CHUCK_CB_ARCHIVE:await mf.getR2Bucket('CHUCK_CB_ARCHIVE')},a=actor(),input=submission(),created=await Promise.all([submitExternalEvidence(env,a,input),submitExternalEvidence(env,a,input)]);assert.deepEqual(created[0],created[1]);
  const inputs=[review(created[0]),review(created[0],'rejected','runtime-race')],reviewer=actor('b');
  const results=await Promise.allSettled(inputs.map(x=>reviewExternalEvidence(env,reviewer,x)));assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const winner=results.findIndex(x=>x.status==='fulfilled');assert.deepEqual(await reviewExternalEvidence(env,reviewer,inputs[winner]),results[winner].value);
  const q={scope:company,sourceId:created[0].sourceId};assert.equal((await readExternalEvidence(env,a,q)).revision,2);assert.equal((await externalEvidenceHistory(env,a,q)).items.length,2);
  const revoked=await reviewExternalEvidence(env,a,review(results[winner].value,'rights_revoked','runtime-revoke'));assert.equal(revoked.revision,3);assert.deepEqual(await externalEvidenceHistory(env,a,q),{ok:true,status:'rights_revoked',sourceId:q.sourceId});
 }finally{await mf.dispose();}
});
