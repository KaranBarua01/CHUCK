/** MI09C-2 dependency invalidation over signed MI08 pins; never projects evidence text. */
import {assessmentOperation} from './assessmentWorkspace.js';
import {listRecords} from './assessmentStore.js';

export async function discoverInvalidatedCases(env,actor,input,options={}){
 const {scope,sources,graphChanged}=input??{};if(!scope||!Array.isArray(sources)||sources.length<1||sources.length>5||typeof graphChanged!=='boolean')throw Error('INVALID_MI09C2_INVALIDATION');
 const sourceIds=new Set(sources.map(x=>x?.sourceId));if(sourceIds.size!==sources.length||[...sourceIds].some(x=>!/^cb_[a-f0-9]{40}$/.test(x)))throw Error('INVALID_MI09C2_INVALIDATION');
 const listCases=options.listCases??((e,a,body)=>assessmentOperation('cases',e,a,{scope,...body})),readCase=options.readCase??((e,a,body)=>assessmentOperation('case',e,a,{scope,...body})),listAssessments=options.listAssessments??((e)=>listRecords(e,scope,'assessments'));
 const cases=[];let cursor;
 for(let pageNo=0;pageNo<3;pageNo++){
  const page=await listCases(env,actor,cursor?{cursor}:{});if(page?.status!=='current'||!Array.isArray(page.items))throw Error('CASE_DIRECTORY_UNAVAILABLE');cases.push(...page.items);if(cases.length>50)throw Error('MI09C2_CASE_LIMIT');if(!page.hasMore){cursor=null;break;}cursor=page.nextCursor;if(!cursor||pageNo===2)throw Error('MI09C2_CASE_LIMIT');
 }
 const records=await listAssessments(env,scope),latest=new Map();
 for(const saved of records){const id=saved?.envelope?.caseId,prior=latest.get(id),recordedAt=String(saved?.envelope?.recordedAt??''),priorAt=String(prior?.envelope?.recordedAt??''),assessmentId=String(saved?.envelope?.result?.assessment?.assessmentId??''),priorAssessmentId=String(prior?.envelope?.result?.assessment?.assessmentId??'');if(/^case_[a-f0-9]{40}$/.test(String(id))&&(!prior||recordedAt>priorAt||recordedAt===priorAt&&assessmentId>priorAssessmentId))latest.set(id,saved);}
 const affected=[];
 for(const item of cases){if(item?.status!=='current'||!/^case_[a-f0-9]{40}$/.test(String(item.caseId)))continue;const current=await readCase(env,actor,{caseId:item.caseId});if(current?.status!=='current')continue;
  const assessment=latest.get(item.caseId),assessmentSources=assessment?.envelope?.pins?.sources??[],caseSources=current.case?.observationRefs?.map(x=>x?.recordRef)??[],depends=[...assessmentSources,...caseSources].some(ref=>sourceIds.has(ref?.recordId));if(!depends)continue;
  const assessmentId=assessment?.envelope?.result?.assessment?.assessmentId??null,assessmentHash=assessment?.envelope?.result?.assessmentHash??null,profileId=assessment?.envelope?.pins?.capability?.id??null;
  affected.push({caseId:item.caseId,revision:current.revision,revisionHash:current.revisionHash,profileId,previousAssessmentId:assessmentId,previousAssessmentHash:assessmentHash,reasonCodes:['source_revision_changed',...(graphChanged?['connected_graph_changed']:[])]});
 }
 return affected.sort((a,b)=>a.caseId.localeCompare(b.caseId));
}
