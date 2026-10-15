// BUILD_10X: offline historical disagreements, without source approval.
// Recomputes the accepted 10K/10L/10W gates from ORIGINAL INPUTS.
// Never requests publishers, authorizes rights, writes D1 or calls models.
import {assessOfflineEvidenceQuality} from './offlineEvidenceQuality.js';
import {prepareOfflineEvidenceGapQueue} from './offlineEvidenceGapQueue.js';
import {compareOfflineQcewCohorts} from './offlineQcewCohortComparison.js';

export const HISTORICAL_GAPS_MODE='chmi-offline-historical-disagreements-v1';
export const HISTORICAL_GAPS_STATUS='UNVERIFIED_HUMAN_RESEARCH_ONLY';
export const HISTORICAL_GAPS_MAX_FLAGS=80;
const INDICATORS=Object.freeze({
 qcew_employment:Object.freeze({metric:'annualAverageEmployment',unit:'persons'}),
 qcew_establishments:Object.freeze({metric:'annualAverageEstablishments',unit:'establishments'}),
 qcew_annual_wages:Object.freeze({metric:'totalAnnualWagesUsd',unit:'usd'}),
});
// There is no USD/week unit in 10K: never silently match weekly wages.
const TOP=['evidenceInput','cohortInput'];
const APPROVAL_FLAGS=['sourceIdentityVerified','independentCorroborationEstablished',
 'marketDirectionEstablished','marketGrowthEstablished','publicationEligible',
 'sourceCollectionEnabled','productionReady'];
