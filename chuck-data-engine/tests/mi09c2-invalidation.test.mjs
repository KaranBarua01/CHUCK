import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverInvalidatedCases} from '../src/features/intelligence/workspaceDependencyInvalidation.js';
import {startCaseReassessment,advanceCaseReassessment,readCaseReassessment} from '../src/features/intelligence/workspaceCaseReassessment.js';

const scope={visibility:'client_private',clientId:'bremer'},sourceId='cb_'+'1'.repeat(40),otherId='cb_'+'2'.repeat(40);
const caseId=n=>'case_'+n.repeat(40),hash=n=>n.repeat(64),assessmentId=n=>'asm_'+n.repeat(40);
const saved=(id,source,recordedAt='2026-10-29T00:00:00.000Z')=>({head:{revision:1},envelope:{caseId:id,recordedAt,pins:{sources:[{domain:'internal',scope,recordId:source,revision:2,contentHash:hash('a')}],capability:null},result:{assessmentHash:hash('b'),assessment:{assessmentId:assessmentId('3')}}}});

test('MI09C2 invalidation returns only current cases pinned to refreshed sources with no source text',async()=>{
 const cases=[{caseId:caseId('1'),status:'current'},{caseId:caseId('2'),status:'current'},{caseId:caseId('3'),status:'stale'}];
 const records=[saved(caseId('1'),sourceId),saved(caseId('2'),otherId),saved(caseId('3'),sourceId)];
 const readCase=async(_env,_actor,{caseId:id})=>id===caseId('3')?{ok:true,status:'stale'}:{ok:true,status:'current',caseId:id,revision:4,revisionHash:hash(id===caseId('1')?'4':'5'),case:{question:'must not leak',observationRefs:[]}};
 const result=await discoverInvalidatedCases({}, {}, {scope,sources:[{sourceId,sourceHash:hash('6'),sourceVersion:3}],graphChanged:true},{listCases:async()=>({ok:true,status:'current',items:cases,hasMore:false,nextCursor:null}),readCase,listAssessments:async()=>records});
 assert.deepEqual(result,[{caseId:caseId('1'),revision:4,revisionHash:hash('4'),profileId:null,previousAssessmentId:assessmentId('3'),previousAssessmentHash:hash('b'),reasonCodes:['source_revision_changed','connected_graph_changed']}]);
 assert.equal(JSON.stringify(result).includes('must not leak'),false);
});

test('MI09C2 invalidation selects the newest immutable assessment record for each case',async()=>{
 const id=caseId('4'),records=[saved(id,otherId,'2026-10-29T00:00:00.000Z'),saved(id,sourceId,'2026-10-29T01:00:00.000Z')];
 records[1].envelope.result.assessment.assessmentId=assessmentId('4');records[1].envelope.result.assessmentHash=hash('d');
 const result=await discoverInvalidatedCases({}, {}, {scope,sources:[{sourceId,sourceHash:hash('6'),sourceVersion:3}],graphChanged:false},{listCases:async()=>({ok:true,status:'current',items:[{caseId:id,status:'current'}],hasMore:false,nextCursor:null}),readCase:async()=>({ok:true,status:'current',caseId:id,revision:3,revisionHash:hash('e'),case:{observationRefs:[]}}),listAssessments:async()=>records});
 assert.equal(result.length,1);assert.equal(result[0].previousAssessmentId,assessmentId('4'));assert.equal(result[0].previousAssessmentHash,hash('d'));
});

test('MI09C2 invalidation is deterministic, deduplicated and capped at fifty cases',async()=>{
 const ids=Array.from({length:51},(_,i)=>caseId((i+1).toString(16).padStart(40,'0'))),records=ids.map(id=>saved(id,sourceId));
 const page={ok:true,status:'current',items:ids.map(id=>({caseId:id,status:'current'})),hasMore:false,nextCursor:null};
 await assert.rejects(discoverInvalidatedCases({}, {}, {scope,sources:[{sourceId,sourceHash:hash('6'),sourceVersion:3}],graphChanged:false},{listCases:async()=>page,readCase:async(_e,_a,{caseId:id})=>({ok:true,status:'current',caseId:id,revision:1,revisionHash:hash('7'),case:{observationRefs:[]}}),listAssessments:async()=>records}),/CASE_LIMIT/);
});

test('MI09C2 reassessment adapter passes exact pins and preserves separate human verification',async()=>{
 const pin={caseId:caseId('a'),revision:5,revisionHash:hash('8'),profileId:null,previousAssessmentId:null,previousAssessmentHash:null,reasonCodes:['source_revision_changed']},calls=[];
 const operate=async(name,_env,_actor,input)=>{calls.push({name,input});if(name==='assessment-start')return {ok:true,status:'recorded',jobId:'job_'+'9'.repeat(40),assessmentId:assessmentId('a'),revision:1,phase:'requested'};if(name==='assessment-advance')return {ok:true,status:'recorded',jobId:input.jobId,assessmentId:assessmentId('a'),revision:7,phase:'published'};return {ok:true,status:'current',caseId:pin.caseId,assessmentId:assessmentId('a'),assessmentHash:hash('c'),assessment:{verificationStatus:'unverified',reviewStatus:'pending'}};};
 const start=await startCaseReassessment({}, {}, scope,pin,'case-start-001',{operate});
 const advanced=await advanceCaseReassessment({}, {}, scope,{caseId:pin.caseId,jobId:start.jobId,jobRevision:6},'case-advance-001',{operate});
 const published=await readCaseReassessment({}, {}, scope,pin.caseId,{operate});
 assert.deepEqual(calls[0],{name:'assessment-start',input:{scope,caseId:pin.caseId,expectedCaseRevision:5,expectedCaseHash:hash('8'),idempotencyKey:'case-start-001'}});
 assert.deepEqual(calls[1],{name:'assessment-advance',input:{scope,jobId:start.jobId,expectedRevision:6,idempotencyKey:'case-advance-001'}});
 assert.equal(advanced.status,'published');assert.deepEqual(published,{caseId:pin.caseId,assessmentId:assessmentId('a'),assessmentHash:hash('c'),verificationStatus:'unverified',reviewStatus:'pending'});
});
