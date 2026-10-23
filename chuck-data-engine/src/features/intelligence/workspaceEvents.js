/** MI-06: human reported events are never automatically promoted to verified outcomes. */
import {validateEvent} from '../../../../shared/workspace-contract/v1/index.mjs';
const CODES={
 decision:new Set(['advance','disqualify','defer','close','reopen']),
 action:new Set(['contacted','research_requested','followup_scheduled','quotation_sent']),
 outcome:new Set(['reply_received','no_response','requirements_confirmed','qualified','order_placed','lost']),
};
export function eventInput(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||
  Object.keys(input).some(x=>!['caseId','expectedRevision','category','code','reason','occurredAt','idempotencyKey'].includes(x)))
  throw Error('INVALID_EVENT_FIELDS');
 if(typeof input.category!=='string'||!Object.hasOwn(CODES,input.category)||typeof input.code!=='string'||!CODES[input.category].has(input.code))throw Error('INVALID_EVENT_CATEGORY');
 if(typeof input.reason!=='string'||input.reason.trim().length<4||input.reason.length>1200||/[\x00-\x1f]/.test(input.reason))
  throw Error('INVALID_EVENT_REASON');
 if(typeof input.occurredAt!=='string'||!Number.isFinite(Date.parse(input.occurredAt))||
   !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(input.occurredAt)||
   new Date(input.occurredAt).toISOString().slice(0,10)!==input.occurredAt.slice(0,10))
  throw Error('INVALID_OCCURRENCE_TIME');
 return {category:input.category,code:input.code,reason:input.reason.trim(),occurredAt:input.occurredAt};
}
export function makeEvent(input,{actor,caseRef,assessmentRef,eventId,recordedAt}){
 const fields=eventInput(input);
 if(Date.parse(fields.occurredAt)>Date.parse(recordedAt))throw Error('FUTURE_EVENT_OCCURRENCE');
 const event={schema:'CHUCK_CASE_EVENT/v1',eventId,
  idempotencyKey:input.idempotencyKey,caseRef,category:fields.category,
  code:fields.code,reason:fields.reason,
  actor:{subjectId:actor.userId,identityProvider:'cloudflare_access'},
  occurredAt:fields.occurredAt,recordedAt,verificationStatus:'unverified',
  reviewStatus:'pending',sourceRefs:[],assessmentRefs:assessmentRef?[assessmentRef]:[],evidenceRefs:[]};
 const checked=validateEvent(event);
 if(!checked.ok)throw Error('EVENT_CONTRACT_INVALID:'+checked.errors.join('|').slice(0,300));
 return event;
}
export function reviewInput(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||
   Object.keys(input).some(k=>!['caseId','expectedRevision','status','reason','idempotencyKey'].includes(k)))
  throw Error('INVALID_REVIEW_FIELDS');
 if(!['in_review','approved','rejected'].includes(input.status))throw Error('INVALID_REVIEW_STATUS');
 if(typeof input.reason!=='string'||input.reason.trim().length<4||input.reason.length>1200||/[\x00-\x1f]/.test(input.reason))
  throw Error('INVALID_REVIEW_REASON');
 return {status:input.status,reason:input.reason.trim()};
}