function exact(x,keys,label){
 if(!x||typeof x!=='object'||Array.isArray(x)||
  Object.keys(x).length!==keys.length||
  Object.keys(x).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(x,k)))
  throw new TypeError('Invalid '+label+' fields');
}
function numberText(x){
 if(typeof x!=='string'||!/^(?:0|[1-9]\d{0,13})(?:\.\d{1,4})?$/.test(x))
  throw new TypeError('Invalid bounded 10K number');
 if(!x.includes('.'))return x;
 const [whole,decimal]=x.split('.');
 const part=decimal.replace(/0+$/,'');
 return part?whole+'.'+part:whole;
}
function scopeKey(x){
 return JSON.stringify([x.signalType,x.indicatorId,x.unit,x.geography,
  x.referenceYear,x.naicsVintage,x.naicsCode,x.methodologyId]);
}
function declaredValueDisagreements(quality){
 const grouped=new Map();
 for(const x of quality.annotations){
  if(x.valueStatus!=='reported'||x.value===null||x.unit==='qualitative')continue;
  const key=scopeKey(x);
  if(!grouped.has(key))grouped.set(key,[]);
  grouped.get(key).push(x);
 }
 const out=[];
 for(const [key,notes] of grouped){
  if(notes.length<2)continue;
  const roots=new Map();
  for(const note of notes){
   if(!roots.has(note.rootDocumentId))roots.set(note.rootDocumentId,new Set());
   roots.get(note.rootDocumentId).add(numberText(note.value));
  }
  const values=[...new Set([...roots.values()].flatMap(set=>[...set]))].sort();
  if(values.length<2)continue;
  const within=[...roots.values()].some(set=>set.size>1);
  const across=roots.size>1&&[...roots.entries()].some(([id,set])=>
   [...roots.entries()].some(([other,rest])=>id!==other&&
    [...set].some(val=>!rest.has(val))));
  for(const [kind,detected] of [
   ['ONE_REPORTED_ORIGINAL_HAS_INCONSISTENT_NOTES',within],
   ['DIFFERENT_REPORTED_ORIGINALS_HAVE_UNEQUAL_NUMBERS',across],
  ]){
   if(detected)out.push(Object.freeze({
    kind,scopeKey:key,reportedRoots:roots.size,
    textValues:Object.freeze(values),
    operatorSourceIds:Object.freeze([...new Set(notes.map(n=>n.sourceId))].sort()),
    exactPeriodConfirmed:false,independentOriginsConfirmed:false,
    realContradictionEstablished:false,
   }));
  }
 }
 return Object.freeze(out.sort((a,b)=>a.scopeKey.localeCompare(b.scopeKey)||
  a.kind.localeCompare(b.kind)));
}
function cohortFlags(report){
 const out=[];
 for(const row of report.rows){
  const add=(metric,code)=>out.push(Object.freeze({
   area:row.geographyCode,naics:row.naics,metric,code,
   evidenceAuthenticated:false,marketConflictEstablished:false,
  }));
  if(!row.scopePresentBothYears)add('all','COHORT_YEAR_ABSENT_NOT_ZERO');
  for(const [metric,v] of Object.entries(row.metrics)){
   if(v.status==='SUPPRESSED_OR_MISSING')
    add(metric,'SUPPRESSED_OR_MISSING_NOT_ZERO');
   if(v.status==='ZERO_BASELINE_PERCENT_UNDEFINED')
    add(metric,'ZERO_DENOMINATOR_RATE_UNDEFINED');
  }
  const est=row.metrics.annualAverageEstablishments;
  const emp=row.metrics.annualAverageEmployment;
  if(est.status==='LOCAL_DESCRIPTIVE_ARITHMETIC_ONLY'&&
   emp.status==='LOCAL_DESCRIPTIVE_ARITHMETIC_ONLY'&&
   BigInt(est.difference)*BigInt(emp.difference)<0n)
   add('establishments_vs_employment','DIFFERENT_METRIC_DIRECTIONS_NOT_TRUE_CONTRADICTION');
 }
 return out.sort((a,b)=>a.area.localeCompare(b.area)||
  a.naics.localeCompare(b.naics)||a.metric.localeCompare(b.metric)||
  a.code.localeCompare(b.code));
}
function checkNote(x,cohort,byArea){
 const state={sourceId:x.sourceId,operatorOriginal:x.rootDocumentId,
  indicatorId:x.indicatorId,geography:x.geography,
  referenceYear:x.referenceYear,naicsCode:x.naicsCode,
  operatorValue:x.value,localExtractValue:null,
  publisherBytesAuthenticated:false,independentAgreementVerified:false};
 const marked=(code,value=null)=>Object.freeze({...state,status:code,
  localExtractValue:value});
 if(x.methodologyId!=='qcew_annual')return marked('DIFFERENT_METHODOLOGY');
 const spec=INDICATORS[x.indicatorId];
 if(!spec)return marked('INDICATOR_UNMAPPED');
 if(x.unit!==spec.unit)return marked('UNIT_MISMATCH');
 if(x.naicsVintage!==cohort.declaredNaicsVintage)
  return marked('NAICS_VINTAGE_MISMATCH');
 const yearIndex=cohort.referenceYears.indexOf(x.referenceYear);
 if(yearIndex<0)return marked('REFERENCE_YEAR_MISMATCH');
 if(!cohort.naicsCodes.includes(x.naicsCode))
  return marked('INDUSTRY_OUTSIDE_REQUEST');
 // State 39000 <=> label 39 (or US000 <=> US) for candidate
 // scope matching only: never an independently verified QCEW/10K join.
 const area=x.geography==='US'?'US000':x.geography+'000';
 const row=byArea.get(area+'|'+x.naicsCode);
 if(!row)return marked('AREA_IN_EXTRACT_NOT_FOUND');
 if(!row.scopePresentBothYears)return marked('YEAR_COHORT_ABSENT');
 const v=row.metrics[spec.metric];
 const local=yearIndex===0?v.baseline:v.candidate;
 if(local===null)return marked('EXTRACT_VALUE_SUPPRESSED_OR_MISSING');
 if(x.valueStatus!=='reported'||x.value===null)
  return marked('OPERATOR_NOTE_WITHHELD_OR_MISSING',local);
 return marked(numberText(x.value)===local?
  'SAME_UNVERIFIED_OPERATOR_TEXT':'DIFFERENT_UNVERIFIED_OPERATOR_TEXT',local);
}
function qcewNoteChecks(quality,cohort){
 const byArea=new Map(cohort.rows.map(x=>[x.geographyCode+'|'+x.naics,x]));
 return Object.freeze(quality.annotations.filter(x=>
  x.indicatorId.startsWith('qcew_')||x.methodologyId==='qcew_annual')
  .map(x=>checkNote(x,cohort,byArea))
  .sort((a,b)=>a.sourceId.localeCompare(b.sourceId)));
}
export function assessOfflineHistoricalDisagreements(input){
 exact(input,TOP,'historical disagreement request');
 const quality=assessOfflineEvidenceQuality(input.evidenceInput);
 const gap=prepareOfflineEvidenceGapQueue(input.evidenceInput);
 const cohort=compareOfflineQcewCohorts(input.cohortInput);
 if(quality.asOf!==cohort.asOf)
  throw new TypeError('Evidence and QCEW snapshots must use same UTC timestamp');
 const contradictions=declaredValueDisagreements(quality);
 const flags=cohortFlags(cohort);
 const notes=qcewNoteChecks(quality,cohort);
 const omitted=Math.max(0,flags.length-HISTORICAL_GAPS_MAX_FLAGS);
 const findings=[...new Set([
  ...quality.issueCodes,...cohort.issueCodes,
  ...(contradictions.length?['operator_value_disagreement_requires_primary_review']:[]),
  ...(flags.length?['historical_qcew_flags_need_manual_review']:[]),
  ...notes.filter(n=>n.status!=='SAME_UNVERIFIED_OPERATOR_TEXT')
   .map(n=>'qcew_note_'+n.status.toLowerCase()),
  ...(omitted?['historical_diagnostic_display_truncated']:[]),
  ...(gap.incompleteTaskList?['inherited_research_queue_incomplete']:[]),
  'operator_local_metadata_never_authenticates_publisher_bytes',
  'no_automatic_cbp_qcew_join_or_current_demand_inference',
 ])];
 const summary=Object.freeze({
  inputCards:quality.summary.cards,operatorDeclaredRoots:quality.summary.operatorDeclaredRoots,
  tenKIssueCodes:quality.issueCodes.length,
  inheritedTenLTasks:gap.tasks.length,inheritedTenLTasksOmitted:gap.summary.omittedForBound,
  qcewLocalCohorts:cohort.cohortRowCount,
  historicalFlagsIdentified:flags.length,
  historicalFlagsDisplayed:flags.length-omitted,historicalFlagsOmitted:omitted,
  rootValueDisagreements:contradictions.length,
  qcewOperatorNotes:notes.length,
  qcewTextDisagreements:notes.filter(x=>
   x.status==='DIFFERENT_UNVERIFIED_OPERATOR_TEXT').length,
  verifiedContradictions:0,authenticatedSourceFamilies:0,
 });
 return Object.freeze({
  mode:HISTORICAL_GAPS_MODE,status:HISTORICAL_GAPS_STATUS,
  asOf:quality.asOf,origin:quality.origin,research:Object.freeze(quality.research),
  summary,sourceQualityMode:quality.mode,sourceGapMode:gap.mode,
  localQcewMode:cohort.mode,localQcewYears:Object.freeze([...cohort.referenceYears]),
  declaredNaicsVintage:cohort.declaredNaicsVintage,
  localQcewHashes:Object.freeze(cohort.sourceFiles.map(x=>x.sha256)),
  rootValueDisagreements:contradictions,
  historicalFlags:Object.freeze(flags.slice(0,HISTORICAL_GAPS_MAX_FLAGS)),
  qcewOperatorChecks:notes,
  inheritedHumanResearch:Object.freeze(gap.tasks.map(x=>Object.freeze({
   taskId:x.id,issueCode:x.issueCode,priority:x.priority,signal:x.signal,
   status:'PENDING_HUMAN_RESEARCH',
  }))),
  findings:Object.freeze(findings),
  sourceIdentityVerified:false,independentCorroborationEstablished:false,
  originalDataAuthenticated:false,sourceRightsApproved:false,
  methodologyComparabilityVerified:false,verifiedContradictions:0,
  marketDirectionEstablished:false,marketGrowthEstablished:false,
  publicationEligible:false,analystAutoRunAllowed:false,
  sourceCollectionEnabled:false,productionReady:false,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
function safe(value){
 return String(value).replace(/\\/g,'\\\\')
  .replace(/([*_|[\]()])/g,'\\$1').replace(/\x60/g,'&#96;')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/[\r\n]/g,' ').slice(0,250);
}
export function renderOfflineHistoricalDisagreements(r){
 if(!r||r.mode!==HISTORICAL_GAPS_MODE||
  r.status!==HISTORICAL_GAPS_STATUS||
  APPROVAL_FLAGS.some(k=>r[k]!==false)||
  r.sourceRightsApproved!==false||
  r.originalDataAuthenticated!==false||
  r.methodologyComparabilityVerified!==false||
  r.verifiedContradictions!==0||r.analystAutoRunAllowed!==false||
  r.networkRequests!==0||r.cloudflareWrites!==0||r.modelCalls!==0||
  !Array.isArray(r.historicalFlags)||
  r.historicalFlags.length>HISTORICAL_GAPS_MAX_FLAGS||
  !Array.isArray(r.rootValueDisagreements)||
  r.rootValueDisagreements.length>60||
  !Array.isArray(r.qcewOperatorChecks)||r.qcewOperatorChecks.length>30||
  !Array.isArray(r.inheritedHumanResearch)||
  r.inheritedHumanResearch.length>72||!Array.isArray(r.findings))
  throw new TypeError('Only blocked historical offline research may be rendered');
 const x=r.summary;
 const lines=[
  '# CHUCK | Historical evidence disagreement — UNVERIFIED','',
  '**Origin:** '+safe(r.origin),
  '**Research market:** '+safe(r.research.market),
  '**UTC snapshot:** '+safe(r.asOf),
  '**Historical years:** '+r.localQcewYears.join(' and '),
  '**Pipelines recomputed:** BUILD 10K / BUILD 10L / BUILD 10W',
  '**Original operator cards:** '+x.inputCards,
  '**Inherited manual research tasks:** '+x.inheritedTenLTasks,
  '**Candidate reported-number disagreements:** '+x.rootValueDisagreements,
  '**Local QCEW text disagreements:** '+x.qcewTextDisagreements,
  '**QCEW diagnostic flags:** '+x.historicalFlagsIdentified+
   ' (omitted from display: '+x.historicalFlagsOmitted+')',
  '**Market direction:** NOT ESTABLISHED','',
  '## Suspected numeric disagreements (NOT verified contradictions)','',
 ];
 for(const item of r.rootValueDisagreements)
  lines.push('- '+safe(item.kind)+'; '+safe(item.scopeKey)+
   '; reported roots '+item.reportedRoots+
   '; source IDs '+item.operatorSourceIds.map(safe).join(', '));
 for(const item of r.qcewOperatorChecks)
  lines.push('- '+safe(item.sourceId)+' / '+safe(item.indicatorId)+
   ': '+safe(item.status)+
   ' (note '+safe(item.operatorValue??'null')+
   ', local QCEW '+safe(item.localExtractValue??'unknown')+')');
 lines.push('','## Local QCEW measurement and cohort flags','');
 for(const f of r.historicalFlags)
  lines.push('- '+safe(f.area)+' / '+safe(f.naics)+' / '+
   safe(f.metric)+': '+safe(f.code));
 if(x.historicalFlagsOmitted)lines.push('- '+x.historicalFlagsOmitted+
  ' additional flags omitted by the bounded display.');
 lines.push('','## Manual evidence gaps','');
 for(const code of r.findings.slice(0,50))lines.push('- '+safe(code));
 if(r.findings.length>50)lines.push('- '+(r.findings.length-50)+
  ' further issue codes omitted.');
 lines.push('','**NO approved source, verified market contradiction, automated CBP-QCEW join, current market growth claim, publisher fetch, D1 write or model call.**','');
 return lines.join('\n');
}
