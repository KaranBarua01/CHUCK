// BUILD_10W: backend-only historical QCEW cohort arithmetic on two
// operator-supplied local annual CSV slices. NEVER a market verdict or
// independent publisher verification. No network, storage, D1 or AI.
import {parseOfflineIndustryStatistics} from './offlineIndustryStatistics.js';

export const QCEW_COHORT_MODE='chmi-offline-qcew-cohort-comparison-v1';
export const QCEW_COHORT_STATUS='BLOCKED_UNVERIFIED_LOCAL_HISTORICAL_ARITHMETIC';
export const QCEW_COHORT_MAX_ROWS=1000;
const SIDE_FIELDS=['bytes','dataset','referenceYear','naicsVintage'];
const TOP_FIELDS=['baseline','candidate','naicsCodes','asOf'];
const METRICS=Object.freeze([
 Object.freeze({key:'annualAverageEstablishments',unit:'establishments'}),
 Object.freeze({key:'annualAverageEmployment',unit:'persons'}),
 Object.freeze({key:'totalAnnualWagesUsd',unit:'usd'}),
 Object.freeze({key:'annualAverageWeeklyWageUsd',unit:'usd_per_week'}),
]);
const UNSAFE_SOURCE_FLAGS=[
 'publisherBytesAuthenticated','sourceLicenseApproved','trustedSourceApproval',
 'targetMapVintageVerified','releaseDateAuthenticated','productionReady',
];
const STRICT_INTEGER=/^(?:0|[1-9]\d{0,14})$/;
function exact(value,keys,label){
 if(!value||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).length!==keys.length||
  Object.keys(value).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(value,k)))
  throw new TypeError('Invalid '+label+' fields');
}
function year(value){
 return Number.isInteger(value)&&value>=2017&&value<=2100;
}
function compareNumeric(before,after,hasBefore,hasAfter){
 if(!hasBefore||!hasAfter)return Object.freeze({
  status:'COHORT_ROW_ABSENT',baseline:before??null,candidate:after??null,
  difference:null,percentChange:null,
 });
 if(before===null||after===null)return Object.freeze({
  status:'SUPPRESSED_OR_MISSING',baseline:before,candidate:after,
  difference:null,percentChange:null,
 });
 if(typeof before!=='string'||typeof after!=='string'||
  !STRICT_INTEGER.test(before)||!STRICT_INTEGER.test(after))
  throw new TypeError('Only bounded publisher-format integer text can be compared');
 const left=BigInt(before),right=BigInt(after),difference=right-left;
 if(left===0n)return Object.freeze({
  status:'ZERO_BASELINE_PERCENT_UNDEFINED',
  baseline:before,candidate:after,difference:difference.toString(),
  percentChange:null,
 });
 const positive=difference<0n?-difference:difference;
 // Basis: nearest 0.01 percentage point, half away from zero, no IEEE-754 loss.
 const hundredths=(positive*10000n+left/2n)/left;
 const percentage=(difference<0n?'-':'')+
  (hundredths/100n).toString()+'.'+
  (hundredths%100n).toString().padStart(2,'0');
 return Object.freeze({
  status:'LOCAL_DESCRIPTIVE_ARITHMETIC_ONLY',
  baseline:before,candidate:after,difference:difference.toString(),
  percentChange:percentage,
 });
}
function inspectedSide(input,naicsCodes,asOf){
 exact(input,SIDE_FIELDS,'QCEW historical source');
 if(input.dataset!=='qcew_annual'||!year(input.referenceYear)||
  !['2017','2022'].includes(input.naicsVintage)||
  !(input.bytes instanceof Uint8Array))
  throw new TypeError('Only offline annual QCEW raw bytes with explicit year and vintage');
 const packet=parseOfflineIndustryStatistics(input.bytes,{
  dataset:input.dataset,referenceYear:input.referenceYear,
  naicsVintage:input.naicsVintage,naicsCodes,asOf,
 });
 if(UNSAFE_SOURCE_FLAGS.some(k=>packet[k]!==false)||
  packet.sourceCollectionEnabled!==false||
  packet.independentMarketClaims!==0||
  packet.networkRequests!==0||packet.cloudflareWrites!==0||
  packet.modelCalls!==0)
  throw new TypeError('Untrusted or promoted QCEW source status');
 return packet;
}
export function compareOfflineQcewCohorts(input){
 exact(input,TOP_FIELDS,'historical comparison request');
 exact(input.baseline,SIDE_FIELDS,'baseline');
 exact(input.candidate,SIDE_FIELDS,'candidate');
 if(!year(input.baseline.referenceYear)||!year(input.candidate.referenceYear)||
  input.candidate.referenceYear!==input.baseline.referenceYear+1)
  throw new TypeError('Comparison requires consecutive annual reference years');
 if(input.baseline.naicsVintage!==input.candidate.naicsVintage||
  !['2017','2022'].includes(input.baseline.naicsVintage))
  throw new TypeError('Cross-vintage NAICS comparison is forbidden without a verified crosswalk');
 if(!Array.isArray(input.naicsCodes)||input.naicsCodes.length<1||
  input.naicsCodes.length>10||input.naicsCodes.some(
   x=>typeof x!=='string'||!/^\d{6}$/.test(x))||
  new Set(input.naicsCodes).size!==input.naicsCodes.length)
  throw new TypeError('Exactly 1-10 unique six-digit NAICS codes required');
 // Both original local byte streams are fully re-parsed here. Caller-supplied
 // purportedly "verified" packets or manually edited metrics are NOT accepted.
 const baseline=inspectedSide(input.baseline,input.naicsCodes,input.asOf);
 const candidate=inspectedSide(input.candidate,input.naicsCodes,input.asOf);
 const before=new Map(baseline.rows.map(r=>[r.geographyCode+'|'+r.naics,r]));
 const after=new Map(candidate.rows.map(r=>[r.geographyCode+'|'+r.naics,r]));
 const keys=[...new Set([...before.keys(),...after.keys()])].sort();
 if(keys.length>QCEW_COHORT_MAX_ROWS)
  throw new TypeError('Historical cohort union exceeds bounded 1000 row limit');
 let comparable=0,missing=0,suppressed=0,zeroBaselines=0;
 const rows=keys.map(key=>{
  const a=before.get(key),b=after.get(key);
  const [geographyCode,naics]=key.split('|');
  const measures={};
  for(const metric of METRICS){
   const value=compareNumeric(a?.[metric.key]??null,b?.[metric.key]??null,
    a!==undefined,b!==undefined);
   measures[metric.key]=value;
   if(value.status==='LOCAL_DESCRIPTIVE_ARITHMETIC_ONLY')comparable++;
   if(value.status==='SUPPRESSED_OR_MISSING')suppressed++;
   if(value.status==='ZERO_BASELINE_PERCENT_UNDEFINED')zeroBaselines++;
  }
  if(!a||!b)missing++;
  return Object.freeze({
   geographyCode,naics,yearPair:Object.freeze([
    baseline.referenceYear,candidate.referenceYear,
   ]),
   declaredNaicsVintage:baseline.naicsVintage,
   scopePresentBothYears:!!a&&!!b,
   metrics:Object.freeze(measures),
   publisherDataProvenanceVerified:false,
   statisticComparabilityIndependentlyVerified:false,
  });
 });
 const issues=[
  'both_source_files_operator_local_and_unverified',
  'publisher_release_and_revision_not_authenticated',
  'published_measurement_methodology_not_independently_aligned',
  'same_naics_code_vintage_not_independent_comparability_proof',
  'historical_arithmetic_cannot_establish_current_market_growth',
 ];
 if(missing)issues.push('cohort_missing_in_one_year_not_zero');
 if(suppressed)issues.push('suppressed_or_missing_observations_not_zero');
 if(zeroBaselines)issues.push('zero_baseline_percentage_undefined');
 return Object.freeze({
  mode:QCEW_COHORT_MODE,status:QCEW_COHORT_STATUS,asOf:input.asOf,
  dataset:'qcew_annual',referenceYears:Object.freeze([
   baseline.referenceYear,candidate.referenceYear,
  ]),declaredNaicsVintage:baseline.naicsVintage,
  naicsCodes:Object.freeze([...input.naicsCodes]),
  sourceFiles:Object.freeze([
   Object.freeze({referenceYear:baseline.referenceYear,
    sha256:baseline.localFileSha256,records:baseline.matchedRecordCount}),
   Object.freeze({referenceYear:candidate.referenceYear,
    sha256:candidate.localFileSha256,records:candidate.matchedRecordCount}),
  ]),
  rows:Object.freeze(rows),cohortRowCount:rows.length,
  rowMissingInOneYear:missing,arithmeticMetricCount:comparable,
  suppressedMetricCount:suppressed,zeroBaselineMetricCount:zeroBaselines,
  issueCodes:Object.freeze(issues),
  sourceIdentityVerified:false,releaseRevisionsVerified:false,
  sourceRightsApproved:false,naicsCrosswalkVerified:false,
  methodologyComparabilityIndependentlyVerified:false,
  currentMarketDirectionEstablished:false,marketGrowthEstablished:false,
  publicationEligible:false,analystAutoRunAllowed:false,
  sourceCollectionEnabled:false,productionReady:false,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
export function renderOfflineQcewCohorts(report){
 if(!report||report.mode!==QCEW_COHORT_MODE||
  report.status!==QCEW_COHORT_STATUS||
  !Array.isArray(report.referenceYears)||report.referenceYears.length!==2||
  !Array.isArray(report.rows)||report.rows.length>QCEW_COHORT_MAX_ROWS||
  !Array.isArray(report.issueCodes)||report.sourceIdentityVerified!==false||
  report.releaseRevisionsVerified!==false||report.sourceRightsApproved!==false||
  report.methodologyComparabilityIndependentlyVerified!==false||
  report.currentMarketDirectionEstablished!==false||
  report.marketGrowthEstablished!==false||
  report.publicationEligible!==false||report.analystAutoRunAllowed!==false||
  report.sourceCollectionEnabled!==false||report.productionReady!==false||
  report.networkRequests!==0||report.cloudflareWrites!==0||report.modelCalls!==0)
  throw new TypeError('Only blocked, offline QCEW comparisons may be rendered');
 const lines=[
  '# CHUCK | QCEW historical cohort comparison — UNVERIFIED','',
  '**Source:** two operator-local annual QCEW slices; not publisher-authenticated',
  '**Years:** '+report.referenceYears.join(' versus '),
  '**NAICS vintage:** '+report.declaredNaicsVintage+' (declared, NOT independently verified)',
  '**Regions/industries in local union:** '+report.cohortRowCount,
  '**Descriptive numeric fields compared:** '+report.arithmeticMetricCount,
  '**Suppressed or missing numeric fields:** '+report.suppressedMetricCount,
  '**Missing year-specific rows:** '+report.rowMissingInOneYear,
  '**Publication / market verdict:** NOT ALLOWED','',
  '| Area | NAICS | Metric | Before | After | Difference | Change % | Review status |',
  '| --- | --- | --- | ---: | ---: | ---: | ---: | --- |',
 ];
 for(const row of report.rows.slice(0,12)){
  if(!/^(?:\d{5}|US000)$/.test(row.geographyCode)||
   !/^\d{6}$/.test(row.naics)||
   row.publisherDataProvenanceVerified!==false||
   row.statisticComparabilityIndependentlyVerified!==false)
   throw new TypeError('Invalid or promoted local cohort row');
  for(const m of METRICS){
   const v=row.metrics?.[m.key];
   if(!v||![
    'COHORT_ROW_ABSENT','SUPPRESSED_OR_MISSING',
    'ZERO_BASELINE_PERCENT_UNDEFINED','LOCAL_DESCRIPTIVE_ARITHMETIC_ONLY',
   ].includes(v.status)||
   [v.baseline,v.candidate,v.difference].some(n=>
    n!==null&&(typeof n!=='string'||!/^-?\d{1,16}$/.test(n)))||
   v.percentChange!==null&&
   (typeof v.percentChange!=='string'||! /^-?\d{1,17}\.\d{2}$/.test(v.percentChange)))
   throw new TypeError('Invalid historical comparison metric');
   lines.push('| '+row.geographyCode+' | '+row.naics+' | '+m.key+' ('+
    m.unit+') | '+(v.baseline??'NOT AVAILABLE')+' | '+
    (v.candidate??'NOT AVAILABLE')+' | '+
    (v.difference??'N/A')+' | '+(v.percentChange??'N/A')+
    ' | '+v.status+' |');
  }
 }
 if(report.rows.length>12)lines.push('','_Only first 12 local cohorts shown._');
 lines.push('','## Mandatory evidence gaps','');
 for(const issue of report.issueCodes)lines.push('- '+issue);
 lines.push('','**NO live source verification, current demand verdict, cross-survey join, publisher fetch, D1 write or model call.**','');
 return lines.join('\n');
}
