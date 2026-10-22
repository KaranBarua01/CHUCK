import test from 'node:test';
import assert from 'node:assert/strict';
import {
 validateCase,validateEvent,validateExternalSource,validateCapability,
 validateAssessment,validatePolicy,authorizeWorkspaceRead,adaptConnectedEvidence
} from '../../shared/workspace-contract/v1/index.mjs';

const H='a'.repeat(64),B='b'.repeat(64);
const S={visibility:'company_internal'};
const PRIV={visibility:'client_private',clientId:'bremer'};
const ts='2026-10-22T10:30:00Z';
const ref=(domain='external',recordId='ext_fives',revision=1,contentHash=H)=>({
 domain,recordId,revision,contentHash
});
const evidence=(recordRef=ref())=>({
 recordRef,unitId:'article_body',unitVersion:1,evidenceId:'ev_001',startOffset:0,endOffset:22
});
const dimension=(state='unknown',evidenceRefs=[])=>({state,evidenceRefs});
const clone=x=>structuredClone(x);
const sampleCase=()=>({
 schema:'CHUCK_INTELLIGENCE_CASE/v1',caseId:'case_fives_001',revision:1,
 scope:clone(S),domain:'external',ownerId:'user_1',question:'What does Fives need?',
 hypothesis:'There may be an opportunity, not yet confirmed',
 market:'industrial machining',application:'cylindrical grinding',
 lifecycle:'investigating',verificationStatus:'unverified',
 processingStatus:'review_required',reviewStatus:'pending',
 companyRoles:[{entityId:'cid_'+'f'.repeat(40),role:'buyer'}],
 evidenceRefs:[{evidence:evidence(),stance:'supports'}],
 observationRefs:[{recordRef:ref('external','obs_fives_001'),stance:'supports'}],
 demand:dimension(),fit:dimension(),accessibility:dimension(),
 blockers:[{code:'supplier_capability_unknown',reason:'Supplier scope needs review',evidenceRefs:[]}],
 nextQuestions:['Which machining process is needed?'],eventRefs:[],
 history:[{revision:1,contentHash:B,recordedAt:ts}],updatedAt:ts
});
const sampleSource=()=>({
 schema:'CHUCK_EXTERNAL_SOURCE/v1',sourceId:'ext_fives',revision:1,
 sourceHash:H,scope:clone(S),url:'https://example.org/manufacturing/fives',
 publisher:'Industry research desk',publishedAt:null,collectedAt:ts,
 lineage:{originUrl:'https://example.org/manufacturing/fives',retrievedVia:'manual',syndicatedFrom:null},
 contentRef:ref('external','ext_fives'),
 rights:{reuseStatus:'unknown',note:''},reviewStatus:'pending',
 observations:[{
  observationId:'obs_fives_001',caseRefs:[],
  claim:'Fives may need grinding support',assertionKind:'reported',
  modality:'conditional',polarity:'neutral',verificationStatus:'unverified',
  evidenceRefs:[evidence()]
 }]
});
const sampleCapability=()=>({
 schema:'CHUCK_CAPABILITY_PROFILE/v1',profileId:'cap_bremer_001',revision:1,
 scope:clone(PRIV),entityId:'cid_'+'a'.repeat(40),
 claims:[{dimension:'process',name:'external grinding',state:'unknown',
  verificationStatus:'unverified',evidenceRefs:[]}],
 reviewStatus:'pending',updatedAt:ts
});
const sampleEvent=(category='decision',code='defer')=>({
 schema:'CHUCK_CASE_EVENT/v1',eventId:'evt_fives_001',idempotencyKey:'request_fives_001',
 caseRef:ref('workspace','case_fives_001',1,B),category,code,reason:'Needs source verification',
 actor:{subjectId:'user_1',identityProvider:'cloudflare_access'},
 occurredAt:ts,recordedAt:ts,verificationStatus:'unverified',reviewStatus:'pending',
 sourceRefs:[],assessmentRefs:[],evidenceRefs:[]
});
const sampleAssessment=()=>({
 schema:'CHUCK_CASE_ASSESSMENT/v1',assessmentId:'asm_fives_001',revision:1,
 scope:clone(S),caseRefs:[ref('workspace','case_fives_001',1,B)],
 sourceRefs:[ref()],capabilityRefs:[],
 engine:{method:'deterministic',version:'1.0.0'},rulebookVersion:'1.1.0',
 dimensions:{demand:dimension('unknown'),fit:dimension('unknown'),accessibility:dimension('unknown')},
 evidence:{supports:[evidence()],contradicts:[]},blockers:[],unknowns:['Volume not confirmed'],
 priority:'low_information',proposedAction:{code:'request_evidence',description:'Verify process',requiresHumanReview:true},
 verificationStatus:'unverified',processingStatus:'review_required',reviewStatus:'pending',
 createdAt:ts
});
const samplePolicy=()=>({
 schema:'CHUCK_WORKSPACE_POLICY/v1',policyVersion:'1.0.0',defaultEffect:'deny',
 rolePermissions:{
  viewer:['case.read','evidence.read','assessment.read'],
  contributor:['case.read','evidence.read','assessment.read','case.write','event.record'],
  reviewer:['case.read','evidence.read','assessment.read','review.record'],
  operator:['case.read','evidence.read','assessment.read','pilot.run']
 },
 grants:[{subjectId:'user_1',roles:['viewer'],scopes:[clone(S)]}]
});
const valid=(fn,value)=>{
 const result=fn(value);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.deepEqual(result.errors,[]);
};
const invalid=(fn,value,needle)=>{
 const result=fn(value);
 assert.equal(result.ok,false,JSON.stringify(value));
 assert(result.errors.some(e=>e.includes(needle)),JSON.stringify(result.errors));
};

