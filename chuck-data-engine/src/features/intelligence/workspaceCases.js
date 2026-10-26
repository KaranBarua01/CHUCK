/** MI-06 R2-only, fail-closed, source-only workspace case + human event service.
 * Heads are the ONLY committed manifests. Preparation objects and receipts never
 * appear in reads unless a CAS head commit succeeded.
 */
import {validateCase,validateEvent} from '../../../../shared/workspace-contract/v1/index.mjs';
import {readStrategyMemory} from './strategyMemory.js';
import {makeEvent,eventInput,reviewInput} from './workspaceEvents.js';

export function createWorkspaceCaseService({scope=null,authorize=null,resolveSource=null,beforeCommit=null}={}){
if(beforeCommit!==null&&typeof beforeCommit!=='function')throw Error('INVALID_DEPENDENCY_GUARD');
const scoped=scope!==null,company=scope?.visibility==='company_internal';
if(scoped&&(!scope||Object.keys(scope).some(k=>!['visibility','clientId'].includes(k))||
 (company?Object.keys(scope).length!==1:scope.visibility!=='client_private'||scope.clientId!=='bremer')||typeof authorize!=='function'))throw Error('INVALID_SCOPE');
const recordScope=company?{visibility:'company_internal'}:{visibility:'client_private',clientId:'bremer'};
const ROOT=company?'workspace/v1/company_internal/':'workspace/v1/bremer/', HEADS=ROOT+'heads/', RECEIPTS=ROOT+'receipts/';
const CASE=/^case_[a-f0-9]{40}$/, SUBJECT=/^U_[a-f0-9]{32}$/;
const HASH=/^[a-f0-9]{64}$/, ASSESSMENT=/^asm_[a-f0-9]{40}$/;
const MAX_EVENTS=50,MAX_CASES=50,MAX_RESERVATIONS=5100,CAPACITY=ROOT+'capacity.json';
const allowed=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const sha=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),x=>x.toString(16).padStart(2,'0')).join('');
const json=x=>JSON.stringify(x);
const prefix=id=>ROOT+'revisions/'+id+'/';
const head=id=>HEADS+id+'.json';
const receiptPath=(actor,key)=>RECEIPTS+actor.userId+'/'+key+'.json';
function bucket(env){const b=env?.CHUCK_CB_ARCHIVE;if(!b?.get||!b?.head||!b?.put||!b?.list)throw Error('WORKSPACE_BUCKET_UNAVAILABLE');return b;}
function ensureActor(a,role){
 if(scoped)authorize(a,role==='read'?'read':role==='review'?'case.review':'case.write');
 if(!a||!SUBJECT.test(String(a.userId||''))||!Array.isArray(a.roles)||
   a.roles.some(x=>!['reader','reviewer','writer'].includes(x)))throw Error('INVALID_ACTOR');
 const grant=role==='read'?a.roles.some(x=>['reader','reviewer','writer'].includes(x)):
  role==='review'?a.roles.includes('reviewer'):a.roles.includes('writer');
 if(!grant)throw Error(role==='read'?'READ_DENIED':role==='review'?'REVIEW_DENIED':'WRITE_DENIED');
 return a.userId;
}
function keyInput(v){if(typeof v!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{4,119}$/.test(v))throw Error('INVALID_IDEMPOTENCY_KEY');return v;}
function revisionInput(revision){if(!Number.isSafeInteger(revision)||revision<1||revision>MAX_EVENTS+1)throw Error('INVALID_REVISION');return revision;}
async function readObj(b,key){const o=await b.get(key);if(!o)return null;const value=await o.json();return {value,etag:o.etag};}
async function storeOnce(b,key,obj){
 const encoded=json(obj);const stored=await b.put(key,encoded,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
 if(!stored){const existing=await readObj(b,key);if(!existing||json(existing.value)!==encoded)throw Error('IMMUTABLE_OBJECT_CONFLICT');}
}
async function newReservation(b,actor,key,requestHash){
 const path=receiptPath(actor,key),existing=await readObj(b,path);
 if(existing){if(existing.value.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return {path,existing};}
 const value={schema:'CHUCK_WORKSPACE_RECEIPT/v1',status:'pending',requestHash,recordedAt:new Date().toISOString()};
 const created=await b.put(path,json(value),{onlyIf:{etagDoesNotMatch:'*'}});
 if(created)return {path,existing:{value,etag:created.etag}};
 const collided=await readObj(b,path);
 if(!collided||collided.value.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
 return {path,existing:collided};
}
async function finishReceipt(b,reservation,receipt){
 const previous=await readObj(b,reservation.path);
 if(!previous||previous.value.requestHash!==reservation.existing.value.requestHash)throw Error('RECEIPT_TAMPERED');
 if(previous.value.status==='completed')return previous.value.receipt;
 const next={...previous.value,status:'completed',receipt};
 const applied=await b.put(reservation.path,json(next),{onlyIf:{etagMatches:previous.etag}});
 if(!applied){const actual=await readObj(b,reservation.path);if(actual?.value.status==='completed'&&json(actual.value.receipt)===json(receipt))return actual.value.receipt;throw Error('RECEIPT_RACE');}
 return receipt;
}
const commitFrom=(pointer,hash)=>pointer?.commits?.find(x=>x.keyHash===hash)?.receipt??null;
async function checkReservation(b,actor,key,requestHash){
 const previous=await readObj(b,receiptPath(actor,key));
 if(previous&&previous.value.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
}
async function reserveCapacity(b,caseId,keyHash,{create=false}={}){
 // Reservations survive a preparation failure. Retries reuse their slot;
 // orphaned reservations fail closed and require explicit reconciliation.
 for(let attempt=0;attempt<5;attempt++){
  const previous=await readObj(b,CAPACITY);
  let ids=previous?.value.caseIds;
  const reservations=previous?.value.reservations??[];
  if(!previous){
   const legacy=await b.list({prefix:HEADS,limit:MAX_CASES+1});
   if(legacy.truncated||(legacy.objects||[]).length>MAX_CASES)throw Error('CASE_LIMIT_REACHED');
   ids=(legacy.objects||[]).map(x=>x.key.slice(HEADS.length,-5));
  }
  if(!Array.isArray(ids)||ids.length>MAX_CASES||ids.some(id=>!CASE.test(id))||new Set(ids).size!==ids.length||
   !Array.isArray(reservations)||reservations.length>MAX_RESERVATIONS||reservations.some(key=>!HASH.test(key))||new Set(reservations).size!==reservations.length)
   throw Error('INVALID_CAPACITY_MANIFEST');
  if(ids.includes(caseId)&&reservations.includes(keyHash))return;
  if(create&&!ids.includes(caseId)&&ids.length>=MAX_CASES)throw Error('CASE_LIMIT_REACHED');
  if(!create&&!ids.includes(caseId))throw Error('INVALID_CAPACITY_MANIFEST');
  if(!reservations.includes(keyHash)&&reservations.length>=MAX_RESERVATIONS)throw Error('COMMAND_LIMIT_REACHED');
  const result=await b.put(CAPACITY,json({schema:'CHUCK_WORKSPACE_CAPACITY/v1',caseIds:ids.includes(caseId)?ids:[...ids,caseId],
   reservations:reservations.includes(keyHash)?reservations:[...reservations,keyHash]}),
   {onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'}});
  if(result)return;
 }
 throw Error('CASE_RACE');
}
function safeCaseInputs(input){
 if(!allowed(input,['question','hypothesis','market','application','idempotencyKey',...(scoped?['sourceRefs']:[]),...(!company?['assessmentId','expectedReportHash']:[])]))throw Error('INVALID_CASE_FIELDS');
 for(const name of ['question','hypothesis','market','application']){
  const v=input[name];if(typeof v!=='string'||v.trim().length<(name==='question'||name==='hypothesis'?3:1)||v.length>(name==='market'||name==='application'?250:1500)||/[\x00-\x1f]/.test(v))throw Error('INVALID_CASE_'+name.toUpperCase());
 }
 keyInput(input.idempotencyKey);
 if((input.assessmentId===undefined)!==(input.expectedReportHash===undefined))throw Error('INVALID_ASSESSMENT_LINK');
 if(input.assessmentId!==undefined&&(!ASSESSMENT.test(input.assessmentId)||!HASH.test(input.expectedReportHash)))throw Error('INVALID_ASSESSMENT_LINK');
 if(input.sourceRefs!==undefined&&(!Array.isArray(input.sourceRefs)||input.sourceRefs.length>5||!resolveSource||
  new Set(input.sourceRefs.map(x=>JSON.stringify(x))).size!==input.sourceRefs.length||input.sourceRefs.some(x=>!allowed(x,['scope','sourceId','revision','contentHash'])||
  !/^src_[a-f0-9]{40}$/.test(x.sourceId)||!HASH.test(x.contentHash)||!Number.isSafeInteger(x.revision)||x.revision<1||x.revision>50)))throw Error('INVALID_SOURCE_REFS');
 return {...(input.sourceRefs?{sourceRefs:input.sourceRefs}:{}),question:input.question.trim(),hypothesis:input.hypothesis.trim(),market:input.market.trim(),application:input.application.trim(),
  ...(input.assessmentId?{assessmentId:input.assessmentId,expectedReportHash:input.expectedReportHash}:{})};
}
async function pinnedAssessment(env,id,hash){
 if(!id)return null;
 let current;
 try{current=await readStrategyMemory(env,{assessmentId:id},{publishedRead:true});}
 catch{throw Error('STALE_ASSESSMENT');}
 if(current.status!=='current'||current.reportHash!==hash||current.assessment?.id!==id)throw Error('STALE_ASSESSMENT');
 return {domain:'workspace',recordId:id,revision:1,contentHash:hash};
}
const statusSafe=o=>o?.schema==='CHUCK_WORKSPACE_CURRENT/v1'&&CASE.test(o.caseId)&&Number.isSafeInteger(o.revision)&&o.revision>0&&o.revision<=MAX_EVENTS+1&&HASH.test(o.revisionHash)&&
 o.revisionKey===prefix(o.caseId)+String(o.revision).padStart(6,'0')+'-'+o.revisionHash+'.json'&&
 Array.isArray(o.events)&&Array.isArray(o.commits)&&o.events.length===o.revision-1&&o.commits.length===o.revision&&
 new Set(o.events.map(x=>x?.eventId)).size===o.events.length&&
 new Set(o.commits.map(x=>x?.keyHash)).size===o.commits.length&&
 o.events.every(x=>/^event_[a-f0-9]{40}$/.test(x?.eventId)&&HASH.test(x.eventHash)&&
  ['review','decision','action','outcome'].includes(x.category)&&x.eventKey===ROOT+'events/'+o.caseId+'/'+x.eventId+'-'+x.eventHash+'.json')&&
 (o.assessmentRef===null||(o.assessmentRef?.domain==='workspace'&&ASSESSMENT.test(o.assessmentRef.recordId)&&o.assessmentRef.revision===1&&HASH.test(o.assessmentRef.contentHash)));
async function current(b,id){
 const o=await readObj(b,head(id));if(!o)return null;
 if(!statusSafe(o.value)||o.value.caseId!==id)throw Error('INVALID_CURRENT_MANIFEST');
 return o;
}
async function loadCase(b,manifest){
 const saved=await readObj(b,manifest.revisionKey);
 if(!saved||await sha(json(saved.value))!==manifest.revisionHash)throw Error('CASE_INTEGRITY_FAILURE');
 const verified=validateCase(saved.value);
 if(!verified.ok||saved.value.caseId!==manifest.caseId||saved.value.revision!==manifest.revision)
  throw Error('CASE_CONTRACT_INVALID');
 if(json(saved.value.scope)!==json(recordScope)||
  saved.value.eventRefs.length!==manifest.events.length||
  saved.value.eventRefs.some((ref,i)=>ref.domain!=='workspace'||ref.recordId!==manifest.events[i].eventId||ref.revision!==1||ref.contentHash!==manifest.events[i].eventHash))
  throw Error('CASE_MANIFEST_INTEGRITY_FAILURE');
 const refs=manifest.externalRefs??[];
 if(!Array.isArray(refs)||refs.length>5||saved.value.observationRefs.length!==refs.length||
  saved.value.observationRefs.some((x,i)=>x.recordRef.domain!=='external'||x.recordRef.recordId!==refs[i]?.sourceId||x.recordRef.revision!==refs[i]?.revision||x.recordRef.contentHash!==refs[i]?.contentHash))throw Error('CASE_DEPENDENCY_INTEGRITY_FAILURE');
 for(const [i,commit] of manifest.commits.entries()){
  const receipt=commit?.receipt;
  if(!HASH.test(commit?.keyHash)||!HASH.test(commit?.requestHash)||receipt?.caseId!==manifest.caseId||receipt.revision!==i+1||
   receipt.ok!==true||receipt.status!=='recorded'||!HASH.test(receipt.revisionHash)||
   (i>0&&(receipt.eventId!==manifest.events[i-1].eventId||receipt.eventHash!==manifest.events[i-1].eventHash)))
   throw Error('CASE_MANIFEST_INTEGRITY_FAILURE');
 }
 if(manifest.commits.at(-1).receipt.revisionHash!==manifest.revisionHash)throw Error('CASE_MANIFEST_INTEGRITY_FAILURE');
 return saved.value;
}

async function dependencies(env,actor,refs=[]){
 if(!refs.length)return [];
 if(!resolveSource)throw Error('SOURCE_DENIED');
 const result=[];for(const ref of refs)result.push(await resolveSource(env,actor,ref));
 await assertSources(result);
 return result;
}
async function assertSources(sources){for(const source of sources)if(source.assertCurrent)await source.assertCurrent();}
async function createRevision(caseRecord,now){
 const without={...caseRecord,history:[]};
 const contentHash=await sha(json(without));
 const withHistory={...caseRecord,history:[...caseRecord.history,{revision:caseRecord.revision,contentHash,recordedAt:now}]};
 const check=validateCase(withHistory);if(!check.ok)throw Error('CASE_CONTRACT_INVALID:'+check.errors.join('|').slice(0,200));
 return withHistory;
}
async function createCase(env,actor,input={}){
 ensureActor(actor,'write');const data=safeCaseInputs(input),b=bucket(env);
 const sources=await dependencies(env,actor,data.sourceRefs??[]);
 const key=keyInput(input.idempotencyKey),hashKey=await sha(actor.userId+':'+key),caseId='case_'+hashKey.slice(0,40);
 const requestHash=await sha(json({op:'create',actor:actor.userId,data}));
 await checkReservation(b,actor,hashKey,requestHash);
 const found=await current(b,caseId),prior=commitFrom(found?.value,hashKey);
 if(prior){
  await loadCase(b,found.value);
  if(found.value.commits.find(x=>x.keyHash===hashKey)?.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
  return finishReceipt(b,await newReservation(b,actor,hashKey,requestHash),prior);
 }
 if(found)throw Error('CASE_ID_CONFLICT');
 const linked=await pinnedAssessment(env,data.assessmentId,data.expectedReportHash);
 await reserveCapacity(b,caseId,hashKey,{create:true});
 const reserve=await newReservation(b,actor,hashKey,requestHash);
 const now=reserve.existing.value.recordedAt;
 const draft={schema:'CHUCK_INTELLIGENCE_CASE/v1',caseId,revision:1,scope:recordScope,
  domain:company?'external':sources.length?'combined':'internal',ownerId:actor.userId,question:data.question,hypothesis:data.hypothesis,
  market:data.market,application:data.application,lifecycle:'investigating',verificationStatus:'unverified',
  processingStatus:'review_required',reviewStatus:'pending',companyRoles:[],evidenceRefs:sources.flatMap(x=>x.source.observations.flatMap(o=>o.evidenceRefs.map(e=>({evidence:e,stance:'context'})))),
  observationRefs:(data.sourceRefs??[]).map(x=>({recordRef:{domain:'external',recordId:x.sourceId,revision:x.revision,contentHash:x.contentHash},stance:'context'})),
  demand:{state:'unknown',evidenceRefs:[]},fit:{state:'unknown',evidenceRefs:[]},accessibility:{state:'unknown',evidenceRefs:[]},
  blockers:[],nextQuestions:[],eventRefs:[],history:[],updatedAt:now};
 const caseRecord=await createRevision(draft,now),revisionHash=await sha(json(caseRecord));
 const revisionKey=prefix(caseId)+'000001-'+revisionHash+'.json';
 const receipt={ok:true,status:'recorded',caseId,revision:1,revisionHash};
 const manifest={schema:'CHUCK_WORKSPACE_CURRENT/v1',caseId,revision:1,revisionHash,revisionKey,
  ...(data.sourceRefs?.length?{externalRefs:data.sourceRefs}:{}),assessmentRef:linked,events:[],commits:[{keyHash:hashKey,requestHash,receipt}]};
 await storeOnce(b,revisionKey,caseRecord);
 if(linked)await pinnedAssessment(env,linked.recordId,linked.contentHash);
 await dependencies(env,actor,data.sourceRefs??[]);
 const published=await b.put(head(caseId),json(manifest),{onlyIf:{etagDoesNotMatch:'*'}});
 if(!published){const latest=await current(b,caseId);const commit=commitFrom(latest?.value,hashKey);
  if(!commit)throw Error('CASE_RACE');return finishReceipt(b,reserve,commit);}
 return finishReceipt(b,reserve,receipt);
}
async function readCase(env,actor,input={}){
 ensureActor(actor,'read');if(!allowed(input,['caseId'])||!CASE.test(input.caseId))throw Error('INVALID_CASE_ID');
 const b=bucket(env),pointer=await current(b,input.caseId);if(!pointer)return {ok:true,status:'not_found'};
 const caseRecord=await loadCase(b,pointer.value);
 let proofs;try{proofs=await dependencies(env,actor,pointer.value.externalRefs??[]);}catch{return {ok:true,status:'stale'};}
 if(pointer.value.assessmentRef){
  try{await pinnedAssessment(env,pointer.value.assessmentRef.recordId,pointer.value.assessmentRef.contentHash);}
  catch{return {ok:true,status:'stale'};}
 }
 try{await assertSources(proofs);}catch{return {ok:true,status:'stale'};}
 return {ok:true,status:'current',caseId:input.caseId,revision:pointer.value.revision,
  revisionHash:pointer.value.revisionHash,case:caseRecord,eventsCount:pointer.value.events.length,
  assessmentRef:pointer.value.assessmentRef??null};
}
async function listCases(env,actor,input={}){
 ensureActor(actor,'read');if(!allowed(input,['cursor']))throw Error('INVALID_LIST_REQUEST');
 if(input.cursor!==undefined&&(typeof input.cursor!=='string'||input.cursor.length>256))throw Error('INVALID_LIST_CURSOR');
 const b=bucket(env),page=await b.list({prefix:HEADS,limit:25,...(input.cursor?{cursor:input.cursor}:{})});
 const items=[],proofs=new Map();
 for(const entry of page.objects||[]){if(!entry.key.endsWith('.json'))throw Error('INVALID_HEAD_KEY');
  const id=entry.key.slice(HEADS.length,-5),p=await current(b,id);if(!p)throw Error('MISSING_HEAD');
  const c=await loadCase(b,p.value);
  try{proofs.set(id,await dependencies(env,actor,p.value.externalRefs??[]));}catch{items.push({caseId:id,status:'stale'});continue;}
  if(p.value.assessmentRef){
   try{await pinnedAssessment(env,p.value.assessmentRef.recordId,p.value.assessmentRef.contentHash);}
   catch{items.push({caseId:id,status:'stale'});continue;}
  }
  items.push({caseId:id,status:'current',question:c.question,reviewStatus:c.reviewStatus,
   lifecycle:c.lifecycle,revision:c.revision,updatedAt:c.updatedAt,assessmentRef:p.value.assessmentRef??null});}
 for(let i=0;i<items.length;i++)if(items[i].status==='current')try{await assertSources(proofs.get(items[i].caseId)??[]);}catch{items[i]={caseId:items[i].caseId,status:'stale'};}
 return {ok:true,status:'current',items,hasMore:!!page.truncated,nextCursor:page.cursor??null};
}
async function mutate(env,actor,input,kind){
 ensureActor(actor,kind==='review'?'review':'write');
 if(!allowed(input,kind==='review'?['caseId','expectedRevision','status','reason','idempotencyKey']:['caseId','expectedRevision','category','code','reason','occurredAt','idempotencyKey'])||!CASE.test(input.caseId))throw Error('INVALID_EVENT_FIELDS');
 revisionInput(input.expectedRevision);const key=keyInput(input.idempotencyKey);
 const payload=kind==='review'?reviewInput(input):eventInput(input);
 const b=bucket(env),hashKey=await sha(actor.userId+':'+key),requestHash=await sha(json({op:kind,actor:actor.userId,caseId:input.caseId,expectedRevision:input.expectedRevision,payload}));
 await checkReservation(b,actor,hashKey,requestHash);
 const currentPtr=await current(b,input.caseId);
 if(!currentPtr)throw Error('CASE_NOT_FOUND');
 await dependencies(env,actor,currentPtr.value.externalRefs??[]);
 const prior=currentPtr.value.commits.find(x=>x.keyHash===hashKey);
 if(prior){
  await loadCase(b,currentPtr.value);
  if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
  return finishReceipt(b,await newReservation(b,actor,hashKey,requestHash),prior.receipt);
 }
 if(currentPtr.value.revision!==input.expectedRevision)throw Error('STALE_REVISION');
 if(currentPtr.value.events.length>=MAX_EVENTS)throw Error('EVENT_LIMIT_REACHED');
 const currentCase=await loadCase(b,currentPtr.value);
 if(currentPtr.value.assessmentRef)await pinnedAssessment(env,currentPtr.value.assessmentRef.recordId,currentPtr.value.assessmentRef.contentHash);
 if(kind!=='review'&&Date.parse(payload.occurredAt)>Date.now())throw Error('FUTURE_EVENT_OCCURRENCE');
 await reserveCapacity(b,input.caseId,hashKey);
 const reserve=await newReservation(b,actor,hashKey,requestHash);
 const now=reserve.existing.value.recordedAt,eventId='event_'+hashKey.slice(0,40);
 const previousRef={domain:'workspace',recordId:input.caseId,revision:currentCase.revision,contentHash:currentPtr.value.revisionHash};
 const event=kind==='review'?{schema:'CHUCK_CASE_REVIEW/v1',eventId,category:'review',caseRef:previousRef,
  status:payload.status,reason:payload.reason,actor:{subjectId:actor.userId,identityProvider:'cloudflare_access'},
  recordedAt:now,verificationStatus:'unverified',idempotencyKey:key}:
  makeEvent(input,{actor,caseRef:previousRef,assessmentRef:currentPtr.value.assessmentRef,eventId,recordedAt:now});
 const eventHash=await sha(json(event)),eventKey=ROOT+'events/'+input.caseId+'/'+eventId+'-'+eventHash+'.json';
 const nextRev=currentCase.revision+1;
 const base={...currentCase,revision:nextRev,updatedAt:now,
  lifecycle:kind!=='review'&&payload.category==='decision'?
   ({advance:'advanced',disqualify:'disqualified',close:'closed',reopen:'investigating',defer:'investigating'}[payload.code]):
   kind!=='review'&&payload.category==='action'&&payload.code==='contacted'&&currentCase.lifecycle==='investigating'?'contacted':currentCase.lifecycle,
  reviewStatus:kind==='review'?payload.status:'pending',
  eventRefs:[...currentCase.eventRefs,{domain:'workspace',recordId:eventId,revision:1,contentHash:eventHash}]};
 const nextCase=await createRevision({...base,history:currentCase.history},now),revisionHash=await sha(json(nextCase)),revisionKey=prefix(input.caseId)+String(nextRev).padStart(6,'0')+'-'+revisionHash+'.json';
 const receipt={ok:true,status:'recorded',caseId:input.caseId,revision:nextRev,revisionHash,eventId,eventHash,category:kind==='review'?'review':payload.category,verificationStatus:'unverified'};
 const pointer={...currentPtr.value,revision:nextRev,revisionKey,revisionHash,
  events:[...currentPtr.value.events,{eventKey,eventHash,eventId,category:receipt.category}],
  commits:[...currentPtr.value.commits,{keyHash:hashKey,requestHash,receipt}]};
 // Preparing both immutable objects before publishing the current pointer:
 // failed preparation is an orphan, not a visible accepted event.
 await storeOnce(b,eventKey,event);
 await storeOnce(b,revisionKey,nextCase);
 if(currentPtr.value.assessmentRef)await pinnedAssessment(env,currentPtr.value.assessmentRef.recordId,currentPtr.value.assessmentRef.contentHash);
 await dependencies(env,actor,currentPtr.value.externalRefs??[]);
 if(beforeCommit)await beforeCommit();
 const published=await b.put(head(input.caseId),json(pointer),{onlyIf:{etagMatches:currentPtr.etag}});
 if(!published){const actual=await current(b,input.caseId);const previous=actual?.value.commits.find(x=>x.keyHash===hashKey);
  if(previous&&previous.requestHash===requestHash)return finishReceipt(b,reserve,previous.receipt);
  throw Error('STALE_REVISION');}
 return finishReceipt(b,reserve,receipt);
}
const appendCaseEvent=(env,actor,input)=>mutate(env,actor,input,'event');
const recordCaseReview=(env,actor,input)=>mutate(env,actor,input,'review');
async function listCaseEvents(env,actor,input={}){
 ensureActor(actor,'read');if(!allowed(input,['caseId','offset'])||!CASE.test(input.caseId))throw Error('INVALID_EVENT_LIST');
 const offset=input.offset??0;if(!Number.isSafeInteger(offset)||offset<0||offset>MAX_EVENTS||offset%10!==0)throw Error('INVALID_EVENT_CURSOR');
 const b=bucket(env),headObj=await current(b,input.caseId);if(!headObj)return {ok:true,status:'not_found'};
 await loadCase(b,headObj.value);
 let proofs;try{proofs=await dependencies(env,actor,headObj.value.externalRefs??[]);}catch{return {ok:true,status:'stale'};}
 if(headObj.value.assessmentRef){
  try{await pinnedAssessment(env,headObj.value.assessmentRef.recordId,headObj.value.assessmentRef.contentHash);}
  catch{return {ok:true,status:'stale'};}
 }
 const list=headObj.value.events.slice(offset,offset+10),events=[];
 for(const [index,item] of list.entries()){
  const saved=await readObj(b,item.eventKey),event=saved?.value,revision=offset+index+1;
  if(!saved||await sha(json(event))!==item.eventHash||event.eventId!==item.eventId||event.category!==item.category||
   event.caseRef?.recordId!==input.caseId||event.caseRef?.domain!=='workspace'||event.caseRef?.revision!==revision||
   event.caseRef?.contentHash!==headObj.value.commits[revision-1].receipt.revisionHash||
   event.verificationStatus!=='unverified'||!SUBJECT.test(event.actor?.subjectId)||event.actor.identityProvider!=='cloudflare_access'||
   (event.category==='review'?(!['in_review','approved','rejected'].includes(event.status)||!reviewInput({status:event.status,reason:event.reason})):
     !validateEvent(event).ok))throw Error('EVENT_INTEGRITY_FAILURE');
  events.push(event);
 }
 try{await assertSources(proofs);}catch{return {ok:true,status:'stale'};}
 return {ok:true,status:'current',caseId:input.caseId,revision:headObj.value.revision,
  total:headObj.value.events.length,offset,hasMore:offset+10<headObj.value.events.length,
  nextOffset:offset+10<headObj.value.events.length?offset+10:null,events};
}

return {createCase,readCase,listCases,appendCaseEvent,recordCaseReview,listCaseEvents};
}
// Existing MI06 exports retain their exact Bremer-only authorization and namespace.
export const {createCase,readCase,listCases,appendCaseEvent,recordCaseReview,listCaseEvents}=createWorkspaceCaseService();
