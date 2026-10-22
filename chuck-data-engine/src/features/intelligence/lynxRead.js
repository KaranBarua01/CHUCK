/**
 * LYNX_MI_01 — strictly read-only, private Bremer meeting intelligence.
 *
 * The LYNX Worker verifies Access and allowlists individuals before calling
 * this distinct binding with its OWN read-only token (not the admin token).
 * Authority: archived Circleback R2 + D1 + validated derived intelligence.
 * No live Slack fetch, generation, mutations, or AI on any read.
 */
import {intelDb} from './store.js';
import {assembleArchivedBremerInput} from './processedIntelligence.js';
import {validateIntelligence} from '../../../../shared/intelligence-contract/v1/index.mjs';
import {readConnectedIntelligence} from './connectedIntelligence.js';
import {readStrategyMemory} from './strategyMemory.js';

const MEETING=/^cb_[a-f0-9]{40}$/;
const ASSESSMENT=/^asm_[a-f0-9]{40}$/;
const HASH=/^[a-f0-9]{64}$/;
const PAGE=10,MAX_PAGE=99,MAX_MESSAGE_CHARS=16000;
const CHANNEL='C0BMTE5G97D';
const fail=code=>{throw Error('LYNX_BREMER_READ_'+code);};
const empty={status:'not_processed',observations:[],cases:[],actions:[],entities:[],coverage:null};
const sql="SELECT id,title,meeting_type,root_ts,workspace_id,channel_id,source_url,"+
 " thread_hash,source_version,message_count,completeness,collected_at"+
 " FROM intel_cb_meetings WHERE id=? AND client_id='bremer'"+
 " AND channel_id=? AND completeness='complete'";
