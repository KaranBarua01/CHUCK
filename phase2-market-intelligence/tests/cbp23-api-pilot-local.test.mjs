import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,symlinkSync,unlinkSync}
 from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {
 CBP_API_PILOT_MODE,CBP_API_PILOT_STATUS,CBP_API_BASE,
 CBP_API_MAX_FILE_BYTES,inspectOperatorCbpApiJson,renderOperatorCbpApiJson,
} from '../shared/cbp23ApiPilotReview.js';

const CLI=fileURLToPath(new URL('../scripts/review-cbp23-api-local.mjs',import.meta.url));
const ROUTE=new URL('../docs/PART2_SOURCE_ROUTE_DECISION_11F.json',import.meta.url);
const ASOF='2026-10-16T00:00:00Z';
const HEADER=['NAME','NAICS2017','ESTAB','EMP','PAYANN','LFO','EMPSZES','state',
 'ESTAB_F','EMP_F','PAYANN_F','YEAR','NAICS2017_LABEL'];
const ROW=['Ohio','336412','45','5600','350000','001','001','39',
 '','','','2023','Aircraft engine and engine parts manufacturing'];
const bytes=(table=[HEADER,ROW])=>Buffer.from(JSON.stringify(table),'utf8');
const input=(data=bytes())=>({bytes:data,asOf:ASOF,naics2017:'336412',stateFips:'39'});
const readDecision=()=>JSON.parse(readFileSync(ROUTE,'utf8'));

test('11F: one original operator-file CBP API JSON can be STRUCTURALLY reviewed with no publisher trust',()=>{
 const original=bytes(),r=inspectOperatorCbpApiJson(input(original));
 assert.equal(r.mode,CBP_API_PILOT_MODE);
 assert.equal(r.status,CBP_API_PILOT_STATUS);
 assert.equal(r.apiBase,CBP_API_BASE);
 assert.equal(r.referenceYear,2023);
 assert.equal(r.naicsVintage,'2017');
 assert.equal(r.sourceId,'census_cbp_api_2023_operator_file');
 assert.equal(r.checkedHistoricalRows,1);
 assert.equal(r.unavailableOrFlaggedMetrics,0);
 assert.equal(r.rows[0].stateFips,'39');
 assert.equal(r.rows[0].naics2017,'336412');
 assert.equal(r.rows[0].establishments.value,45);
 assert.equal(r.rows[0].employees.value,5600);
 assert.equal(r.rows[0].annualPayrollThousands.value,350000);
 assert.equal(r.originalLocalSha256,
  createHash('sha256').update(original).digest('hex'));
 assert.equal(r.originalApiResponseTransportUnverified,true);
 assert.equal(r.originalApiKeyRequiredByPublisherDocs,true);
 assert.equal(r.requiresSeparateOperatorPermissionBeforeApiRequest,true);
 assert.equal(r.archiveZipShaNotComparableToApiJsonSha,true);
 assert.equal(r.suppressionNotConvertedToZero,true);
 assert.equal(r.censusStatisticalReidentificationForbidden,true);
 assert.equal(r.censusAttributionAndNoEndorsementNoticeRequired,true);
 for(const k of [
  'originalTransportAuthenticated','publisherIdentityVerified',
  'apiKeyProvisioned','apiKeyCapturedOrStored','apiRequestExecuted',
  'censusZipAccessEnabled','censusZipBytesAuthenticated',
  'independentSourceProvenanceEstablished','dataRightsIndependentlyAdjudicated',
  'approvedSource','admittedEvidence','marketDirectionEstablished',
  'currentYearDemandEstablished','historicalSurveyJoinAuthorized',
  'collectorEnabled','analystAutoRunAllowed','d1ProductionWriteAllowed',
  'lynxIntegrationEnabled','publicationEligible','productionReady',
 ])assert.equal(r[k],false,k);
 for(const k of ['requestedApiCalls','originalZipGets','productionD1Writes',
  'modelCalls','cloudflareDeploys','additionalSpendAuthorizedUsd'])
  assert.equal(r[k],0,k);
 assert.match(renderOperatorCbpApiJson(r),/UNVERIFIED/);
 assert.match(renderOperatorCbpApiJson(r),/Permission for a real request:\*\* NOT GRANTED/);
});

test('11F: explicit 0 remains numeric zero, suppression never becomes 0, flags hide even numeric text',()=>{
 const first=[...ROW];
 first[2]='0';first[3]='N';first[4]='-666666666';
 const zero=inspectOperatorCbpApiJson(input(bytes([HEADER,first])));
 assert.equal(zero.rows[0].establishments.value,0);
 assert.equal(zero.rows[0].employees.value,null);
 assert.equal(zero.rows[0].annualPayrollThousands.value,null);
 assert.equal(zero.unavailableOrFlaggedMetrics,2);
 const flagged=[...ROW];flagged[9]='S';
 const r=inspectOperatorCbpApiJson(input(bytes([HEADER,flagged])));
 assert.equal(r.rows[0].employees.value,null);
 assert.equal(r.rows[0].employees.status,'FLAGGED_UNAVAILABLE');
 assert.equal(r.unavailableOrFlaggedMetrics,1);
});

