/**
 * CHUCK v1 common business contracts. Contracts are not database tables and
 * do not alter the independent lifecycle of QBO/meeting/SAGI records.
 */
import {DATA_CONTRACT_VERSION,requireUserId,requireClientId,boundedAttributePackage}
  from './v1.mjs';

const nonempty=(v,max=120)=>{
  const s=String(v??'').trim();
  if(!s||s.length>max||/[\u0000-\u001f]/.test(s))throw Error('Invalid contract field.');
  return s;
};
const instant=v=>{
  const date=Date.parse(String(v??''));
  if(!Number.isFinite(date))throw Error('Valid date/time required.');
  return new Date(date).toISOString();
};
const stat = Object.freeze(['PENDING','IN_PROGRESS','COMPLETED','CANCELLED','BLOCKED']);
const scope = Object.freeze(['CLIENT_ACCOUNT','QBO','MEETING','FOLLOWUP']);
export const WORKFLOW_TASK_STATES=stat;
export const RELATIONSHIP_SCOPES=scope;

export function operationalAssignment({scope:assignmentScope,clientId,userId,
  sourceRecordId,roleCode,startsAt,endsAt=null,sourceEvidenceRef}={}) {
  if(!scope.includes(assignmentScope))throw Error('Invalid assignment scope.');
  // Account ownership is not inferred from a QBO, meeting or other event.
  const sourceId=nonempty(sourceRecordId,180);
  const starts=instant(startsAt);
  const ends=endsAt===null?null:instant(endsAt);
  if(ends!==null&&ends<starts)throw Error('Assignment end precedes start.');
  if(assignmentScope==='CLIENT_ACCOUNT'&&!sourceEvidenceRef)
    throw Error('Permanent client ownership requires verified assignment evidence.');
  return Object.freeze({schemaVersion:DATA_CONTRACT_VERSION,
    scope:assignmentScope,clientId:requireClientId(clientId),userId:requireUserId(userId),
    roleCode:nonempty(roleCode,32),sourceRecordId:sourceId,
    sourceEvidenceRef:sourceEvidenceRef?nonempty(sourceEvidenceRef,300):null,
    startsAt:starts,endsAt:ends});
}

export function workflowTask({taskId,sourceRecordType,sourceRecordId,
  assigneeUserId,clientId,status='PENDING',dueAt,attributes={}}={}) {
  if(!stat.includes(status))throw Error('Unsupported workflow task state.');
  if(!attributes||typeof attributes!=='object'||Array.isArray(attributes))
    throw Error('Task attributes must be an object.');
  const pkg=Object.keys(attributes).length
    ?boundedAttributePackage({namespace:'workflow.task',attributes}):null;
  return Object.freeze({schemaVersion:DATA_CONTRACT_VERSION,
    taskId:nonempty(taskId,180),sourceRecordType:nonempty(sourceRecordType,64),
    sourceRecordId:nonempty(sourceRecordId,180),assigneeUserId:requireUserId(assigneeUserId),
    clientId:requireClientId(clientId),status,dueAt:instant(dueAt),attributes:pkg});
}

export function businessEvent({eventId,actorUserId,entityType,entityId,
  eventType,occurredAt,attributes={}}={}) {
  const pkg=Object.keys(attributes).length
    ?boundedAttributePackage({namespace:'business.event',attributes}):null;
  return Object.freeze({schemaVersion:DATA_CONTRACT_VERSION,
    eventId:nonempty(eventId,180),actorUserId:requireUserId(actorUserId),
    entityType:nonempty(entityType,64),entityId:nonempty(entityId,180),
    eventType:nonempty(eventType,64),occurredAt:instant(occurredAt),
    attributes:pkg});
}