function validateFields(input,fields){
 if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).some(k=>!fields.includes(k)))
  fail('INVALID_REQUEST_FIELDS');
}
function asPage(input){
 if(input===undefined)return 0;
 if(!Number.isSafeInteger(input)||input<0||input>MAX_PAGE)fail('INVALID_PAGE');
 return input;
}
async function row(env,id){
 if(!MEETING.test(String(id||'')))fail('INVALID_MEETING_ID');
 const item=await intelDb(env).prepare(sql).bind(id,CHANNEL).first();
 if(!item||!HASH.test(String(item.thread_hash||''))||
  !Number.isSafeInteger(item.source_version)||item.source_version<1)
  return null;
 return item;
}
async function detailIntelligence(env,meeting,input){
 const b=env?.CHUCK_CB_ARCHIVE;
 if(!b?.get)fail('PRIVATE_ARCHIVE_UNAVAILABLE');
 const key='intelligence/v1/bremer/'+meeting.id+'/intelligence.json';
 const entry=await b.get(key);
 if(!entry)return empty;
 let doc;
 try{doc=await entry.json();}catch{fail('INTELLIGENCE_CORRUPT');}
 const result=validateIntelligence(doc);
 if(!result.ok)fail('INTELLIGENCE_CONTRACT_INVALID');
 if(doc.scope.client_id!=='bremer'||doc.scope.visibility!=='client_private'||
  doc.source.record_id!==meeting.id||doc.source.source_hash!==meeting.thread_hash||
  doc.source.source_version!==meeting.source_version)
  return {status:'stale',observations:[],cases:[],actions:[],entities:[],coverage:null};
 const evidenceIndex=new Map(doc.evidence.map(e=>[e.id,e]));
 const units=new Map(input.source.units.map(u=>[u.unitId,u]));
 function excerpt(ids){
  for(const id of ids||[]){
   const pointer=evidenceIndex.get(id);
   if(!pointer)continue;
   const unit=units.get(pointer.unit_id);
   if(!unit||unit.version!==pointer.unit_version||
    pointer.start_offset<0||pointer.end_offset>unit.text.length||
    pointer.start_offset>=pointer.end_offset)continue;
   const text=unit.text.slice(pointer.start_offset,pointer.end_offset).trim();
   if(text)return {text:text.slice(0,480),unitId:pointer.unit_id,
    lineNumber:pointer.line_number};
  }
  return null;
 }
 return {
  status:'current',
  observations:doc.observations.slice(0,60).map(o=>({
   id:o.id,predicate:o.predicate,kind:o.assertion_kind,
   modality:o.modality,verification:o.verification,
   polarity:o.polarity,lifecycle:o.lifecycle,reviewStatus:o.review_status,
   value:o.value,evidence:excerpt(o.evidence_ids)
  })),
  cases:doc.business_cases.slice(0,35).map(c=>({
   id:c.id,title:c.title,fit:c.fit,evidence:excerpt(c.evidence_ids)
  })),
  actions:doc.actions.slice(0,35).map(a=>({
   id:a.id,text:a.description,status:a.status,evidence:excerpt(a.evidence_ids)
  })),
  entities:doc.entities.slice(0,45).map(e=>({id:e.id,name:e.name,kind:e.kind})),
  coverage:doc.processing.coverage,
  truncated:{
   observations:doc.observations.length>60,
   cases:doc.business_cases.length>35,
   actions:doc.actions.length>35,
   entities:doc.entities.length>45
  }
 };
}
export async function listBremerMeetings(env,input={}){
 validateFields(input,['offset']);
 const offset=input.offset??0;
 if(!Number.isSafeInteger(offset)||offset<0||offset>500||offset%25!==0)
  fail('INVALID_OFFSET');
 const query="SELECT id,title,meeting_type,root_ts,thread_hash,source_version,"+
  " message_count,collected_at FROM intel_cb_meetings WHERE client_id='bremer'"+
  " AND channel_id=? AND completeness='complete'"+
  " AND length(thread_hash)=64 ORDER BY collected_at DESC,id ASC LIMIT 26 OFFSET ?";
 const response=await intelDb(env).prepare(query).bind(CHANNEL,offset).all();
 const selected=(response.results||[]).slice(0,25);
 return {ok:true,status:'archived',clientId:'bremer',offset,
  hasMore:(response.results||[]).length>25,
  meetings:selected.map(r=>({
   id:r.id,title:r.title,meetingType:r.meeting_type,
   date:new Date(Number(r.root_ts.split('.')[0])*1000).toISOString().slice(0,10),
   collectedAt:r.collected_at,messageCount:r.message_count,
   sourceHash:r.thread_hash,sourceVersion:r.source_version
  }))};
}
export async function readBremerMeeting(env,input={}){
 validateFields(input,['meetingId','page']);
 const meeting=await row(env,input.meetingId);
 if(!meeting)return {ok:true,status:'not_found'};
 const page=asPage(input.page);
 // Full D1+R2 source validation: exact message hashes, client first-slot
 // eligibility and current original archive thread fingerprint.
 const {input:archived}=await assembleArchivedBremerInput(env,{
  workspaceId:meeting.workspace_id,channelId:meeting.channel_id,
  rootTs:meeting.root_ts,expectedHash:meeting.thread_hash
 });
 const units=archived.source.units,start=page*PAGE;
 const messages=units.slice(start,start+PAGE).map(u=>({
  unitId:u.unitId,version:u.version,contentHash:u.contentHash,
  kind:u.unitId===meeting.root_ts?'meeting_header':'circleback_note',
  text:u.text.slice(0,MAX_MESSAGE_CHARS),
  truncated:u.text.length>MAX_MESSAGE_CHARS,
  sourceUrl:'https://slack.com/archives/'+CHANNEL+'/p'+u.unitId.replace('.','')+
   '?thread_ts='+encodeURIComponent(meeting.root_ts)
 }));
 const intelligence=await detailIntelligence(env,meeting,archived);
 const latest=await row(env,meeting.id);
 if(!latest||latest.thread_hash!==meeting.thread_hash||
  latest.source_version!==meeting.source_version)fail('SOURCE_CHANGED_DURING_READ');
 return {ok:true,status:'current',clientId:'bremer',
  meeting:{id:meeting.id,title:meeting.title,meetingType:meeting.meeting_type,
   date:new Date(Number(meeting.root_ts.split('.')[0])*1000).toISOString().slice(0,10),
   sourceVersion:meeting.source_version,sourceHash:meeting.thread_hash,
   sourceUrl:meeting.source_url,messageCount:units.length},
  page,hasMore:start+PAGE<units.length,totalMessages:units.length,messages,
  intelligence};
}
export async function readBremerConnected(env,input={}){
 validateFields(input,[]);
 const data=await readConnectedIntelligence(env);
 return {ok:true,status:data.status,graphHash:data.graphHash??null,
  sourceCount:data.sourceCount??0,coverage:data.coverage??null,
  processingStatus:data.processingStatus??null};
}
export async function listBremerStrategicAssessments(env,input={}){
 validateFields(input,[]);
 if(String(env.CHUCK_STRATEGY_PILOT_ENABLED||'').toLowerCase()!=='true')
  return {ok:true,status:'pilot_disabled',items:[]};
 const result=await readStrategyMemory(env,{});
 if(result.status!=='current')return {ok:true,status:result.status,items:[]};
 return {ok:true,status:'current',graphHash:result.graphHash,
  reportHash:result.reportHash,rulebookVersion:result.rulebookVersion,
  assessmentCount:result.assessmentCount,truncated:result.truncated,
  items:(result.items||[]).map(x=>({...x}))};
}
export async function readBremerStrategicAssessment(env,input={}){
 validateFields(input,['assessmentId']);
 if(!ASSESSMENT.test(String(input.assessmentId||'')))fail('INVALID_ASSESSMENT_ID');
 if(String(env.CHUCK_STRATEGY_PILOT_ENABLED||'').toLowerCase()!=='true')
  return {ok:true,status:'pilot_disabled'};
 const result=await readStrategyMemory(env,{assessmentId:input.assessmentId});
 if(result.status!=='current')return {ok:true,status:result.status};
 const a=result.assessment;
 return {ok:true,status:'current',graphHash:result.graphHash,
  reportHash:result.reportHash,assessment:{
   id:a.id,title:a.title,summary:a.summary,kind:a.kind,status:a.status,
   approval:a.approval,priority:a.priority,caseIds:a.case_ids,
   reviewIds:a.review_ids,warnings:a.warnings,
   dependencies:a.dependencies,nextAction:a.next_action,
   evidence:a.evidence,identity:a.identity,ruleId:a.rule_id,
   ruleVersion:a.rule_version,ruleResults:a.rule_results,
   grouping:a.grouping
  },review:result.review};
}
const ROUTES=Object.freeze({
 '/v1/lynx/bremer/meetings':listBremerMeetings,
 '/v1/lynx/bremer/meeting':readBremerMeeting,
 '/v1/lynx/bremer/connected':readBremerConnected,
 '/v1/lynx/bremer/assessments':listBremerStrategicAssessments,
 '/v1/lynx/bremer/assessment':readBremerStrategicAssessment
});
function tokenMatch(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||
   b.length<32||a.length>256||b.length>256)return false;
 const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b);
 let diff=x.length^y.length;
 for(let i=0;i<Math.max(x.length,y.length);i++)diff|=(x[i]||0)^(y[i]||0);
 return diff===0;
}
const HEADERS={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
 'Content-Type':'application/json; charset=utf-8'};
function json(result,status){return Response.json(result,{status,headers:HEADERS});}
export async function serveLynxBremerRead(request,env){
 const path=new URL(request.url).pathname,fn=ROUTES[path];
 if(!fn)return json({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
 if(String(env?.CHUCK_LYNX_READ_ENABLED||'').toLowerCase()!=='true'||
   !tokenMatch(request.headers.get('x-chuck-lynx-read-token'),
    env.CHUCK_LYNX_READ_TOKEN))return json({ok:false,error:'Not found'},404);
 let data;
 try{
  const raw=await request.text();
  if(raw.length>2048)return json({ok:false,error:'Request too large'},413);
  data=JSON.parse(raw);
  validateFields(data,path.endsWith('/meeting')?['meetingId','page']:
   path.endsWith('/meetings')?['offset']:
   path.endsWith('/assessment')?['assessmentId']:[]);
 }catch{return json({ok:false,error:'Invalid request'},400);}
 try{return json(await fn(env,data),200);}
 catch{
  return json({ok:false,status:'unavailable',error:'Private intelligence unavailable'},503);
 }
}
