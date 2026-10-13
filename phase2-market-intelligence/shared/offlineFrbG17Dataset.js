// CHUCK Build 10B: bounded, offline, source-specific Federal Reserve G.17 CSV reader.
// Validates local file shape; DOES NOT authenticate publishers, verify rights,
// authorize fetching, establish evidence, call AI, or touch Cloudflare/D1.
import {createHash} from 'node:crypto';

export const FRB_G17_MODE='chmi-local-frb-g17-normalized-v1';
export const FRB_G17_MAX_BYTES=65536;
const HEADER=['Description:','Unit:','Multiplier:','Currency:',
 'Unique Identifier:','Series Name:'];
const SERIES=Object.freeze([
 ['MVA.TOTASS.S','Total motor vehicle assemblies; s.a.'],
 ['MVA.AUTOAS.S','Auto assemblies; s.a.'],
 ['MVA.TRUCKS.S','Truck assemblies; s.a.'],
 ['MVA.LTTRCK.S','Light truck assemblies; s.a.'],
 ['MVA.HMTRCK.S','Heavy and medium truck assemblies; s.a.'],
 ['MVA.AUTLTT.S','Autos and light truck assemblies; s.a.'],
]);
const EXPECTED=new Map(SERIES);
const MONTH=/^(?:19|20)\d\d-(?:0[1-9]|1[0-2])$/;
const UTC=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const NUMBER=/^(?:0|[1-9]\d{0,3})\.\d{4}$/;
function capturedTime(time){
 if(typeof time!=='string'||!UTC.test(time))
  throw new TypeError('A strict UTC local capture time is required');
 const ms=Date.parse(time);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==time.slice(0,19))
  throw new TypeError('Invalid UTC local capture time');
 return ms;
}
function csvRows(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||
  bytes.byteLength>FRB_G17_MAX_BYTES)
  throw new TypeError('G.17 CSV is missing or exceeds 64 KiB');
 let source;
 try{source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
 catch{throw new TypeError('Invalid G.17 CSV UTF-8');}
 if(source.startsWith('\uFEFF'))source=source.slice(1);
 source=source.replace(/\r\n/g,'\n');
 if(/[\r\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(source))
  throw new TypeError('G.17 CSV contains disallowed control characters');
 const rows=[];let row=[],field='',mode='start';
 function pushField(){
  if(field.length>320)throw new TypeError('Overlong G.17 CSV cell');
  row.push(field);field='';mode='start';
  if(row.length>1006)throw new TypeError('Too many G.17 CSV columns');
 }
 function pushRow(){
  pushField();rows.push(row);row=[];
  if(rows.length>7)throw new TypeError('Unexpected extra G.17 CSV series');
 }
 for(let i=0;i<source.length;i++){
  const ch=source[i];
  if(mode==='quoted'){
   if(ch==='"'){
    if(source[i+1]==='"'){field+='"';i++;}
    else mode='closed';
   }else if(ch==='\n')throw new TypeError('Multiline quoted cells are disallowed');
   else field+=ch;
  }else if(ch===','){
   pushField();
  }else if(ch==='\n'){
   pushRow();
  }else if(mode==='closed'){
   throw new TypeError('Invalid CSV characters after closing quote');
  }else if(ch==='"'){
   if(mode!=='start')throw new TypeError('Unescaped quote in G.17 CSV');
   mode='quoted';
  }else{
   field+=ch;mode='plain';
  }
  if(field.length>320)throw new TypeError('Overlong G.17 CSV cell');
 }
 if(mode==='quoted')throw new TypeError('Unterminated quoted G.17 cell');
 if(mode!=='start'||row.length||field)pushRow();
 if(rows.length!==7)throw new TypeError('Expected exactly six G.17 data series');
 return rows;
}
function monthNumber(value){
 if(typeof value!=='string'||!MONTH.test(value))
  throw new TypeError('Invalid G.17 monthly header');
 return Number(value.slice(0,4))*12+Number(value.slice(5,7))-1;
}
export function parseOfflineFrbG17Csv(bytes,{capturedAt}={}){
 const captureMs=capturedTime(capturedAt);
 const rows=csvRows(bytes);
 const header=rows[0];
 if(header.length<18||header.length>1006||
  HEADER.some((item,i)=>header[i]!==item))
  throw new TypeError('Unexpected G.17 CSV header or history length');
 const months=header.slice(HEADER.length);
 if(months.length<12||months.length>1000)
  throw new TypeError('Unexpected number of G.17 monthly periods');
 let lastIndex=null;
 for(const m of months){
  const n=monthNumber(m);
  if(lastIndex!==null&&n!==lastIndex+1)
   throw new TypeError('G.17 months must be contiguous and unique');
  lastIndex=n;
 }
 const capturedMonth=new Date(captureMs).toISOString().slice(0,7);
 if(lastIndex>monthNumber(capturedMonth))
  throw new TypeError('File contains months after local capture time');
 const seen=new Set(),series=[],observations=[];
 for(const data of rows.slice(1)){
  if(data.length!==header.length)
   throw new TypeError('G.17 series width does not match the header');
  const [description,unit,multiplier,currency,identifier,seriesId]=data;
  if(!EXPECTED.has(seriesId)||seen.has(seriesId)||
   description!==EXPECTED.get(seriesId)||
   unit!=='Number'||multiplier!=='1000000'||currency!=='NA'||
   identifier!=='G17/MVA/'+seriesId)
   throw new TypeError('Unexpected, duplicate or modified G.17 series metadata');
  seen.add(seriesId);
  let first=null,latest=null,observedCount=0,hasStarted=false;
  for(let j=0;j<months.length;j++){
   const value=data[HEADER.length+j];
   if(value===''){
    if(hasStarted)throw new TypeError('Interior/trailing missing G.17 observation');
    continue;
   }
   if(!NUMBER.test(value))
    throw new TypeError('Invalid G.17 decimal observation');
   hasStarted=true;observedCount++;
   const entry=Object.freeze({seriesId,month:months[j],valueAsReported:value});
   observations.push(entry);
   if(first===null)first=months[j];
   latest=entry;
  }
  if(latest===null||latest.month!==months.at(-1))
   throw new TypeError('G.17 series has no current-period observation');
  series.push(Object.freeze({
   seriesId,description,fileUnit:unit,multiplier,
   currency,uniqueIdentifier:identifier,
   firstObservedMonth:first,lastObservedMonth:latest.month,
   observedCount,leadingMissingMonths:months.length-observedCount,
   latestValueAsReported:latest.valueAsReported,
  }));
 }
 if(seen.size!==SERIES.length)
  throw new TypeError('Incomplete or repeated G.17 series identifiers');
 // Sort deterministically for future reproducibility even if source row order changes.
 series.sort((a,b)=>SERIES.findIndex(x=>x[0]===a.seriesId)-
  SERIES.findIndex(x=>x[0]===b.seriesId));
 observations.sort((a,b)=>a.month.localeCompare(b.month)||
  a.seriesId.localeCompare(b.seriesId));
 return Object.freeze({
  mode:FRB_G17_MODE,
  origin:'operator_uploaded_csv',
  declaredSourceId:'source_us_fed_motor_assemblies',
  declaredPublisher:'Federal Reserve Board, G.17 Table 3',
  declaredReleaseReference:'https://www.federalreserve.gov/releases/g17/current/table3.htm',
  capturedAt,rawCsvSha256:createHash('sha256').update(bytes).digest('hex'),
  rawByteCount:bytes.byteLength,
  earliestMonth:months[0],latestMonth:months.at(-1),monthCount:months.length,
  fileMultiplier:'1000000',fileUnit:'Number',
  series:Object.freeze(series),
  observationCount:observations.length,
  observations:Object.freeze(observations),
  sourcePublicationDateInCsv:null,
  publisherAuthenticityVerified:false,
  publicationDateVerified:false,licensedReuseVerified:false,
  robotsApprovalVerified:false,approvedCollectionEndpoint:false,
  sourceAccessApproved:false,eligibleAutomatedEvidence:0,
  factualMarketClaimsVerified:0,marketDirectionEstablished:false,
  decisionReady:false,publicationEligible:false,analystAutoRunAllowed:false,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
function safeText(s){return String(s).replace(/[<>\x60\r\n]/g,' ');}
export function renderOfflineFrbG17Report(packet){
 if(!packet||packet.mode!==FRB_G17_MODE||
  packet.decisionReady!==false||packet.publicationEligible!==false||
  packet.analystAutoRunAllowed!==false||packet.eligibleAutomatedEvidence!==0||
  packet.networkRequests!==0||packet.cloudflareWrites!==0||packet.modelCalls!==0)
  throw new TypeError('Only nonpublishable offline G.17 datasets may be reported');
 const out=[
  '# CHUCK | Federal Reserve G.17 CSV - LOCAL DATA PARSED (UNVERIFIED)','',
  '**Declared publisher:** '+packet.declaredPublisher,
  '**Operator file captured UTC:** '+packet.capturedAt,
  '**CSV SHA-256:** '+packet.rawCsvSha256,
  '**Rows parsed:** '+packet.series.length+' series; '+packet.monthCount+' months; '+
   packet.observationCount+' populated values',
  '**Monthly columns:** '+packet.earliestMonth+' to '+packet.latestMonth,
  '**File unit:** '+packet.fileUnit+'; **file multiplier:** '+packet.fileMultiplier,
  '**Publisher release date in CSV:** absent / unknown','',
  '## Most recent values as recorded in the CSV','',
  '| Series | Month | Reported value |',
  '| --- | --- | ---: |',
 ];
 for(const s of packet.series)
  out.push('| '+safeText(s.description)+' | '+s.lastObservedMonth+' | '+
   s.latestValueAsReported+' |');
 out.push('','## Readiness boundaries','',
  '- CSV structure, decimal values, date continuity and known series IDs were validated locally.',
  '- Uploaded bytes are NOT cryptographically authenticated to the Federal Reserve website.',
  '- These are local dataset values, NOT validated market claims or investment opportunities.',
  '- Official release date, licensing, robots and machine-download permissions are NOT verified by this CSV.',
  '- Raw rate units, revisions and changes must be interpreted against publisher documentation.',
  '- No publisher fetch, D1 write, Worker deployment, AI call, market recommendation or publication was enabled.','',
  '**Status: NOT READY FOR AUTOMATED ANALYSIS.**','');
 return out.join('\n');
}