test('11F: source JSON column order can vary, but every mandatory field is required',()=>{
 const h=['state','PAYANN','EMPSZES','ESTAB','LFO','EMP','NAICS2017','NAME'];
 const v=['39','350000','001','45','001','5600','336412','Ohio'];
 const r=inspectOperatorCbpApiJson(input(bytes([h,v])));
 assert.equal(r.checkedHistoricalRows,1);
 assert.equal(r.rows[0].annualPayrollThousands.value,350000);
 assert.equal(r.rows[0].employees.value,5600);
 for(const badHeader of [
  h.slice(1),[...h,'state'],[...h,'key'],[...h,'approval'],
 ]){
  assert.throws(()=>inspectOperatorCbpApiJson(input(bytes([
   badHeader,Array(badHeader.length).fill('39'),
  ]))),TypeError);
 }
});

test('11F: no foreign state, NAICS, reference year, legal form or employment-size totals',()=>{
 const variants=[[1,'336413'],[6,'002'],[5,'002'],[7,'06'],[11,'2024']];
 for(const [index,v] of variants){
  const changed=[...ROW];changed[index]=v;
  assert.throws(()=>inspectOperatorCbpApiJson(input(bytes([HEADER,changed]))),TypeError);
 }
 for(const fips of ['00','99','CA','390','0']){
  assert.throws(()=>inspectOperatorCbpApiJson({...input(),stateFips:fips}),TypeError);
 }
 for(const code of ['33641','3364123','33-412','3364**']){
  assert.throws(()=>inspectOperatorCbpApiJson({...input(),naics2017:code}),TypeError);
 }
});

test('11F: reject duplicated totals, wrong row shape, unknown columns, HTML and oversized payloads',()=>{
 const bad=[
  [HEADER,ROW,ROW],
  [HEADER,ROW.slice(0,-1)],
  [HEADER,'bad'],
  [HEADER,[...ROW,'new column']],
  [[...HEADER,'COLLECTOR_APPROVED'],[...ROW,'true']],
  [HEADER,[...ROW.slice(0,0),'<script>',...ROW.slice(1)]],
 ];
 for(const table of bad)
  assert.throws(()=>inspectOperatorCbpApiJson(input(bytes(table))),TypeError);
 assert.throws(()=>inspectOperatorCbpApiJson(input(Buffer.alloc(CBP_API_MAX_FILE_BYTES+1))),TypeError);
 assert.throws(()=>inspectOperatorCbpApiJson(input(Buffer.from('not json'))),TypeError);
 assert.throws(()=>inspectOperatorCbpApiJson(input(Buffer.from(JSON.stringify({ok:true})))),TypeError);
});

test('11F: malicious flags and unsupported numeric formats must not be silently treated as missing or real data',()=>{
 for(const [index,value] of [[9,'\nunsafe'],[10,'</xml>'],[2,'one'],[3,'1.5'],[4,'999999999999999999'],[2,'001']]){
  const changed=[...ROW];changed[index]=value;
  assert.throws(()=>inspectOperatorCbpApiJson(input(bytes([HEADER,changed]))),TypeError);
 }
 const nulls=[...ROW];nulls[2]=null;nulls[3]='';nulls[4]='(X)';
 const r=inspectOperatorCbpApiJson(input(bytes([HEADER,nulls])));
 assert.equal(r.unavailableOrFlaggedMetrics,3);
 assert.ok([r.rows[0].establishments,r.rows[0].employees,
  r.rows[0].annualPayrollThousands].every(x=>x.value===null));
});

test('11F: no injected approval, secret key, changes to source year or malformed observation time',()=>{
 assert.throws(()=>inspectOperatorCbpApiJson({...input(),publisherVerified:true}),TypeError);
 assert.throws(()=>inspectOperatorCbpApiJson({...input(),key:'secret'}),TypeError);
 for(const time of [
  '2026-02-30T00:00:00Z','2026-13-16T00:00:00Z','2026-10-16',
  '2026-10-16T00:00:00+05:30',
 ]){
  assert.throws(()=>inspectOperatorCbpApiJson({...input(),asOf:time}),TypeError);
 }
 const bad=[...HEADER,'API_KEY'];
 assert.throws(()=>inspectOperatorCbpApiJson(input(bytes([
  bad,[...ROW,'should-not-be-uploaded'],
 ]))),TypeError);
});

