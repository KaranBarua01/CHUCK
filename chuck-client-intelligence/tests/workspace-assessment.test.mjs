import test from 'node:test';
import assert from 'node:assert/strict';
import {buildWorkspaceAssessment,validateContext,validateQuantity,compareQuantities,capabilityExpiry,RULEBOOK,RULEBOOK_HASH,hashValue} from '../src/workspace/index.mjs';
import {validateAssessment} from '../../shared/workspace-contract/v1/index.mjs';
import {createHash} from 'node:crypto';
import {processMeeting} from '../src/intelligence/engine.mjs';

const H='a'.repeat(64), S={visibility:'company_internal'}, T='2026-10-26T00:00:00Z';
const ref=(id='src_one')=>({domain:'external',recordId:id,revision:1,contentHash:H});
const ev=(id='src_one',n=0)=>({recordRef:ref(id),unitId:'excerpt',unitVersion:1,evidenceId:'ev_'+n,startOffset:n,endOffset:n+1});
export function source(id='src_one',origin='origin_one'){
 const record={schema:'CHUCK_EXTERNAL_SOURCE/v1',sourceId:id,revision:1,sourceHash:H,scope:S,url:'https://example.org/'+id,publisher:'Fictional research',publishedAt:null,collectedAt:T,lineage:{originUrl:'https://example.org/origin',retrievedVia:'manual',syndicatedFrom:null},contentRef:ref(id),rights:{reuseStatus:'permitted',note:''},reviewStatus:'approved',observations:[0,1,2,3].map(n=>({observationId:'obs_'+n,caseRefs:[],claim:'Fictional observation '+n,assertionKind:'reported',modality:'confirmed',polarity:'positive',verificationStatus:'unverified',evidenceRefs:[ev(id,n)]}))};
 return {domain:'external',scope:S,record,units:[{unitId:'excerpt',unitVersion:1,text:'Fictional evidence excerpt.',contentHash:createHash('sha256').update('Fictional evidence excerpt.').digest('hex')}],originGroupId:origin,availability:'current',reviewStatus:'approved'};
}
export const selector=(id='src_one',n=0)=>({source:{...ref(id),scope:S},observationId:'obs_'+n});
export const component=(id='part_one',role='buyer')=>({componentId:id,name:id,entityId:'entity_buyer',role,roleEvidence:selector(),requirements:[]});
export function input(){
 const record={schema:'CHUCK_INTELLIGENCE_CASE/v1',caseId:'case_one',revision:1,scope:S,domain:'external',ownerId:'user_one',question:'Does this fictional component need review?',hypothesis:'Demand remains unverified',market:'fictional',application:'brackets',lifecycle:'investigating',verificationStatus:'unverified',processingStatus:'review_required',reviewStatus:'pending',companyRoles:[],evidenceRefs:[],observationRefs:[],demand:{state:'unknown',evidenceRefs:[]},fit:{state:'unknown',evidenceRefs:[]},accessibility:{state:'unknown',evidenceRefs:[]},blockers:[],nextQuestions:[],eventRefs:[],history:[{revision:1,contentHash:H,recordedAt:T}],updatedAt:T};
 return {caseSnapshot:{record,contentHash:H},sources:[source()],context:{components:[component()],claims:[{...selector(),componentId:'part_one',dimension:'demand',basis:'direct_requirement',stance:'supports',quantity:null}],aliases:[]},capability:null,permissionFingerprint:H,assessmentId:'asm_one',revision:1,createdAt:T};
}
export function capability(state='supported',kind='process',name='milling'){
 return {profile:{schema:'CHUCK_CAPABILITY_PROFILE/v1',profileId:'cap_one',revision:1,scope:S,entityId:'entity_supplier',claims:[{dimension:['process','material','application'].includes(kind)?kind:'limit',name,state,verificationStatus:'verified',evidenceRefs:[ev('src_one',3)]}],reviewStatus:'approved',updatedAt:T},manifest:{schema:'CHUCK_CAPABILITY_MANIFEST/mi-08/v1',submittedBy:'actor_submitter',reviewedBy:'actor_reviewer',reviewedAt:T,claims:[{claimId:'claim_one',kind,name,state,value:null,validUntil:null,verifiedBy:'actor_reviewer',verifiedAt:T}]}};
}
export const requirement=(kind='process',name='milling',mandatory=true)=>({requirementId:'req_'+kind,kind,name,mandatory,evidence:selector('src_one',2),value:null});