test('MI-02 case contract accepts external-only case without a client',()=>{
 const v=sampleCase();valid(validateCase,v);
 assert.equal('clientId' in v,false);
 assert.equal(v.domain,'external');
});
test('MI-02 same case schema accepts internal-only and combined records',()=>{
 const internal=sampleCase();internal.domain='internal';internal.scope=clone(PRIV);
 internal.evidenceRefs=[{evidence:evidence(ref('internal','cb_123')),stance:'supports'}];
 valid(validateCase,internal);
 const combined=sampleCase();combined.domain='combined';
 combined.evidenceRefs.push({evidence:evidence(ref('internal','cb_123')),stance:'contradicts'});
 valid(validateCase,combined);
});
test('MI-02 the same company can be buyer in one case and supplier in another',()=>{
 const one=sampleCase(),two=sampleCase();two.caseId='case_fives_002';
 two.companyRoles=[{entityId:one.companyRoles[0].entityId,role:'supplier'}];
 valid(validateCase,one);valid(validateCase,two);
 assert.notEqual(one.companyRoles[0].role,two.companyRoles[0].role);
});
test('MI-02 one observation can be referenced by more than one case without changing its identity',()=>{
 const a=sampleCase(),b=sampleCase();b.caseId='case_fives_002';
 b.observationRefs[0].stance='contradicts';
 valid(validateCase,a);valid(validateCase,b);
 assert.deepEqual(a.observationRefs[0].recordRef,b.observationRefs[0].recordRef);
});
test('MI-02 external source permits evidence-backed observations with no case yet',()=>{
 const s=sampleSource();valid(validateExternalSource,s);
 assert.deepEqual(s.observations[0].caseRefs,[]);
});
test('MI-02 rejects wrong source revision, hash, or missing locator span',()=>{
 const s=sampleSource();s.observations[0].evidenceRefs[0].recordRef.revision=2;
 invalid(validateExternalSource,s,'source revision/hash');
 const x=sampleSource();x.observations[0].evidenceRefs[0].endOffset=1;
 x.observations[0].evidenceRefs[0].startOffset=1;
 invalid(validateExternalSource,x,'evidence span');
});
test('MI-02 unknown technical capability is not negative evidence',()=>{
 const p=sampleCapability();valid(validateCapability,p);
 assert.equal(p.claims[0].state,'unknown');
 const noEvidence=sampleCapability();noEvidence.claims[0].state='unsupported';
 invalid(validateCapability,noEvidence,'unsupported claim requires evidence');
});
test('MI-02 contradictory evidence is preserved, never silently made positive fit',()=>{
 const a=sampleAssessment();a.evidence.contradicts=[evidence(ref('external','ext_other',1,B))];
 a.sourceRefs.push(ref('external','ext_other',1,B));
 a.dimensions.fit=dimension('mixed',a.evidence.supports.concat(a.evidence.contradicts));
 valid(validateAssessment,a);
 assert.equal(a.dimensions.fit.state,'mixed');
});
test('MI-02 assessed supported fit requires concrete evidence',()=>{
 const a=sampleAssessment();a.dimensions.fit=dimension('supported');
 invalid(validateAssessment,a,'requires evidence');
});
test('MI-02 rejects reference tampering and duplicate or invalid source spans',()=>{
 const a=sampleAssessment();a.evidence.supports[0].recordRef.contentHash=B;
 invalid(validateAssessment,a,'not pinned to source');
 const b=sampleCase();b.evidenceRefs[0].evidence.startOffset=20;
 b.evidenceRefs[0].evidence.endOffset=3;
 invalid(validateCase,b,'evidence span');
});
test('MI-02 decision action and outcome categories do not overlap',()=>{
 valid(validateEvent,sampleEvent('decision','defer'));
 valid(validateEvent,sampleEvent('action','contacted'));
 valid(validateEvent,sampleEvent('outcome','reply_received'));
 invalid(validateEvent,sampleEvent('decision','contacted'),'incompatible category/code');
 invalid(validateEvent,sampleEvent('action','reply_received'),'incompatible category/code');
 invalid(validateEvent,sampleEvent('outcome','advance'),'incompatible category/code');
});
test('MI-02 recording an event does not itself verify claimed outcomes',()=>{
 const e=sampleEvent('outcome','requirements_confirmed');valid(validateEvent,e);
 e.verificationStatus='verified';invalid(validateEvent,e,'verified event requires evidence');
});
test('MI-02 lifecycle, verification, processing and human review are independent',()=>{
 const c=sampleCase();c.lifecycle='advanced';c.verificationStatus='unverified';
 c.processingStatus='review_required';c.reviewStatus='pending';
 valid(validateCase,c);
});
test('MI-02 case history is source-version-pinned and cannot claim future revision',()=>{
 const c=sampleCase();c.history.push({revision:2,contentHash:B,recordedAt:ts});
 invalid(validateCase,c,'history revision');
});
test('MI-02 sensitive schema rejects unknown fields, mixed client scope and http sources',()=>{
 const c=sampleCase();c.isAdmin=true;invalid(validateCase,c,'unknown');
 const privateCase=sampleCase();privateCase.scope={visibility:'client_private'};
 invalid(validateCase,privateCase,'scope');
 const external=sampleSource();external.url='http://bad.example.invalid';
 invalid(validateExternalSource,external,'url');
});
test('MI-02 role policy denies by default and rejects overbroad viewer writes',()=>{
 const p=samplePolicy();valid(validatePolicy,p);
 const unsafe=samplePolicy();unsafe.rolePermissions.viewer.push('case.write');
 invalid(validatePolicy,unsafe,'viewer');
 const wildcard=samplePolicy();wildcard.rolePermissions.operator.push('*');
 invalid(validatePolicy,wildcard,'role');
});
test('MI-02 case label is not authorization and every restricted dependency must be accessible',()=>{
 const policy=samplePolicy(),actor={subjectId:'user_1',verifiedByServer:true,policyVersion:'1.0.0',roles:['viewer'],permittedScopes:[clone(S)]};
 invalid(x=>authorizeWorkspaceRead(policy,x,{recordScope:S,dependencyScopes:[]}),
   {...actor,verifiedByServer:false},'server-verified');
 valid(x=>authorizeWorkspaceRead(policy,x,{recordScope:S,dependencyScopes:[]}),actor);
 invalid(x=>authorizeWorkspaceRead(policy,x,{recordScope:S,dependencyScopes:[PRIV]}),
   actor,'dependency');
});
test('MI-02 policy rejects a spoofed role and mismatched policy version',()=>{
 const policy=samplePolicy(),actor={subjectId:'user_1',verifiedByServer:true,policyVersion:'1.0.0',roles:['operator'],permittedScopes:[clone(S)]};
 invalid(x=>authorizeWorkspaceRead(policy,x,{recordScope:S,dependencyScopes:[]}),
   actor,'grant');
 actor.roles=['viewer'];actor.policyVersion='9.0.0';
 invalid(x=>authorizeWorkspaceRead(policy,x,{recordScope:S,dependencyScopes:[]}),actor,'version');
});
test('MI-02 connected evidence adapter preserves original IDs hashes versions and spans',()=>{
 const support=[{record_id:'cb_123',source_hash:H,source_version:3,
  ref_kind:'observation',ref_id:'obs_1',evidence:[
   {unit_id:'message.1',unit_version:2,evidence_id:'ev_1',start_offset:3,end_offset:16}
  ]}];
 const converted=adaptConnectedEvidence(support);
 assert.deepEqual(converted,[{
  recordRef:ref('internal','cb_123',3,H),unitId:'message.1',unitVersion:2,
  evidenceId:'ev_1',startOffset:3,endOffset:16,
  origin:{refKind:'observation',refId:'obs_1'}
 }]);
 assert.deepEqual(support[0].evidence[0],{
  unit_id:'message.1',unit_version:2,evidence_id:'ev_1',start_offset:3,end_offset:16
 });
});
test('MI-02 explicit negative technical fit is allowed only with a source span',()=>{
 const p=sampleCapability();p.claims[0].state='unsupported';
 p.claims[0].evidenceRefs=[evidence(ref('internal','cb_source'))];
 valid(validateCapability,p);
});
test('MI-02 zero observed capabilities stays unknown instead of unsupported',()=>{
 const p=sampleCapability();p.claims=[];
 valid(validateCapability,p);
 assert.equal(p.claims.some(c=>c.state==='unsupported'),false);
});
test('MI-02 external observations reject duplicate references to the same case',()=>{
 const s=sampleSource(),r=ref('workspace','case_fives_001',1,B);
 s.observations[0].caseRefs=[r,clone(r)];
 invalid(validateExternalSource,s,'duplicate case reference');
});
test('MI-02 unverified sources must not be made positive merely by changing a status',()=>{
 const p=sampleCapability();p.claims[0].verificationStatus='verified';
 invalid(validateCapability,p,'verified capability requires evidence');
});
test('MI-02 actor lacking grant to underlying evidence cannot read despite case access',()=>{
 const p=samplePolicy();p.grants.push({subjectId:'user_1',roles:['viewer'],scopes:[PRIV]});
 valid(validatePolicy,p);
 const actor={subjectId:'user_1',verifiedByServer:true,policyVersion:'1.0.0',
  roles:['viewer'],permittedScopes:[clone(S)]};
 invalid(x=>authorizeWorkspaceRead(p,x,{recordScope:S,dependencyScopes:[PRIV]}),
  actor,'dependency');
});
test('MI-02 adapter refuses an invalid original offset without changing source',()=>{
 const support=[{record_id:'cb_123',source_hash:H,source_version:1,
  ref_kind:'observation',ref_id:'obs_1',evidence:[
   {unit_id:'unit_1',unit_version:1,evidence_id:'ev_1',start_offset:8,end_offset:3}
  ]}];
 assert.throws(()=>adaptConnectedEvidence(support),/WORKSPACE_SUPPORT_INVALID/);
 assert.equal(support[0].evidence[0].start_offset,8);
});
test('MI-02 rejects impossible audit timestamps even when the ISO shape matches',()=>{
 const event=sampleEvent();event.recordedAt='2026-99-99T10:30:00Z';
 invalid(validateEvent,event,'invalid date-time');
 const c=sampleCase();c.history[0].recordedAt='2026-19-22T10:30:00Z';
 invalid(validateCase,c,'invalid date-time');
});
test('MI-02 a case dimension may cite only evidence linked to that case',()=>{
 const c=sampleCase();c.fit=dimension('supported',[evidence(ref('external','unrelated_source',1,B))]);
 invalid(validateCase,c,'dimension evidence not linked to case');
});
test('MI-02 an assessment dimension may cite only pinned assessment evidence',()=>{
 const a=sampleAssessment();a.dimensions.fit=dimension('supported',[evidence(ref('external','unrelated_source',1,B))]);
 invalid(validateAssessment,a,'dimension evidence not in assessment');
});
test('MI-02 an assessment source manifest cannot claim a workspace record is original evidence',()=>{
 const a=sampleAssessment();a.sourceRefs=[ref('workspace','ext_fives',1,H)];
 invalid(validateAssessment,a,'original sources must be internal or external');
});
test('MI-02 a verified case event requires source-pinned evidence, not an unattached span',()=>{
 const e=sampleEvent('outcome','requirements_confirmed');
 e.verificationStatus='verified';e.evidenceRefs=[evidence(ref('internal','cb_approved',1,B))];
 invalid(validateEvent,e,'not pinned to event source');
 e.sourceRefs=[ref('internal','cb_approved',1,B)];
 valid(validateEvent,e);
});
test('MI-02 evidence spans cannot pretend a mutable workspace case is an original source',()=>{
 const c=sampleCase();c.evidenceRefs=[{evidence:evidence(ref('workspace','case_fives_001')),stance:'supports'}];
 invalid(validateCase,c,'evidence source must be internal or external');
 const p=sampleCapability();p.claims[0].state='supported';
 p.claims[0].evidenceRefs=[evidence(ref('workspace','case_fives_001'))];
 invalid(validateCapability,p,'evidence source must be internal or external');
});
test('MI-02 negative evidence cannot be used to justify positive demand or fit',()=>{
 const a=sampleAssessment();a.evidence.contradicts=[evidence(ref('external','ext_negative',1,B))];
 a.sourceRefs.push(ref('external','ext_negative',1,B));
 a.dimensions.fit=dimension('supported',[a.evidence.contradicts[0]]);
 invalid(validateAssessment,a,'positive dimension requires supporting evidence');
 a.dimensions.fit=dimension('contradicted',[a.evidence.supports[0]]);
 invalid(validateAssessment,a,'negative dimension requires contradictory evidence');
});
test('MI-02 mixed case fit needs both supporting and contradicting evidence',()=>{
 const c=sampleCase();const ev=c.evidenceRefs[0].evidence;
 c.fit=dimension('mixed',[ev,evidence(ref('external','ext_other',1,B))]);
 c.evidenceRefs.push({evidence:c.fit.evidenceRefs[1],stance:'supports'});
 invalid(validateCase,c,'mixed dimension requires both stances');
 c.evidenceRefs[1].stance='contradicts';
 valid(validateCase,c);
});
