// BUILD_11F — CLOSE BUILD_11 by selecting documented Census CBP Data API.
// Parse only ORIGINAL, operator-provided API-shaped JSON bytes; this is
// NOT HTTP acquisition, publisher authentication, data admission, or LYNX.
// The prior exact-host Census ZIP branch stays blocked and untouched.
import {createHash} from 'node:crypto';

export const CBP_API_PILOT_MODE='chmi-2023-cbp-api-local-response-pilot-v1';
export const CBP_API_PILOT_STATUS='OPERATOR_FILE_VALIDATED_NOT_PUBLISHER_AUTHENTICATED';
export const CBP_API_BASE='https://api.census.gov/data/2023/cbp';
export const CBP_API_MAX_FILE_BYTES=131072;
export const CBP_API_MAX_ROWS=30;
export const CBP_API_REQUIRED_FIELDS=Object.freeze([
 'NAME','NAICS2017','ESTAB','EMP','PAYANN','LFO','EMPSZES','state',
]);
export const CBP_API_OPTIONAL_FIELDS=Object.freeze([
 'ESTAB_F','EMP_F','PAYANN_F','YEAR','NAICS2017_LABEL',
]);
const INPUT_FIELDS=['bytes','asOf','naics2017','stateFips'];
const DIGEST=/^[0-9a-f]{64}$/;
const SIX=/^\d{6}$/;
const STATE=/^(?:0[1-9]|[1-4][0-9]|5[0-6])$/;
const MISS=new Set(['','null','N','D','S','-','(X)']);
const NO_AUTH=Object.freeze([
 'originalTransportAuthenticated','publisherIdentityVerified',
 'apiKeyProvisioned','apiKeyCapturedOrStored','apiRequestExecuted',
 'censusZipAccessEnabled','censusZipBytesAuthenticated',
 'independentSourceProvenanceEstablished','dataRightsIndependentlyAdjudicated',
 'approvedSource','admittedEvidence','marketDirectionEstablished',
 'currentYearDemandEstablished','historicalSurveyJoinAuthorized',
 'collectorEnabled','analystAutoRunAllowed','d1ProductionWriteAllowed',
 'lynxIntegrationEnabled','publicationEligible','productionReady',
]);
function exact(value,keys,label){
 if(!value||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).length!==keys.length||
  Object.keys(value).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(value,k)))
  throw new TypeError('Invalid '+label+' fields');
}
const sha=x=>createHash('sha256').update(x).digest('hex');
function text(value,label,min=1,max=120){
 if(typeof value!=='string'||value.length<min||value.length>max||
  value.trim()!==value||/[\x00-\x1f\x7f<>]/.test(value))
  throw new TypeError('Invalid '+label+' string');
 return value;
}
function metric(raw,flag,field){
 if(flag!==undefined&&flag!==null&&
  (typeof flag!=='string'||flag.length>20||
   !/^[A-Za-z0-9 -]*$/.test(flag)))
  throw new TypeError('Unrecognized unsafe flag for '+field);
 if(raw!==null&&typeof raw!=='string')
  throw new TypeError('Metrics must retain original Census JSON text');
 const marked=typeof flag==='string'&&flag.trim()!=='';
 if(marked)return Object.freeze({
  value:null,status:'FLAGGED_UNAVAILABLE',flag,
 });
 if(raw===null||MISS.has(raw))
  return Object.freeze({value:null,status:'MISSING_OR_SUPPRESSED',flag:null});
 if(/^\s+$/.test(raw))
  return Object.freeze({value:null,status:'MISSING_OR_SUPPRESSED',flag:null});
 if(/^-\d+$/.test(raw))
  return Object.freeze({value:null,status:'NEGATIVE_SOURCE_SENTINEL_UNVERIFIED',flag:null});
 if(!/^(0|[1-9][0-9]{0,14})$/.test(raw))
  throw new TypeError('Invalid or unrecognized original metric value '+field);
 const amount=Number(raw);
 if(!Number.isSafeInteger(amount)||amount<0)
  throw new TypeError('Unbounded metric '+field);
 return Object.freeze({value:amount,status:'OPERATOR_FILE_NUMBER_UNVERIFIED',flag:null});
}
function recordHash(r){
 return sha(JSON.stringify({
  mode:r.mode,status:r.status,asOf:r.asOf,sourceId:r.sourceId,
  apiBase:r.apiBase,sourceYear:r.referenceYear,
  code:r.naics2017,state:r.stateFips,
  originalLocalSha256:r.originalLocalSha256,
  originalByteCount:r.originalByteCount,
  rowCount:r.checkedHistoricalRows,
  unavailableMetrics:r.unavailableOrFlaggedMetrics,
  fields:r.header,
  rows:r.rows,
 }));
}
export function inspectOperatorCbpApiJson(input){
 exact(input,INPUT_FIELDS,'offline operator API file input');
 if(!Buffer.isBuffer(input.bytes)||input.bytes.length<20||
  input.bytes.length>CBP_API_MAX_FILE_BYTES)
  throw new TypeError('Only a bounded ORIGINAL local JSON Buffer can be inspected');
 if(!SIX.test(input.naics2017)||!STATE.test(input.stateFips))
  throw new TypeError('Only a six-digit 2017 NAICS and one bounded state FIPS accepted');
 const asOf=text(input.asOf,'UTC observation timestamp',20,24);
 if(!/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(asOf)||
  !Number.isFinite(Date.parse(asOf))||
  new Date(asOf).toISOString()!==asOf.replace('Z','.000Z'))
  throw new TypeError('As-of UTC timestamp must be strictly valid');
 const decoded=new TextDecoder('utf-8',{fatal:true}).decode(input.bytes);
 let parsed;
 try{parsed=JSON.parse(decoded);}
 catch{throw new TypeError('Only original Census API JSON array-of-arrays is supported');}
 if(!Array.isArray(parsed)||parsed.length<2||
  parsed.length>CBP_API_MAX_ROWS+1||
  !Array.isArray(parsed[0]))
  throw new TypeError('An API header and bounded row array are required');
 const header=parsed[0];
 if(header.length<CBP_API_REQUIRED_FIELDS.length||
  header.length>CBP_API_REQUIRED_FIELDS.length+CBP_API_OPTIONAL_FIELDS.length||
  header.some(k=>typeof k!=='string')||
  new Set(header).size!==header.length||
  CBP_API_REQUIRED_FIELDS.some(k=>!header.includes(k))||
  header.some(k=>!CBP_API_REQUIRED_FIELDS.includes(k)&&
   !CBP_API_OPTIONAL_FIELDS.includes(k)))
  throw new TypeError('Only documented 2023 CBP API columns are admitted');
 const index=Object.fromEntries(header.map((k,i)=>[k,i]));
 const selected=[],states=new Set();
 for(const row of parsed.slice(1)){
  if(!Array.isArray(row)||row.length!==header.length||
   row.some(v=>v!==null&&typeof v!=='string'))
   throw new TypeError('Census API row must preserve complete string/null columns');
  const at=x=>row[index[x]];
  if(at('NAICS2017')!==input.naics2017||
   at('state')!==input.stateFips||
   at('LFO')!=='001'||at('EMPSZES')!=='001'||
   (header.includes('YEAR')&&at('YEAR')!=='2023'))
   throw new TypeError('Foreign industry, state, year or LFO/size scope rejected');
  text(at('NAME'),'Census geography NAME',1,120);
  if(header.includes('NAICS2017_LABEL'))
   text(at('NAICS2017_LABEL'),'NAICS2017_LABEL',1,160);
  const rowKey=[at('state'),at('NAICS2017'),at('LFO'),at('EMPSZES')].join('|');
  if(states.has(rowKey))
   throw new TypeError('Duplicate Census API state-industry totals are not admitted');
  states.add(rowKey);
  const result=Object.freeze({
   stateFips:at('state'),name:at('NAME'),naics2017:at('NAICS2017'),
   legalFormOfOrganization:'001',employmentSizeClass:'001',
   reportedYear:'2023',
   establishments:metric(at('ESTAB'),header.includes('ESTAB_F')?at('ESTAB_F'):undefined,'ESTAB'),
   employees:metric(at('EMP'),header.includes('EMP_F')?at('EMP_F'):undefined,'EMP'),
   annualPayrollThousands:metric(at('PAYANN'),header.includes('PAYANN_F')?at('PAYANN_F'):undefined,'PAYANN'),
   rowsAreOperatorProvidedNotAuthenticated:true,
  });
  selected.push(result);
 }
 const unavailable=selected.reduce((n,r)=>
  n+[r.establishments,r.employees,r.annualPayrollThousands]
   .filter(v=>v.value===null).length,0);
 const report={
  mode:CBP_API_PILOT_MODE,status:CBP_API_PILOT_STATUS,
  asOf,sourceId:'census_cbp_api_2023_operator_file',
  apiBase:CBP_API_BASE,referenceYear:2023,naicsVintage:'2017',
  naics2017:input.naics2017,stateFips:input.stateFips,
  originalLocalSha256:sha(input.bytes),
  originalByteCount:input.bytes.length,
  header:Object.freeze([...header]),
  rows:Object.freeze(selected),
  checkedHistoricalRows:selected.length,
  unavailableOrFlaggedMetrics:unavailable,
  originalApiKeyRequiredByPublisherDocs:true,
  requiresSeparateOperatorPermissionBeforeApiRequest:true,
  originalSourceFormat:'census_cbp_2023_api_array_json',
  originalApiResponseTransportUnverified:true,
  sameDataSeriesAsArchivedCbPButNotIdenticalByteFormat:true,
  archiveZipShaNotComparableToApiJsonSha:true,
  suppressionNotConvertedToZero:true,
  dataYearIsNotCurrentMarketYear:true,
  censusAttributionAndNoEndorsementNoticeRequired:true,
  censusStatisticalReidentificationForbidden:true,
  ...Object.fromEntries(NO_AUTH.map(k=>[k,false])),
  requestedApiCalls:0,originalZipGets:0,productionD1Writes:0,
  modelCalls:0,cloudflareDeploys:0,additionalSpendAuthorizedUsd:0,
 };
 report.localReviewFingerprintSha256=recordHash(report);
 return Object.freeze(report);
}
export function renderOperatorCbpApiJson(report){
 const r=report;
 if(!r||r.mode!==CBP_API_PILOT_MODE||
  r.status!==CBP_API_PILOT_STATUS||
  r.sourceId!=='census_cbp_api_2023_operator_file'||
  r.apiBase!==CBP_API_BASE||r.referenceYear!==2023||
  r.naicsVintage!=='2017'||
  r.originalApiKeyRequiredByPublisherDocs!==true||
  r.originalApiResponseTransportUnverified!==true||
  r.requiresSeparateOperatorPermissionBeforeApiRequest!==true||
  r.archiveZipShaNotComparableToApiJsonSha!==true||
  r.suppressionNotConvertedToZero!==true||
  r.censusStatisticalReidentificationForbidden!==true||
  NO_AUTH.some(k=>r[k]!==false)||
  r.requestedApiCalls!==0||r.originalZipGets!==0||
  r.productionD1Writes!==0||r.modelCalls!==0||
  r.cloudflareDeploys!==0||r.additionalSpendAuthorizedUsd!==0||
  !Array.isArray(r.rows)||r.rows.length<1||
  r.rows.length>CBP_API_MAX_ROWS||
  r.rows.some(row=>row.rowsAreOperatorProvidedNotAuthenticated!==true)||
  !DIGEST.test(r.originalLocalSha256??'')||
  !DIGEST.test(r.localReviewFingerprintSha256??'')||
  recordHash(r)!==r.localReviewFingerprintSha256)
  throw new TypeError('Only an unchanged untrusted API-shaped local record may render');
 return [
  '# CHUCK | BUILD_11F local Census API JSON review — UNVERIFIED','',
  '**Preferred next official interface (NOT CALLED):** '+CBP_API_BASE,
  '**Data reference year / declared NAICS:** 2023 / 2017',
  '**Operator-supplied state/NAICS:** '+r.stateFips+' / '+r.naics2017,
  '**Locally validated source rows:** '+r.checkedHistoricalRows,
  '**Unavailable/flagged metrics retained as missing:** '+r.unavailableOrFlaggedMetrics,
  '**Local original JSON SHA256 (NOT PUBLISHER SIGNED):** '+r.originalLocalSha256,
  '**Actual Census API response authenticated:** NO',
  '**Census API key provided or stored:** NO',
  '**Permission for a real request:** NOT GRANTED',
  '**Current market direction or QCEW comparability:** NOT ESTABLISHED','',
  '**No network calls, archive downloads, D1 writes, AI, LYNX or cloud deploy.**','',
 ].join('\n');
}