test('MI08 review: negative source polarity stays counter-evidence in the origin summary',async()=>{
 const i=input();i.sources[0].record.observations[0].polarity='negative';i.context.components[0].roleEvidence=selector('src_one',1);
 const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.demand.state,'contradicted');assert.equal(o.explanation.origins.groups[0].hasSupport,false);assert.equal(o.explanation.origins.groups[0].hasContradiction,true);
});
test('MI08 review: disputed observations do not count as accepted corroborating origins',async()=>{
 const i=input();i.sources[0].record.observations[0].verificationStatus='disputed';i.context.components[0].roleEvidence=selector('src_one',1);
 const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.demand.state,'unknown');assert.equal(o.explanation.origins.independentCount,0);assert.equal(o.explanation.evidence.external.length,1);
});
test('MI08 review: disputed requirement cannot clear mandatory fit even with verified capability',async()=>{
 const i=input();i.context.components[0].requirements=[requirement()];i.sources[0].record.observations[2].verificationStatus='disputed';i.capability=capability();
 const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.fit.state,'unknown');assert(o.assessment.blockers.length>0);
});

test('S02/S03: external-only no-client assessment uses the unchanged actual contract',async()=>{
 const out=await buildWorkspaceAssessment(input());assert.equal(validateAssessment(out.assessment).ok,true);assert.equal(out.assessment.dimensions.demand.state,'supported');assert.equal(out.assessment.verificationStatus,'unverified');assert.equal(out.assessment.proposedAction.requiresHumanReview,true);
});
test('S31: no source evidence produces three unknown dimensions',async()=>{
 const i=input();i.sources=[];i.context={components:[],claims:[],aliases:[]};const o=await buildWorkspaceAssessment(i);assert.deepEqual(Object.values(o.assessment.dimensions).map(d=>d.state),['unknown','unknown','unknown']);assert.equal(o.assessment.priority,'low_information');
});
test('S04: reference manufacturer never becomes a buyer or accessible through a mention',async()=>{
 const i=input();i.context.components[0].role='reference';i.context.claims.push({...i.context.claims[0],dimension:'accessibility',basis:'market_context'});const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.demand.state,'unknown');assert.equal(o.assessment.dimensions.accessibility.state,'unknown');
});
test('S05/S06/S18: mirrors count once and unknown origins are not independent',async()=>{
 const i=input();i.sources.push(source('src_two'),source('src_three',null));i.context.claims.push({...i.context.claims[0],...selector('src_two')},{...i.context.claims[0],...selector('src_three')});const o=await buildWorkspaceAssessment(i);assert.equal(o.explanation.origins.independentCount,1);assert.equal(o.explanation.origins.unknownCount,1);
});
test('S07/S17: separate positive and negative originals remain mixed',async()=>{
 const i=input();const neg=source('src_two','origin_two');neg.record.observations[0].polarity='negative';i.sources.push(neg);i.context.claims.push({...i.context.claims[0],...selector('src_two'),stance:'contradicts'});const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.demand.state,'mixed');assert.equal(o.assessment.evidence.contradicts.length,1);
});
test('S08/S09/S30: opposite component fits never clear an incompatible material blocker',async()=>{
 const i=input();i.context.components[0].requirements=[requirement()];i.context.components.push({...component('part_two'),requirements:[requirement('material','alloy_x')]});i.capability=capability();i.capability.profile.claims.push({...i.capability.profile.claims[0],dimension:'material',name:'alloy_x',state:'unsupported'});i.capability.manifest.claims.push({...i.capability.manifest.claims[0],claimId:'claim_two',kind:'material',name:'alloy_x',state:'unsupported'});i.capability.profile.claims[1].evidenceRefs=[ev('src_one',1)];const o=await buildWorkspaceAssessment(i);assert.equal(o.explanation.components[0].dimensions.fit.state,'supported');assert.equal(o.explanation.components[1].dimensions.fit.state,'contradicted');assert.equal(o.assessment.dimensions.fit.state,'mixed');assert(o.explanation.blockers.some(b=>b.state==='active'));
});
test('S10/S11: unknown certification and tolerance prevent positive fit',async()=>{
 for(const kind of ['certification','tolerance']){const i=input();i.context.components[0].requirements=[requirement(),requirement(kind,'qualification')];i.capability=capability();const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.fit.state,'unknown');assert(o.explanation.blockers.some(b=>b.kind===kind&&b.state==='unresolved'));}
});
test('capability source review and self-review cannot substitute independent human attestation',async()=>{
 for(const modify of [c=>c.profile.claims[0].verificationStatus='unverified',c=>c.manifest.reviewedBy=c.manifest.submittedBy,c=>c.manifest.claims[0].verifiedBy=null,c=>c.manifest.claims[0].validUntil='2026-01-01']){const i=input();i.context.components[0].requirements=[requirement()];i.capability=capability();modify(i.capability);const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.fit.state,'unknown');}
});
test('S12/S13: explicit closed procurement is negative; market context cannot grant access',async()=>{
 const i=input();i.context.claims=[{...i.context.claims[0],dimension:'accessibility',basis:'procurement_condition',stance:'contradicts'}];const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.accessibility.state,'contradicted');assert(o.explanation.blockers.some(b=>b.kind==='accessibility'&&b.state==='active'));
 i.context.claims[0].basis='market_context';assert.equal((await buildWorkspaceAssessment(i)).assessment.dimensions.accessibility.state,'unknown');
});
test('S14/S15/S32: quantity context preserves approximate values; unsafe formats rejected',()=>{
 const q={numericValue:100,unit:'parts',qualifier:'approximately',rangeLow:null,rangeHigh:null,sourceDate:'2026-10-01',geography:'fictional',application:'bracket',componentRef:'part_one',period:'month'};assert.equal(validateQuantity(q).ok,true);assert.equal(compareQuantities(q,{...q,period:'year'}),'unavailable');assert.equal(compareQuantities({...q,qualifier:'exact'},{...q,qualifier:'exact'}),'equal');assert.equal(validateQuantity({...q,numericValue:0}).ok,true);assert.equal(validateQuantity({...q,numericValue:null}).ok,false);for(const numericValue of ['1,000','1e3','$100',Infinity,NaN])assert.equal(validateQuantity({...q,numericValue}).ok,false);assert.equal(validateQuantity({...q,sourceDate:'2026-02-30'}).ok,false);
});
test('S16/S27: canonical graph is stable under insertion order and no implicit aliases',async()=>{
 const i=input();i.sources.push(source('src_two','origin_two'));i.context.components.push(component('part_two'));i.context.claims.push({...i.context.claims[0],...selector('src_two'),componentId:'part_two'});const a=await buildWorkspaceAssessment(i);i.sources.reverse();i.context.components.reverse();i.context.claims.reverse();const b=await buildWorkspaceAssessment(i);assert.equal(a.graph.graphHash,b.graph.graphHash);assert.deepEqual(a.assessment,b.assessment);assert.equal(a.explanation.aliases.length,0);assert(Object.isFrozen(a.graph));
});
test('strict adapters reject missing source, stale version, forged span and revoked rights',async()=>{
 for(const edit of [i=>i.sources=[],i=>i.context.claims[0].source.revision=2,i=>i.sources[0].record.observations[0].evidenceRefs[0].endOffset=999,i=>i.sources[0].availability='revoked',i=>i.sources[0].record.rights.reuseStatus='prohibited',i=>i.sources[0].record.reviewStatus='pending',i=>i.sources[0].units[0].text='Tampered bytes']){const i=input();edit(i);await assert.rejects(buildWorkspaceAssessment(i));}
});
test('typed context rejects undeclared components, fields and unknown requirement kinds',()=>{
 const i=input();assert.equal(validateContext(i.context).ok,true);for(const edit of [c=>c.claims[0].componentId='other',c=>c.fake='yes',c=>c.components[0].requirements=[requirement('secret','x')]]){const c=structuredClone(i.context);edit(c);assert.equal(validateContext(c).ok,false);}
});
test('rulebook hash is reproducible, fixed templates never invent probabilities or verified outcomes',async()=>{
 assert.equal(await hashValue(RULEBOOK),RULEBOOK_HASH);const o=await buildWorkspaceAssessment(input());assert.equal(o.explanation.rulebookHash,RULEBOOK_HASH);assert.equal(o.assessment.verificationStatus,'unverified');assert(!/probability|revenue|win rate/i.test(o.assessment.proposedAction.description));
});

