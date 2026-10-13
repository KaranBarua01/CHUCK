// CHUCK Build 10H: operator-local CBP state and QCEW annual CSV slices.
// Counts/wages are NOT business names, confirmed 2026 trends, or investment advice.
import {createHash} from 'node:crypto';
import {
 parseIndustrialCsv,nonnegativeIntegerText,decimalText,strictUtcStamp,
} from './industrialCsvReader.js';

export const OFFLINE_STATS_MODE='chmi-offline-industry-statistics-v1';
const CBP_FIELDS=['fipstate','naics','lfo','emp_nf','emp','qp1_nf',
 'qp1','ap_nf','ap','est'];
const QCEW_FIELDS=['area_fips','own_code','industry_code','agglvl_code',
 'size_code','year','qtr','disclosure_code','annual_avg_estabs_count',
 'annual_avg_emplvl','total_annual_wages','annual_avg_wkly_wage'];
const CBP_NOISE=new Set(['','G','H','J','N']);
function options(x){
 const {dataset,referenceYear,naicsVintage,naicsCodes,asOf}=x??{};
 const asOfYear=strictUtcStamp(asOf);
 if(dataset!=='cbp_state_2023'&&dataset!=='qcew_annual')
  throw new TypeError('Supported dataset: cbp_state_2023 or qcew_annual');
 if(!Number.isInteger(referenceYear)||referenceYear<2017||
  referenceYear>asOfYear||
  !['2017','2022'].includes(naicsVintage)||
  !Array.isArray(naicsCodes)||naicsCodes.length<1||naicsCodes.length>10||
  naicsCodes.some(code=>typeof code!=='string'||!/^\d{6}$/.test(code))||
  new Set(naicsCodes).size!==naicsCodes.length)
  throw new TypeError('Reference year, explicit NAICS vintage and 1-10 exact six-digit codes required');
 if(dataset==='cbp_state_2023'&&(referenceYear!==2023||naicsVintage!=='2017'))
  throw new TypeError('CBP state adapter is locked to published 2023 / 2017 NAICS record layout');
 return {dataset,referenceYear,naicsVintage,naicsCodes,asOf};
}
function fields(table,required){
 if(required.some(x=>!table.columns.includes(x)))
  throw new TypeError('Missing required official CSV field(s)');
}
function cbpRow(row,opt,ids){
 const code=row.naics;
 if(!/^\d{6}$/.test(code)||!opt.naicsCodes.includes(code))
  return null;
 if(!/^\d{2}$/.test(row.fipstate)||row.fipstate==='00'||
  !['-','C','Z','S','P','N','G','O'].includes(row.lfo))
  throw new TypeError('Unexpected CBP state or legal-form field');
 if(row.lfo!=='-')return null; // all LFO only: no ownership double count.
 const key=row.fipstate+'|'+code;
 if(ids.has(key))throw new TypeError('Duplicate CBP state/NAICS record');
 ids.add(key);
 for(const x of ['emp_nf','qp1_nf','ap_nf'])
  if(!CBP_NOISE.has(row[x].trim()))
   throw new TypeError('Unknown CBP noise or confidentiality flag');
 const empFlag=row.emp_nf.trim(),qp1Flag=row.qp1_nf.trim(),
  apFlag=row.ap_nf.trim();
 return Object.freeze({
  geographyLevel:'state',stateFips:row.fipstate,
  naics:code,naicsVintage:opt.naicsVintage,year:opt.referenceYear,
  legalForm:'all',
  establishments:nonnegativeIntegerText(row.est,'CBP establishments'),
  employment:empFlag==='N'?null:nonnegativeIntegerText(row.emp,'CBP employment'),
  firstQuarterPayrollThousandUsd:qp1Flag==='N'?null:
   nonnegativeIntegerText(row.qp1,'CBP Q1 payroll'),
  annualPayrollThousandUsd:apFlag==='N'?null:
   nonnegativeIntegerText(row.ap,'CBP annual payroll'),
  sourceNoiseFlags:Object.freeze({employment:empFlag,quarterlyPayroll:qp1Flag,annualPayroll:apFlag}),
  suppressionApplied:empFlag==='N'||qp1Flag==='N'||apFlag==='N',
  valuesAreNoiseInfused:true,
 });
}
function qcewRow(row,opt,ids){
 if(!/^\d{6}$/.test(row.industry_code)||
  !opt.naicsCodes.includes(row.industry_code))return null;
 if(!/^(?:[0-9]{5}|US000)$/.test(row.area_fips)||
  !/^\d{2}$/.test(row.agglvl_code)||
  !/^\d{4}$/.test(row.year)||Number(row.year)!==opt.referenceYear||
  !['0','1','2','3','4','5','6','7','8','9'].includes(row.own_code)||
  !/^[0-9]$/.test(row.size_code)||row.qtr!=='A'||
  !['','N'].includes(row.disclosure_code.trim()))
  throw new TypeError('Unexpected annual QCEW area, ownership, quarter or disclosure');
 if(row.own_code!=='5'||row.size_code!=='0')return null; // Private, all size classes only.
 const key=row.area_fips+'|'+row.industry_code;
 if(ids.has(key))throw new TypeError('Duplicate annual QCEW industry/area');
 ids.add(key);
 const undisclosed=row.disclosure_code.trim()==='N';
 const locFlag=Object.hasOwn(row,'lq_disclosure_code')?
  row.lq_disclosure_code.trim():null;
 if(locFlag!==null&&!['','N'].includes(locFlag))
  throw new TypeError('Unexpected QCEW location quotient disclosure flag');
 let lq=null;
 if(Object.hasOwn(row,'lq_annual_avg_emplvl')&&locFlag!=='N'&&!undisclosed)
  lq=decimalText(row.lq_annual_avg_emplvl,'QCEW location quotient',{optional:true});
 return Object.freeze({
  geographyCode:row.area_fips,
  naics:row.industry_code,naicsVintage:opt.naicsVintage,
  year:opt.referenceYear,period:'annual_average',
  ownership:'private',sizeClass:'all',
  annualAverageEstablishments:undisclosed?null:
   nonnegativeIntegerText(row.annual_avg_estabs_count,'QCEW establishments'),
  annualAverageEmployment:undisclosed?null:
   nonnegativeIntegerText(row.annual_avg_emplvl,'QCEW employment'),
  totalAnnualWagesUsd:undisclosed?null:
   nonnegativeIntegerText(row.total_annual_wages,'QCEW annual wages'),
  annualAverageWeeklyWageUsd:undisclosed?null:
   nonnegativeIntegerText(row.annual_avg_wkly_wage,'QCEW weekly wage'),
  employmentLocationQuotient:lq,
  disclosureCode:undisclosed?'N':'',
  lqDisclosureCode:locFlag,
  suppressionApplied:undisclosed,
 });
}
export function parseOfflineIndustryStatistics(bytes,input){
 const opt=options(input);
 const table=parseIndustrialCsv(bytes),ids=new Set(),rows=[];
 fields(table,opt.dataset==='cbp_state_2023'?CBP_FIELDS:QCEW_FIELDS);
 for(const entry of table.records){
  const x=opt.dataset==='cbp_state_2023'?
   cbpRow(entry,opt,ids):qcewRow(entry,opt,ids);
  if(x!==null)rows.push(x);
 }
 if(rows.length===0)throw new TypeError('No matching six-digit NAICS records in this extract');
 rows.sort((a,b)=>{
  const left=(a.stateFips??a.geographyCode)+'|'+a.naics;
  const right=(b.stateFips??b.geographyCode)+'|'+b.naics;
  return left.localeCompare(right);
 });
 const packet=Object.freeze({
  mode:OFFLINE_STATS_MODE,origin:'unverified_operator_local_csv',
  dataset:opt.dataset,referenceYear:opt.referenceYear,
  naicsVintage:opt.naicsVintage,requestedCodes:Object.freeze([...opt.naicsCodes]),
  asOf:opt.asOf,
  publisher:opt.dataset==='cbp_state_2023'?'U.S. Census Bureau':'U.S. Bureau of Labor Statistics',
  documentationUrl:opt.dataset==='cbp_state_2023'?
   'https://www.census.gov/programs-surveys/cbp/technical-documentation/record-layouts/state-record-layout.html':
   'https://www.bls.gov/cew/about-data/downloadable-file-layouts/annual/naics-based-annual-layout.htm',
  localFileSha256:createHash('sha256').update(bytes).digest('hex'),
  rawByteCount:bytes.byteLength,rawCsvDataRows:table.records.length,
  matchedRecordCount:rows.length,rows:Object.freeze(rows),
  targetMapVintageVerified:false,
  releaseDateAuthenticated:false,publisherBytesAuthenticated:false,
  recordLayoutVerifiedAgainstLiveBytes:false,
  sourceLicenseApproved:false,sourceCollectionEnabled:false,
  trustedSourceApproval:false,analystAutoRunAllowed:false,
  independentMarketClaims:0,marketDirectionEstablished:false,
  decisionReady:false,publicationEligible:false,productionReady:false,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
 return packet;
}
function safe(x){return String(x).replace(/[<>\r\n\x60|]/g,' ').slice(0,180);}
export function renderOfflineIndustryStatistics(packet){
 if(packet?.mode!==OFFLINE_STATS_MODE||packet.sourceCollectionEnabled!==false||
  packet.trustedSourceApproval!==false||packet.productionReady!==false||
  packet.publicationEligible!==false||packet.decisionReady!==false||
  packet.networkRequests!==0||packet.cloudflareWrites!==0||
  packet.modelCalls!==0)
  throw new TypeError('Only unapproved, offline statistics can be reported');
 const out=[
  '# CHUCK | Industry Statistics — OFFLINE / UNVERIFIED','',
  '**Dataset:** '+safe(packet.dataset),
  '**Published reference year:** '+packet.referenceYear,
  '**Claimed NAICS vintage (NOT independently verified):** '+packet.naicsVintage,
  '**Local file hash:** '+packet.localFileSha256,
  '**CSV rows read:** '+packet.rawCsvDataRows+
   '; **Matching rows:** '+packet.matchedRecordCount,
  '**NAICS filters:** '+packet.requestedCodes.join(', '),'',
  '| Geography | NAICS | Establishments | Employment | Wage/Payroll value |',
  '| --- | --- | ---: | ---: | ---: |',
 ];
 for(const r of packet.rows.slice(0,12)){
  const geo=r.stateFips??r.geographyCode;
  out.push('| '+safe(geo)+' | '+safe(r.naics)+' | '+
   (r.establishments??r.annualAverageEstablishments??'SUPPRESSED')+' | '+
   (r.employment??r.annualAverageEmployment??'SUPPRESSED')+' | '+
   (r.annualPayrollThousandUsd??r.totalAnnualWagesUsd??'SUPPRESSED')+' |');
 }
 if(packet.rows.length>12)out.push('','_Only first 12 records shown._');
 out.push('',
  packet.dataset==='cbp_state_2023'?
  '**CBP payroll unit:** thousands of USD; employment/payroll have publisher noise flags.':
  '**QCEW total wage unit:** USD; annual averages and disclosures must not be treated as CBP mid-March counts.',
  '**Important:** Different surveys, NAICS vintages, suppression rules and reference years MUST NOT be merged automatically. No individual company list is produced.',
  '**Status:** operator-local extract only, NOT authenticated publisher data, not verified trends or active source collection.','');
 return out.join('\n');
}
