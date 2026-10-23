/** MI-05 private, pinned evidence pagination. No collection or processing on reads. */
import {intelDb} from './store.js';
import {assembleArchivedBremerInput} from './processedIntelligence.js';
import {validateIntelligence} from '../../../../shared/intelligence-contract/v1/index.mjs';
const ID=/^cb_[0-9a-f]{40}$/;
const HASH=/^[0-9a-f]{64}$/;
const UNIT=/^[0-9]{10,16}\.[0-9]{1,9}$/;
const CHANNEL='C0BMTE5G97D';
const KINDS=new Set(['messages','observations','cases','actions','entities']);
const fail=code=>{throw Error('LYNX_MI_05_'+code)};
const keys=(value,allowed)=>{
 if(!value||typeof value!=='object'||Array.isArray(value)||
 Object.keys(value).some(key=>!allowed.includes(key)))fail('FIELDS');
};
const offset=(value,max)=>{
 if(!Number.isSafeInteger(value)||value<0||value>max)fail('OFFSET');
 return value;
};
export function evidenceWindow(text,startOffset=0){
 if(typeof text!=='string')fail('TEXT');
 const start=offset(startOffset,Math.max(0,text.length));
 // A page starts at the origin or the prior server-issued chunk boundary.
 if(start%8192!==0)fail('OFFSET');
 const end=Math.min(text.length,start+8192);
 return {startOffset:start,endOffset:end,totalChars:text.length,text:text.slice(start,end),
  hasMore:end<text.length,nextOffset:end<text.length?end:null};
}
export function pageCollection(items,start=0,size=25){
 if(!Array.isArray(items)||!Number.isSafeInteger(size)||size<1||size>25)fail('PAGE');
 const from=offset(start,1000000);
 const result=items.slice(from,from+size);
 return {offset:from,totalItems:items.length,items:result,
  hasMore:from+result.length<items.length,
  nextOffset:from+result.length<items.length?from+result.length:null};
}
async function authorized(env,input,allowed){
 keys(input,allowed);
 if(!ID.test(input.meetingId)||!HASH.test(input.sourceHash)||
 !Number.isSafeInteger(input.sourceVersion)||input.sourceVersion<1)fail('SOURCE_REF');
 const sql="SELECT id,title,root_ts,workspace_id,channel_id,thread_hash,source_version FROM intel_cb_meetings WHERE id=? AND client_id='bremer' AND channel_id=? AND completeness='complete'";
 const meeting=await intelDb(env).prepare(sql).bind(input.meetingId,CHANNEL).first();
 if(!meeting)return {status:'not_found'};
 if(meeting.thread_hash!==input.sourceHash||meeting.source_version!==input.sourceVersion)return {status:'stale'};
 const {input:archived}=await assembleArchivedBremerInput(env,{
  workspaceId:meeting.workspace_id,channelId:meeting.channel_id,rootTs:meeting.root_ts,
  expectedHash:meeting.thread_hash});
 // Read again to catch an edit while the R2 archive was assembled.
 const latest=await intelDb(env).prepare(sql).bind(input.meetingId,CHANNEL).first();
 if(!latest||latest.thread_hash!==meeting.thread_hash||
 latest.source_version!==meeting.source_version)return {status:'stale'};
 return {status:'current',meeting,archived};
}
async function intelligence(env,context){
 const entry=await env?.CHUCK_CB_ARCHIVE?.get('intelligence/v1/bremer/'+context.meeting.id+'/intelligence.json');
 if(!entry)return {status:'not_processed'};
 const doc=await entry.json();
 if(!validateIntelligence(doc).ok)fail('INVALID_INTELLIGENCE');
 if(doc.scope.client_id!=='bremer'||doc.scope.visibility!=='client_private'||
 doc.source.record_id!==context.meeting.id||
 doc.source.source_hash!==context.meeting.thread_hash||
 doc.source.source_version!==context.meeting.source_version)return {status:'stale'};
 return {status:'current',doc};
}
export async function readBremerMeetingItems(env,input={}){
 const context=await authorized(env,input,['meetingId','sourceHash','sourceVersion','kind','offset']);
 if(context.status!=='current')return {ok:true,status:context.status};
 if(!KINDS.has(input.kind))fail('KIND');
 const start=offset(input.offset??0,1000000);
 let items,coverage=null;
 if(input.kind==='messages'){
  items=context.archived.source.units.map(u=>({
   unitId:u.unitId,version:u.version,contentHash:u.contentHash,
   kind:u.unitId===context.meeting.root_ts?'meeting_header':'circleback_note',
   totalChars:u.text.length,sourceUrl:'https://slack.com/archives/'+CHANNEL+'/p'+u.unitId.replace('.','')+
   '?thread_ts='+encodeURIComponent(context.meeting.root_ts)
  }));
 }else{
  const intel=await intelligence(env,context);
  if(intel.status!=='current')return {ok:true,status:intel.status};
  const doc=intel.doc,lookup={observations:doc.observations,cases:doc.business_cases,
   actions:doc.actions,entities:doc.entities};
  const source=lookup[input.kind];
  const evidence=new Map(doc.evidence.map(x=>[x.id,x]));
  const units=new Map(context.archived.source.units.map(x=>[x.unitId,x]));
  const excerpt=ids=>{
   for(const id of ids||[]){
    const pointer=evidence.get(id),unit=units.get(pointer?.unit_id);
    if(unit&&pointer&&unit.version===pointer.unit_version&&
      Number.isSafeInteger(pointer.start_offset)&&Number.isSafeInteger(pointer.end_offset)&&
      pointer.start_offset>=0&&pointer.end_offset<=unit.text.length&&
      pointer.end_offset>pointer.start_offset)
     return {unitId:unit.unitId,startOffset:pointer.start_offset,endOffset:pointer.end_offset,
      text:unit.text.slice(pointer.start_offset,Math.min(pointer.end_offset,pointer.start_offset+480)),
      clipped:pointer.end_offset-pointer.start_offset>480,lineNumber:pointer.line_number};
   }
   return null;
  };
  items=source.map(x=>input.kind==='observations'?{
   id:x.id,predicate:x.predicate,kind:x.assertion_kind,modality:x.modality,
   verification:x.verification,polarity:x.polarity,lifecycle:x.lifecycle,
   reviewStatus:x.review_status,value:x.value,evidence:excerpt(x.evidence_ids)
  }:input.kind==='cases'?{id:x.id,title:x.title,fit:x.fit,evidence:excerpt(x.evidence_ids)}
   :input.kind==='actions'?{id:x.id,text:x.description,status:x.status,evidence:excerpt(x.evidence_ids)}
   :{id:x.id,name:x.name,kind:x.kind});
  coverage=doc.processing.coverage;
 }
 // Prevent a cross-revision mix if source state changed during intelligence read.
 const current=await intelDb(env).prepare("SELECT thread_hash,source_version FROM intel_cb_meetings WHERE id=? AND client_id='bremer'").bind(input.meetingId).first();
 if(!current||current.thread_hash!==input.sourceHash||current.source_version!==input.sourceVersion)
  return {ok:true,status:'stale'};
 return {ok:true,status:'current',clientId:'bremer',meetingId:input.meetingId,
  sourceHash:input.sourceHash,sourceVersion:input.sourceVersion,kind:input.kind,
  coverage,...pageCollection(items,start)};
}
export async function readBremerEvidencePage(env,input={}){
 const context=await authorized(env,input,['meetingId','sourceHash','sourceVersion','unitId','offset']);
 if(context.status!=='current')return {ok:true,status:context.status};
 if(!UNIT.test(input.unitId))fail('UNIT');
 const unit=context.archived.source.units.find(x=>x.unitId===input.unitId);
 if(!unit)return {ok:true,status:'not_found'};
 const part=evidenceWindow(unit.text,input.offset??0);
 return {ok:true,status:'current',clientId:'bremer',meetingId:input.meetingId,
  sourceHash:input.sourceHash,sourceVersion:input.sourceVersion,
  unitId:unit.unitId,unitVersion:unit.version,contentHash:unit.contentHash,...part};
}