test('S01/S33/S35: actual unchanged CI output adapts internal-only and combined exact spans',async()=>{
 const root='1792512642.000001',reply='1792512642.000002';
 const units=[{unitId:root,version:1,contentHash:'b'.repeat(64),text:'<https://circleback.ai/meetings/fictional|*Bremer <> Fictional Buyer - Introduction*>',userId:'U0B4Q20EP71'},{unitId:reply,version:1,contentHash:'c'.repeat(64),threadTs:root,text:'*Overview*\n• Fictional Buyer requires CNC milling for brackets.',userId:'UFAKE12345'}];
 const doc=processMeeting({clientId:'bremer',meeting:{id:'cb_fictional_test',title:'Bremer <> Fictional Buyer - Introduction'},source:{system:'circleback_slack_summary',workspaceId:'TFAKE12345',channelId:'CFAKE12345',rootTs:root,sourceHash:H,sourceVersion:1,fingerprintVersion:'cb-source-v2-stable-block-ids',units}},{processedAt:T,channelId:'CFAKE12345'});
 assert(doc.observations.length>0);const selected=doc.observations.find(o=>o.evidence_ids.length&&o.assertion_kind==='source_reported'&&o.modality==='explicit');assert(selected);
 const privateScope={visibility:'client_private',clientId:'bremer'},internal={domain:'internal',scope:privateScope,record:doc,units:units.map(u=>({unitId:u.unitId,unitVersion:u.version,contentHash:u.contentHash,text:u.text})),originGroupId:'origin_meeting',availability:'current',reviewStatus:'approved'};
 const s={source:{domain:'internal',scope:privateScope,recordId:doc.source.record_id,revision:doc.source.source_version,contentHash:doc.source.source_hash},observationId:selected.id};
 const i=input();i.caseSnapshot.record.domain='internal';i.sources=[internal];i.context.components[0].roleEvidence=s;i.context.claims=[{...i.context.claims[0],...s}];const a=await buildWorkspaceAssessment(i);assert.equal(a.assessment.sourceRefs[0].domain,'internal');assert(a.explanation.evidence.internal[0].evidence[0].lineNumber>=0);assert.equal(a.assessment.verificationStatus,'unverified');
 i.caseSnapshot.record.domain='combined';i.sources.push(source());i.context.claims.push({...i.context.claims[0],...selector()});const b=await buildWorkspaceAssessment(i);assert.equal(b.assessment.sourceRefs.length,2);assert.equal(b.explanation.evidence.internal.length,1);assert.equal(b.explanation.evidence.external.length,1);assert.notEqual(b.graph.graphHash,a.graph.graphHash);
 const broken=structuredClone(i);broken.sources[0].units[1].contentHash='f'.repeat(64);await assert.rejects(buildWorkspaceAssessment(broken),/INTERNAL_UNIT_PIN/);
});

