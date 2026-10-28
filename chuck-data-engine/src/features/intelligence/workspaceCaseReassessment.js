/** MI09C-2 bounded adapter for the existing deterministic MI08 assessment engine. */
import {assessmentOperation} from './assessmentWorkspace.js';

export async function startCaseReassessment(env,actor,scope,pin,idempotencyKey,options={}){
 validPin(pin);const input={scope,caseId:pin.caseId,expectedCaseRevision:pin.revision,expectedCaseHash:pin.revisionHash,...(pin.profileId?{profileId:pin.profileId}:{}),idempotencyKey},result=await (options.operate??assessmentOperation)('assessment-start',env,actor,input);
 if(!/^job_[a-f0-9]{40}$/.test(String(result?.jobId))||!/^asm_[a-f0-9]{40}$/.test(String(result?.assessmentId))||result?.phase!=='requested'||result?.revision!==1)throw Error('MI09C2_ASSESSMENT_START_INVALID');
 return {caseId:pin.caseId,jobId:result.jobId,jobRevision:1,assessmentId:result.assessmentId,status:'running'};
}

export async function advanceCaseReassessment(env,actor,scope,job,idempotencyKey,options={}){
 if(!job||!/^case_[a-f0-9]{40}$/.test(String(job.caseId))||!/^job_[a-f0-9]{40}$/.test(String(job.jobId))||!Number.isSafeInteger(job.jobRevision)||job.jobRevision<1||job.jobRevision>6)throw Error('INVALID_MI09C2_ASSESSMENT_JOB');
 const result=await (options.operate??assessmentOperation)('assessment-advance',env,actor,{scope,jobId:job.jobId,expectedRevision:job.jobRevision,idempotencyKey});
 if(result?.jobId!==job.jobId||!/^asm_[a-f0-9]{40}$/.test(String(result.assessmentId))||result.revision!==job.jobRevision+1||!['sources_checked','normalized','graph_created','assessed','validated','published'].includes(result.phase))throw Error('MI09C2_ASSESSMENT_ADVANCE_INVALID');
 return {caseId:job.caseId,jobId:job.jobId,jobRevision:result.revision,assessmentId:result.assessmentId,status:result.phase==='published'?'published':'running'};
}

export async function readCaseReassessment(env,actor,scope,caseId,options={}){
 if(!/^case_[a-f0-9]{40}$/.test(String(caseId)))throw Error('INVALID_CASE_ID');const result=await (options.operate??assessmentOperation)('assessment-read',env,actor,{scope,caseId});
 if(result?.status!=='current'||!/^asm_[a-f0-9]{40}$/.test(String(result.assessmentId))||!/^[a-f0-9]{64}$/.test(String(result.assessmentHash))||result.assessment?.verificationStatus!=='unverified'||result.assessment?.reviewStatus!=='pending')throw Error('MI09C2_ASSESSMENT_PUBLICATION_INVALID');
 return {caseId,assessmentId:result.assessmentId,assessmentHash:result.assessmentHash,verificationStatus:'unverified',reviewStatus:'pending'};
}

function validPin(pin){if(!pin||!/^case_[a-f0-9]{40}$/.test(String(pin.caseId))||!Number.isSafeInteger(pin.revision)||pin.revision<1||pin.revision>51||!/^[a-f0-9]{64}$/.test(String(pin.revisionHash))||!(pin.profileId===null||/^cap_[a-f0-9]{40}$/.test(String(pin.profileId))))throw Error('INVALID_MI09C2_CASE_PIN');}