test('11F: renderer will never present forged authenticity or promotion, and local digest is reproducible',()=>{
 const r=inspectOperatorCbpApiJson(input());
 const again=inspectOperatorCbpApiJson(input());
 assert.equal(again.localReviewFingerprintSha256,r.localReviewFingerprintSha256);
 for(const fake of [
  {...r,publisherIdentityVerified:true},
  {...r,originalTransportAuthenticated:true},
  {...r,apiRequestExecuted:true},
  {...r,apiKeyCapturedOrStored:true},
  {...r,publicationEligible:true},
  {...r,requestedApiCalls:1},
  {...r,additionalSpendAuthorizedUsd:0.001},
  {...r,archiveZipShaNotComparableToApiJsonSha:false},
  {...r,rows:[{...r.rows[0],employees:{value:777,status:'VERIFIED'}}]},
  {...r,localReviewFingerprintSha256:'1'.repeat(64)},
 ]){
  assert.throws(()=>renderOperatorCbpApiJson(fake),TypeError);
 }
});

test('11F: official-route decision closes BUILD 11, selects documented API, defers ZIP, keeps BLS as separate evidence candidate',()=>{
 const d=readDecision();
 assert.equal(d.schema,'chmi-build11f-official-source-route-v1');
 assert.equal(d.completeBuild11After11F,true);
 assert.equal(d.firstRealDataPilotPlannedInNextMilestone,true);
 assert.equal(d.decision,'PREFER_CENSUS_2023_CBP_DATA_API_FOR_FIRST_AUTHORIZED_PILOT');
 assert.equal(d.censusCbPApiCandidate.base,CBP_API_BASE);
 assert.equal(d.censusCbPApiCandidate.keyRequiredByCurrentPublisherCBPDocs,true);
 assert.equal(d.censusCbPApiCandidate.keyAvailableViaFreeOperatorRegistration,true);
 assert.equal(d.censusCbPApiCandidate.keyPresentInRepository,false);
 assert.equal(d.censusCbPApiCandidate.keyEverStoredInSourceOrLogs,false);
 assert.equal(d.censusCbPApiCandidate.pilotQueryRequestCountAuthorizedNow,0);
 assert.equal(d.censusCbPApiCandidate.originalResponseCaptured,false);
 assert.equal(d.oldCensusZipRoute.decision,'DEFER_KEEP_BLOCKED');
 assert.equal(d.oldCensusZipRoute.zipGetsApproved,0);
 assert.equal(d.secondOfficialSourceCandidate.machineReadableCsvSlicesDocumented,true);
 assert.equal(d.secondOfficialSourceCandidate.ingestionAuthorizationGranted,false);
 assert.equal(d.suggestedOneRequestTestEnvelopeOnly.actualTransportImplemented,false);
 assert.equal(d.suggestedOneRequestTestEnvelopeOnly.maxRequestsProposed,1);
 assert.equal(d.suggestedOneRequestTestEnvelopeOnly.cloudflareHardCostCapPresent,false);
 assert.ok(Object.values(d.blockedUntilSeparatelyAuthorized).every(Boolean));
 assert.deepEqual(d.actionsRecorded,{
  apiDataCalls:0,zipArchiveGets:0,productionDatabaseWrites:0,
  deployments:0,modelCalls:0,authorizedExtraSpendUsd:0,
 });
});

test('11F: local CLI reads only its original JSON file and refuses live mode, key flags, URLs and symlinks',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-api-11f-'));
 try{
  const filename='fictional.operator-cbp-api.json';
  writeFileSync(join(dir,filename),bytes());
  const normal=['--json-file',filename,'--as-of',ASOF,
   '--naics','336412','--state','39'];
  const call=a=>spawnSync(process.execPath,[CLI,...a],{cwd:dir,encoding:'utf8'});
  const good=call(normal);
  assert.equal(good.status,0,good.stderr);
  assert.match(good.stdout,/UNVERIFIED/);
  assert.match(good.stdout,/NOT GRANTED/);
  for(const x of [
   [...normal,'--live','true'],
   [...normal,'--key','secret'],
   [...normal,'--output','result.json'],
   [...normal,'--json-file','../fictional.operator-cbp-api.json'],
   [...normal,'--json-file','https://api.census.gov/data/2023/cbp'],
   [...normal,'--naics','3364**'],
   [...normal,'--state','00'],
  ])assert.notEqual(call(x).status,0,x.join(' '));
  writeFileSync(join(dir,'replacement.operator-cbp-api.json'),bytes());
  unlinkSync(join(dir,filename));
  try{symlinkSync('replacement.operator-cbp-api.json',join(dir,filename));}
  catch(e){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(e?.code)){
    t.diagnostic('Windows symlinks disabled; Linux CI tests refusal');return;
   }throw e;
  }
  assert.notEqual(call(normal).status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('11F: backend review contains no API data dispatch, paid model, D1 or LYNX routes',()=>{
 for(const path of [
  '../shared/cbp23ApiPilotReview.js',
  '../scripts/review-cbp23-api-local.mjs',
 ]){
  const src=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(src,
   /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
  assert.doesNotMatch(src,
   /new\s+Request\s*\(|\blocalStorage\b|\bsessionStorage\b/);
 }
});
