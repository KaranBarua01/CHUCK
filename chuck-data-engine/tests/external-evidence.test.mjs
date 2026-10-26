import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,actor,company,privateScope,submission,review} from './support/external-fixture.mjs';
import * as sources from '../src/features/intelligence/externalEvidence.js';
import {scopeKey,requireGrant} from '../src/features/intelligence/workspaceSourceRights.js';
import {validateExternalSource} from '../../shared/workspace-contract/v1/index.mjs';

test('scope grants never imply other capabilities or private scopes',()=>{
 assert.equal(scopeKey(company),'company_internal');assert.equal(scopeKey(privateScope),'client_private:bremer');
 assert.throws(()=>scopeKey({...company,clientId:'bremer'}),/INVALID_SCOPE/);
 assert.throws(()=>requireGrant(actor('a',['source.review']),company,'read'),/DENIED/);
 assert.throws(()=>requireGrant(actor(),privateScope,'read'),/DENIED/);
});
test('manual submit derives real v1 evidence, unverified observations and signed receipt',async()=>{
 const env=setup(),a=actor(),input=submission(),receipt=await sources.submitExternalEvidence(env,a,input);
 assert.equal(receipt.revision,1);assert.match(receipt.signature,/^[a-f0-9]{64}$/);
 const read=await sources.readExternalEvidence(env,a,{scope:company,sourceId:receipt.sourceId});
 assert.equal(read.status,'current');assert.equal(validateExternalSource(read.source).ok,true);
 assert.equal(read.source.lineage.retrievedVia,'manual');assert.equal(read.source.observations[0].verificationStatus,'unverified');
 assert.equal(read.excerpt,input.draft.excerpt);assert.equal(read.source.contentRef.contentHash,read.source.sourceHash);
 assert.deepEqual(await sources.submitExternalEvidence(env,a,input),receipt);
});
test('unpublished records require read and submitter or explicit reviewer identity',async()=>{
 const env=setup(),receipt=await sources.submitExternalEvidence(env,actor(),submission()),q={scope:company,sourceId:receipt.sourceId};
 assert.equal((await sources.readExternalEvidence(env,actor('b',['read']),q)).status,'not_found');
 assert.deepEqual((await sources.listExternalEvidence(env,actor('b',['read']),{scope:company})).items,[]);
 await assert.rejects(sources.readExternalEvidence(env,actor('b',['source.review']),q),/DENIED/);
 assert.equal((await sources.readExternalEvidence(env,actor('b',['read','source.review']),q)).status,'current');
 const approved=await sources.reviewExternalEvidence(env,actor('b'),review(receipt));
 assert.equal(approved.reviewStatus,'approved');assert.equal((await sources.readExternalEvidence(env,actor('c',['read']),q)).source.reviewStatus,'approved');
});
test('submission refuses missing consent, arbitrary fields, unsafe URLs, unapproved publishers and unlicensed excerpt',async()=>{
 for(const change of [x=>x.consent=false,x=>x.actor='spoof',x=>x.draft.url='https://news.example@evil.example/story',x=>x.draft.originUrl='http://news.example/story',x=>x.draft.url='https://127.0.0.1/story',x=>x.draft.reuseStatus='unknown',x=>x.draft.observations[0].endOffset=999,x=>x.draft.verificationStatus='verified']){
  const env=setup(),input=submission();change(input);await assert.rejects(sources.submitExternalEvidence(env,actor(),input));assert.equal(env.CHUCK_CB_ARCHIVE.objects.size,0);
 }
 const env=setup(),input=submission();input.draft.reuseStatus='unknown';input.draft.retention='metadata_only';input.draft.excerpt='';input.draft.observations=[];
 assert.equal((await sources.submitExternalEvidence(env,actor(),input)).status,'recorded');
});
test('review and content revisions pin history and stale submissions cannot overwrite current source',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),approved=await sources.reviewExternalEvidence(env,actor('b'),review(first));
 const input={...submission('revision-next'),sourceId:first.sourceId,expectedRevision:2};input.draft.excerpt+=' Revised.';
 const next=await sources.submitExternalEvidence(env,a,input);assert.equal(next.revision,3);
 const history=await sources.externalEvidenceHistory(env,a,{scope:company,sourceId:first.sourceId});
 assert.deepEqual(history.items.map(x=>x.revision),[1,2,3]);
 await assert.rejects(sources.reviewExternalEvidence(env,a,review(first,'rejected','review-stale')),/STALE_REVISION/);
 await assert.rejects(sources.resolveExternalDependency(env,a,{scope:company,sourceId:first.sourceId,revision:approved.revision,contentHash:'a'.repeat(64)}),/STALE|UNAPPROVED/);
 assert.equal((await sources.readExternalEvidence(env,a,{scope:company,sourceId:first.sourceId})).source.reviewStatus,'pending');
});
test('revocation suppresses all current and historical bodies and cannot be reversed',async()=>{
 for(const decision of ['rights_revoked','removed']){
  const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),approved=await sources.reviewExternalEvidence(env,actor('b'),review(first));
  const revoked=await sources.reviewExternalEvidence(env,a,review(approved,decision,'review-revoke'));
  const q={scope:company,sourceId:first.sourceId};
  const read=await sources.readExternalEvidence(env,a,q);assert.deepEqual(Object.keys(read).sort(),['ok','sourceId','status']);assert.equal(read.status,decision);
  const history=await sources.externalEvidenceHistory(env,a,q);assert.equal('items' in history,false);
  const list=await sources.listExternalEvidence(env,a,{scope:company});assert.equal(JSON.stringify(list).includes('Fictional News'),false);
  await assert.rejects(sources.reviewExternalEvidence(env,a,review(revoked,'approved','review-revive')),/SOURCE_UNAVAILABLE/);
 }
});
test('origin grouping joins syndicated copies but never treats multiple observations as verification',async()=>{
 const env=setup(),a=actor(),one=await sources.submitExternalEvidence(env,a,submission()),twoInput=submission('source-copy');
 twoInput.draft.url='https://wire.example/copy';twoInput.draft.syndicatedFrom='https://news.example/original';
 const two=await sources.submitExternalEvidence(env,a,twoInput);
 const r1=await sources.readExternalEvidence(env,a,{scope:company,sourceId:one.sourceId}),r2=await sources.readExternalEvidence(env,a,{scope:company,sourceId:two.sourceId});
 assert.equal(r1.manifest.originGroupId,r2.manifest.originGroupId);assert.notEqual(one.sourceId,two.sourceId);
});
test('tampered immutable bodies, heads and historical manifests fail closed',async()=>{
 for(const target of ['revision','head','history']){
  const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission());await sources.reviewExternalEvidence(env,actor('b'),review(first));
  const b=env.CHUCK_CB_ARCHIVE,key=[...b.objects.keys()].find(k=>target==='head'?k.includes('/heads/'):target==='history'?k.includes('/revisions/')&&k.includes('000001'):k.includes('/revisions/')&&k.includes('000002'));
  const saved=b.objects.get(key);saved.value.injected='tampered';
  await assert.rejects(sources.readExternalEvidence(env,a,{scope:company,sourceId:first.sourceId}),/INTEGRITY|INVALID/);
 }
});
test('a denied or stale command does not consume capacity or create a receipt',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),before=env.CHUCK_CB_ARCHIVE.objects.size;
 await assert.rejects(sources.reviewExternalEvidence(env,actor('b',['read']),review(first)),/DENIED/);
 await assert.rejects(sources.reviewExternalEvidence(env,a,{...review(first),expectedRevision:9}),/STALE/);
 assert.equal(env.CHUCK_CB_ARCHIVE.objects.size,before);
});
test('competing reviews publish exactly one CAS revision and exact retries recover it',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),inputs=[review(first),review(first,'rejected','review-race')];
 const results=await Promise.allSettled(inputs.map(x=>sources.reviewExternalEvidence(env,a,x)));assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 const index=results.findIndex(x=>x.status==='fulfilled');assert.deepEqual(await sources.reviewExternalEvidence(env,a,inputs[index]),results[index].value);
 assert.equal((await sources.externalEvidenceHistory(env,a,{scope:company,sourceId:first.sourceId})).items.length,2);
});
test('failed preparation is invisible and receipt failure recovers a committed revision without duplication',async()=>{
 for(const stage of ['revision','receipt']){
  const env=setup(),a=actor(),input=submission();let failed=false;
  env.CHUCK_CB_ARCHIVE.beforePut=async(key,body)=>{if(!failed&&((stage==='revision'&&key.includes('/revisions/'))||(stage==='receipt'&&key.includes('/receipts/')&&JSON.parse(body).status==='completed'))){failed=true;throw Error('INJECTED_FAILURE');}};
  await assert.rejects(sources.submitExternalEvidence(env,a,input),/INJECTED/);
  const listed=await sources.listExternalEvidence(env,a,{scope:company});assert.equal(listed.items.length,stage==='revision'?0:1);
  env.CHUCK_CB_ARCHIVE.beforePut=null;const result=await sources.submitExternalEvidence(env,a,input);assert.equal(result.revision,1);
  assert.equal((await sources.externalEvidenceHistory(env,a,{scope:company,sourceId:result.sourceId})).items.length,1);
 }
});
test('JSON property order cannot make a committed valid source unreadable',async()=>{
 const env=setup(),a=actor(),input=submission();input.draft=Object.fromEntries(Object.entries(input.draft).reverse());
 const saved=await sources.submitExternalEvidence(env,a,input);assert.equal((await sources.readExternalEvidence(env,a,{scope:company,sourceId:saved.sourceId})).status,'current');
});
test('invalid observation semantics reject before any durable reservation',async()=>{
 for(const change of [o=>o.assertionKind='verified',o=>o.claim='',o=>o.observationId='bad id',o=>o.modality='certain',o=>o.polarity='affirmative']){
  const env=setup(),input=submission();change(input.draft.observations[0]);await assert.rejects(sources.submitExternalEvidence(env,actor(),input));assert.equal(env.CHUCK_CB_ARCHIVE.objects.size,0);
 }
});
test('exact old receipt retry cannot present approved metadata after rights revocation',async()=>{
 const env=setup(),a=actor(),initial=submission(),first=await sources.submitExternalEvidence(env,a,initial),approval=review(first),approved=await sources.reviewExternalEvidence(env,actor('b'),approval),revoke=review(approved,'rights_revoked','revoke-exact'),revoked=await sources.reviewExternalEvidence(env,a,revoke);
 await assert.rejects(sources.submitExternalEvidence(env,a,initial),/SOURCE_UNAVAILABLE/);
 await assert.rejects(sources.reviewExternalEvidence(env,actor('b'),approval),/SOURCE_UNAVAILABLE/);
 assert.deepEqual(await sources.reviewExternalEvidence(env,a,revoke),revoked);
});
test('revising contributor is the pending submitter and other ordinary readers lose visibility',async()=>{
 const env=setup(),a=actor(),b=actor('b',['read','source.submit']),first=await sources.submitExternalEvidence(env,a,submission()),approved=await sources.reviewExternalEvidence(env,actor('b'),review(first));
 const input={...submission('contributor-revision'),sourceId:first.sourceId,expectedRevision:approved.revision};const next=await sources.submitExternalEvidence(env,b,input),q={scope:company,sourceId:first.sourceId};
 assert.equal((await sources.readExternalEvidence(env,b,q)).revision,next.revision);
 assert.equal((await sources.readExternalEvidence(env,actor('a',['read']),q)).status,'not_found');
});
test('declared syndication origin joins copies whose origin URL is the copy URL',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),copy=submission('syndicated-next');copy.draft.url='https://wire.example/copy';copy.draft.originUrl=copy.draft.url;copy.draft.syndicatedFrom='https://news.example/original';
 const second=await sources.submitExternalEvidence(env,a,copy),q={scope:company};
 assert.equal((await sources.readExternalEvidence(env,a,{...q,sourceId:first.sourceId})).manifest.originGroupId,(await sources.readExternalEvidence(env,a,{...q,sourceId:second.sourceId})).manifest.originGroupId);
});
test('history is paginated with actor/filter/snapshot-bound expiring cursors',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission());let last=first;
 for(let i=0;i<7;i++)last=await sources.reviewExternalEvidence(env,a,review(last,'rejected','history-review-'+i));
 const q={scope:company,sourceId:first.sourceId,pageSize:2},one=await sources.externalEvidenceHistory(env,a,q);
 assert.deepEqual(one.items.map(x=>x.revision),[1,2]);assert.equal(one.hasMore,true);
 const two=await sources.externalEvidenceHistory(env,a,{...q,cursor:one.nextCursor});assert.deepEqual(two.items.map(x=>x.revision),[3,4]);
 await assert.rejects(sources.externalEvidenceHistory(env,actor('b'),{...q,cursor:one.nextCursor}),/INVALID_SOURCE_CURSOR/);
 await assert.rejects(sources.externalEvidenceHistory(env,a,{...q,pageSize:3,cursor:one.nextCursor}),/INVALID_SOURCE_CURSOR/);
 await sources.reviewExternalEvidence(env,a,review(last,'rejected','history-next'));
 await assert.rejects(sources.externalEvidenceHistory(env,a,{...q,cursor:one.nextCursor}),/STALE_SOURCE_CURSOR/);
});
test('list cursors bind every filter, actor permission policy, expiry and full source snapshot',async()=>{
 const env=setup(),a=actor();for(let i=0;i<3;i++)await sources.submitExternalEvidence(env,a,submission('list-source-'+i));
 const q={scope:company,pageSize:1,reviewStatus:'pending'},one=await sources.listExternalEvidence(env,a,q);assert.equal(one.items.length,1);
 assert.equal((await sources.listExternalEvidence(env,a,{...q,cursor:one.nextCursor})).items.length,1);
 await assert.rejects(sources.listExternalEvidence(env,a,{...q,reviewStatus:'approved',cursor:one.nextCursor}),/INVALID_SOURCE_CURSOR/);
 await assert.rejects(sources.listExternalEvidence(env,actor('a',['read','source.review']),{...q,cursor:one.nextCursor}),/INVALID_SOURCE_CURSOR/);
 const real=Date.now;try{Date.now=()=>real()+16*60*1000;await assert.rejects(sources.listExternalEvidence(env,a,{...q,cursor:one.nextCursor}),/INVALID_SOURCE_CURSOR/);}finally{Date.now=real;}
 await sources.submitExternalEvidence(env,a,submission('list-new-source'));
 await assert.rejects(sources.listExternalEvidence(env,a,{...q,cursor:one.nextCursor}),/STALE_SOURCE_CURSOR/);
});
test('list rechecks rights across the entire response snapshot before releasing source metadata',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),second=await sources.submitExternalEvidence(env,a,submission('second-source'));
 const [target,other]=[first,second].sort((x,y)=>x.sourceId.localeCompare(y.sourceId));
 const original=env.CHUCK_CB_ARCHIVE.get.bind(env.CHUCK_CB_ARCHIVE);let fired=false,reads=0;
 env.CHUCK_CB_ARCHIVE.get=async k=>{const got=await original(k);if(k.includes('/heads/')&&k.includes(other.sourceId))reads++;if(!fired&&reads===2){fired=true;await sources.reviewExternalEvidence(env,a,review(target,'rights_revoked','race-revoke'));}return got;};
 await assert.rejects(sources.listExternalEvidence(env,a,{scope:company}),/STALE/);
});
test('history byte budget stays within gateway response limit for long claims across many revisions',async()=>{
 const env=setup(),a=actor(),input=submission();input.draft.observations=Array.from({length:5},(_,i)=>({...input.draft.observations[0],observationId:'claim_'+i,claim:'Fictional '.repeat(200)}));
 let last=await sources.submitExternalEvidence(env,a,input);for(let i=0;i<19;i++)last=await sources.reviewExternalEvidence(env,a,review(last,'rejected','long-review-'+i));
 const q={scope:company,sourceId:last.sourceId,pageSize:10},history=await sources.externalEvidenceHistory(env,a,q);assert.ok(Buffer.byteLength(JSON.stringify(history))<220000);assert.ok(history.items.length<=10);assert.equal(history.hasMore,true);
});
test('scope partitions and dependency grants never inherit from a source ID or company read',async()=>{
 const env=setup(),privateActor=actor('c',['read','source.submit'],'client_private:bremer'),input={...submission('private-source'),scope:privateScope},saved=await sources.submitExternalEvidence(env,privateActor,input);
 await assert.rejects(sources.readExternalEvidence(env,actor(),{scope:privateScope,sourceId:saved.sourceId}),/DENIED/);
 assert.equal((await sources.readExternalEvidence(env,actor(),{scope:company,sourceId:saved.sourceId})).status,'not_found');
 const privateReviewer=actor('d',['read','source.review'],'client_private:bremer'),approved=await sources.reviewExternalEvidence(env,privateReviewer,{...review(saved),scope:privateScope}),ref={scope:privateScope,sourceId:saved.sourceId,revision:approved.revision,contentHash:approved.sourceHash};
 await assert.rejects(sources.resolveExternalDependency(env,actor(),ref),/DENIED/);
 assert.equal((await sources.resolveExternalDependency(env,privateActor,ref)).source.observations[0].verificationStatus,'unverified');
});
test('ordinary readers never obtain unpublished historical revisions through an approved current source',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission());await sources.reviewExternalEvidence(env,actor('b'),review(first));
 const history=await sources.externalEvidenceHistory(env,actor('c',['read']),{scope:company,sourceId:first.sourceId});assert.deepEqual(history.items.map(x=>x.source.reviewStatus),['approved']);
});
test('temporary inaccessibility and content changes suppress bodies until a new manual revision is approved',async()=>{
 for(const decision of ['temporarily_inaccessible','content_changed']){
  const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),unavailable=await sources.reviewExternalEvidence(env,a,review(first,decision,'availability-'+decision)),q={scope:company,sourceId:first.sourceId};
  assert.deepEqual(await sources.readExternalEvidence(env,a,q),{ok:true,status:decision,sourceId:first.sourceId});assert.equal('items' in await sources.externalEvidenceHistory(env,a,q),false);
  const next=await sources.submitExternalEvidence(env,a,{...submission('restore-'+decision),sourceId:first.sourceId,expectedRevision:unavailable.revision});
  assert.equal((await sources.readExternalEvidence(env,a,q)).source.reviewStatus,'pending');assert.equal(next.revision,3);
 }
});
test('source capacity, revision capacity and orphan preparation bounds fail closed',async()=>{
 const env=setup(),a=actor();for(let i=0;i<50;i++)await sources.submitExternalEvidence(env,a,submission('capacity-source-'+i));
 const count=env.CHUCK_CB_ARCHIVE.objects.size;await assert.rejects(sources.submitExternalEvidence(env,a,submission('source-over-limit')),/SOURCE_LIMIT/);assert.equal(env.CHUCK_CB_ARCHIVE.objects.size,count);
 const env2=setup();let last=await sources.submitExternalEvidence(env2,a,submission());for(let i=0;i<48;i++)last=await sources.reviewExternalEvidence(env2,a,review(last,'rejected','capacity-review-'+i));
 const count2=env2.CHUCK_CB_ARCHIVE.objects.size;await assert.rejects(sources.reviewExternalEvidence(env2,a,review(last,'rejected','over-revision-limit')),/REVISION_LIMIT/);assert.equal(env2.CHUCK_CB_ARCHIVE.objects.size,count2);
 const env3=setup(),first=await sources.submitExternalEvidence(env3,a,submission()),capacity=[...env3.CHUCK_CB_ARCHIVE.objects.keys()].find(k=>k.endsWith('/capacity.json')),saved=env3.CHUCK_CB_ARCHIVE.objects.get(capacity);saved.value.preparations=Array.from({length:5100},(_,i)=>i.toString(16).padStart(64,'0'));saved.body=JSON.stringify(saved.value);
 const count3=env3.CHUCK_CB_ARCHIVE.objects.size;await assert.rejects(sources.reviewExternalEvidence(env3,a,review(first,'rejected','over-command-limit')),/COMMAND_LIMIT/);assert.equal(env3.CHUCK_CB_ARCHIVE.objects.size,count3);
});
test('exact simultaneous submissions publish one source and changed payload reuse conflicts',async()=>{
 const env=setup(),a=actor(),input=submission(),results=await Promise.all([sources.submitExternalEvidence(env,a,input),sources.submitExternalEvidence(env,a,input)]);assert.deepEqual(results[0],results[1]);
 const changed=structuredClone(input);changed.draft.publisher='Different Fictional Publisher';await assert.rejects(sources.submitExternalEvidence(env,a,changed),/IDEMPOTENCY_CONFLICT/);
 assert.equal((await sources.listExternalEvidence(env,a,{scope:company})).items.length,1);
});
test('approving requires a distinct reviewer and restricted/prohibited metadata cannot be approved',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),count=env.CHUCK_CB_ARCHIVE.objects.size;
 await assert.rejects(sources.reviewExternalEvidence(env,a,review(first)),/INDEPENDENT_REVIEWER_REQUIRED/);assert.equal(env.CHUCK_CB_ARCHIVE.objects.size,count);
 for(const status of ['restricted','prohibited']){const e=setup(),input=submission();Object.assign(input.draft,{reuseStatus:status,retention:'metadata_only',excerpt:'',observations:[]});const saved=await sources.submitExternalEvidence(e,a,input),before=e.CHUCK_CB_ARCHIVE.objects.size;await assert.rejects(sources.reviewExternalEvidence(e,actor('b'),review(saved)),/SOURCE_UNAVAILABLE/);assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,before);}
});
test('ordinary exhaustion preserves a final revision and preparation slots for rights revocation',async()=>{
 const env=setup(),a=actor();let last=await sources.submitExternalEvidence(env,a,submission());for(let i=0;i<48;i++)last=await sources.reviewExternalEvidence(env,a,review(last,'rejected','reserved-review-'+i));
 await assert.rejects(sources.reviewExternalEvidence(env,a,review(last,'rejected','ordinary-final')),/REVISION_LIMIT/);
 const final=await sources.reviewExternalEvidence(env,a,review(last,'rights_revoked','terminal-final'));assert.equal(final.revision,50);
 const env2=setup(),first=await sources.submitExternalEvidence(env2,a,submission()),capacity=[...env2.CHUCK_CB_ARCHIVE.objects.keys()].find(k=>k.endsWith('/capacity.json')),saved=env2.CHUCK_CB_ARCHIVE.objects.get(capacity);saved.value.preparations=Array.from({length:5050},(_,i)=>i.toString(16).padStart(64,'0'));saved.body=JSON.stringify(saved.value);
 await assert.rejects(sources.reviewExternalEvidence(env2,a,review(first,'rejected','ordinary-reserved')),/COMMAND_LIMIT/);
 assert.equal((await sources.reviewExternalEvidence(env2,a,review(first,'rights_revoked','terminal-reserved'))).revision,2);
});
test('resolved dependencies expose a final current-head assertion that rejects intervening rights cutoff',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),approved=await sources.reviewExternalEvidence(env,actor('b'),review(first));
 const pinned=await sources.resolveExternalDependency(env,a,{scope:company,sourceId:first.sourceId,revision:approved.revision,contentHash:approved.sourceHash});
 assert.equal(typeof pinned.assertCurrent,'function');await pinned.assertCurrent();
 await sources.reviewExternalEvidence(env,a,review(approved,'rights_revoked','dependency-cutoff'));
 await assert.rejects(pinned.assertCurrent(),/STALE_SOURCE_DEPENDENCY/);
});
test('resolved dependency final assertion rechecks current in-memory read capability',async()=>{
 const env=setup(),a=actor(),first=await sources.submitExternalEvidence(env,a,submission()),approved=await sources.reviewExternalEvidence(env,actor('b'),review(first));
 const pinned=await sources.resolveExternalDependency(env,a,{scope:company,sourceId:first.sourceId,revision:approved.revision,contentHash:approved.sourceHash});a.grants=[];
 await assert.rejects(pinned.assertCurrent(),/DENIED/);
});
test('explicit revoker can cut off pending source rights without gaining unpublished body access',async()=>{
 const env=setup(),a=actor(),revoker=actor('c',['read','source.revoke']),first=await sources.submitExternalEvidence(env,a,submission()),approved=await sources.reviewExternalEvidence(env,actor('b'),review(first));
 const pending=await sources.submitExternalEvidence(env,a,{...submission('pending-revision-before-revoke'),sourceId:first.sourceId,expectedRevision:approved.revision}),q={scope:company,sourceId:first.sourceId};
 assert.equal((await sources.readExternalEvidence(env,revoker,q)).status,'not_found');
 const revoked=await sources.reviewExternalEvidence(env,revoker,review(pending,'rights_revoked','revoker-cutoff'));assert.equal(revoked.revision,4);assert.equal('source' in revoked,false);assert.equal('excerpt' in revoked,false);
 assert.deepEqual(await sources.reviewExternalEvidence(env,revoker,review(pending,'rights_revoked','revoker-cutoff')),revoked);
 assert.deepEqual(await sources.readExternalEvidence(env,a,q),{ok:true,status:'rights_revoked',sourceId:first.sourceId});
 await assert.rejects(sources.reviewExternalEvidence(env,revoker,review(revoked,'approved','revoker-not-reviewer')),/DENIED/);
});
test('one failing source cannot drain emergency preparation slots with different terminal keys',async()=>{
 const env=setup(),a=actor(),reviewer=actor('b'),one=await sources.submitExternalEvidence(env,a,submission()),first=await sources.reviewExternalEvidence(env,reviewer,review(one)),two=await sources.submitExternalEvidence(env,a,submission('other-emergency-source')),other=await sources.reviewExternalEvidence(env,reviewer,review(two,'approved','other-emergency-approval'));
 const b=env.CHUCK_CB_ARCHIVE,capacity=[...b.objects.keys()].find(k=>k.endsWith('/capacity.json')),saved=b.objects.get(capacity);saved.value.preparations=Array.from({length:5050},(_,i)=>i.toString(16).padStart(64,'0'));saved.body=JSON.stringify(saved.value);
 const cutoff=review(first,'rights_revoked','first-terminal-preserved');b.fail=k=>k.includes('/heads/')&&k.includes(first.sourceId);
 await assert.rejects(sources.reviewExternalEvidence(env,a,cutoff),/INJECTED_R2_FAILURE/);const count=b.objects.size;
 for(let i=0;i<50;i++)await assert.rejects(sources.reviewExternalEvidence(env,a,review(first,'rights_revoked','terminal-drain-'+i)),/TERMINAL_RESERVATION_CONFLICT/);
 assert.equal(b.objects.size,count);
 await assert.rejects(sources.reviewExternalEvidence(env,a,review(first,'rejected','ordinary-after-terminal')),/TERMINAL_RESERVATION_CONFLICT/);
 assert.equal((await sources.reviewExternalEvidence(env,a,review(other,'rights_revoked','other-source-cutoff'))).revision,3);
 b.fail=null;const recovered=await sources.reviewExternalEvidence(env,a,cutoff);assert.equal(recovered.revision,3);assert.equal((await sources.readExternalEvidence(env,a,{scope:company,sourceId:first.sourceId})).status,'rights_revoked');
});