test('conditional, proposed, inferred and disputed observations never become direct demand or cleared access',async()=>{
 for(const [field,value] of [['assertionKind','inferred'],['modality','proposed'],['modality','conditional'],['verificationStatus','disputed']]){const i=input();i.sources[0].record.observations[0][field]=value;i.context.claims.push({...i.context.claims[0],dimension:'accessibility',basis:'procurement_condition'});const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.demand.state,'unknown');assert.equal(o.assessment.dimensions.accessibility.state,'unknown');}
});

test('opposing classification of one exact span stays in graph and cannot violate the actual v1 evidence contract',async()=>{
 const i=input();i.context.claims.push({...i.context.claims[0],dimension:'accessibility',basis:'procurement_condition',stance:'contradicts'});const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.demand.state,'unknown');assert.equal(o.assessment.dimensions.accessibility.state,'unknown');assert(o.explanation.unknowns.some(t=>t.includes('conflicting')));assert.equal(o.graph.nodes.filter(n=>n.kind==='Observation').length,2);assert.equal(validateAssessment(o.assessment).ok,true);
});

test('typed requirements do not match negative or positive capabilities across units or periods',async()=>{
 const q={numericValue:100,unit:'parts',qualifier:'exact',rangeLow:null,rangeHigh:null,sourceDate:'2026-10-01',geography:'fictional',application:'bracket',componentRef:'part_one',period:'month'};
 for(const state of ['supported','unsupported']){const i=input();i.context.components[0].requirements=[{...requirement('quantity','batch'),value:q}];i.capability=capability(state,'quantity','batch');i.capability.manifest.claims[0].value={...q,period:'year'};const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.fit.state,'unknown');assert(o.explanation.blockers.some(b=>b.state==='unresolved'));}
});

test('explicit aliases are evidence linked and graph edges never reference absent nodes',async()=>{
 const i=input();i.context.aliases=[{fromEntityId:'entity_alias',toEntityId:'entity_buyer',evidence:selector()}];i.context.components[0].requirements=[requirement()];i.capability=capability();const o=await buildWorkspaceAssessment(i);assert.equal(o.explanation.aliases.length,1);const ids=new Set(o.graph.nodes.map(n=>n.id));for(const edge of o.graph.edges){assert(ids.has(edge.from),edge.from);assert(ids.has(edge.to),edge.to);}assert(o.graph.edges.some(e=>e.kind==='ENTITY_EXPLICIT_REVIEWED_ALIAS'));assert.equal(o.explanation.aliases[0].observation.evidence[0].quote,'F');
});

test('S19/S20/S21: case, capability, permission and rulebook pins are explicit and never overwrite prior frozen graph',async()=>{
 const i=input();i.capability=capability();const before=await buildWorkspaceAssessment(i),prior=JSON.stringify(before);i.caseSnapshot.contentHash='b'.repeat(64);i.permissionFingerprint='c'.repeat(64);i.capability.profile.revision=2;const after=await buildWorkspaceAssessment(i);assert.notEqual(before.graph.graphHash,after.graph.graphHash);assert.equal(before.graph.pins.rulebookHash,RULEBOOK_HASH);assert.equal(before.graph.pins.capabilityRef.revision,1);assert.equal(after.graph.pins.capabilityRef.revision,2);assert.equal(JSON.stringify(before),prior);
});

test('context validation is total for malformed nested JSON and rejects numeric IDs',()=>{
 for(const c of [null,{},[],{components:[null],claims:[null],aliases:[null]},{components:[{...component(),componentId:123}],claims:[],aliases:[]},{components:[{...component(),requirements:[null]}],claims:[],aliases:[]}])assert.equal(validateContext(c).ok,false);
});

test('exact typed zero, ranges, percent/fraction and mm/inch preserve original semantics',()=>{
 const q={numericValue:0,unit:'mm',qualifier:'exact',rangeLow:null,rangeHigh:null,sourceDate:null,geography:'fictional',application:'bracket',componentRef:'part_one',period:'batch'};assert.equal(compareQuantities(q,{...q}),'equal');assert.equal(compareQuantities(q,{...q,unit:'inch'}),'unavailable');assert.equal(compareQuantities({...q,unit:'percent'},{...q,unit:'fraction'}),'unavailable');const range={...q,numericValue:null,qualifier:'range',rangeLow:0,rangeHigh:10};assert.equal(validateQuantity(range).ok,true);assert.equal(compareQuantities(range,range),'unavailable');assert.equal(validateQuantity({...range,rangeLow:11}).ok,false);assert.equal(validateQuantity({...q,sourceDate:'2026-13-01'}).ok,false);
});

test('S14: opposing quantified observations with unreconciled periods remain unresolved rather than a fabricated conflict',async()=>{
 const i=input();const q={numericValue:100,unit:'pieces',qualifier:'exact',rangeLow:null,rangeHigh:null,sourceDate:null,geography:'fictional',application:'bracket',componentRef:'part_one',period:'month'};i.context.claims[0].quantity=q;const s=source('src_two','origin_two');s.record.observations[0].polarity='negative';i.sources.push(s);i.context.claims.push({...i.context.claims[0],...selector('src_two'),stance:'contradicts',quantity:{...q,numericValue:1000,period:'year'}});const o=await buildWorkspaceAssessment(i);assert.equal(o.assessment.dimensions.demand.state,'unknown');assert(o.explanation.unknowns.some(x=>x.includes('quantity context')));assert.equal(o.explanation.evidence.external.length,2);
});

test('date-only capability validity includes the stated UTC day and expires at the next day',async()=>{
 assert.equal(capabilityExpiry('2026-02-30'),null);assert.equal(capabilityExpiry(null),null);assert.equal(capabilityExpiry('2026-10-26'),Date.parse('2026-10-26T23:59:59.999Z'));
 const i=input();i.capability=capability();i.context.components[0].requirements=[requirement()];i.capability.manifest.claims[0].validUntil='2026-10-26';i.createdAt='2026-10-26T23:59:59.999Z';assert.equal((await buildWorkspaceAssessment(i)).assessment.dimensions.fit.state,'supported');i.createdAt='2026-10-27T00:00:00Z';assert.equal((await buildWorkspaceAssessment(i)).assessment.dimensions.fit.state,'unknown');
});
