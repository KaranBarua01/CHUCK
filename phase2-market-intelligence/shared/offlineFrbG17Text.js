// CHUCK Build 10D: operator-supplied G.17 Table 3 fixed-width text, OFFLINE ONLY.
// No network access, source authentication, rights approval, D1, or AI activity.
import {createHash} from 'node:crypto';

export const FRB_G17_TEXT_MODE='chmi-local-frb-g17-text-normalized-v1';
export const FRB_G17_TEXT_MAX_BYTES=65536;
const CSV_MODE='chmi-local-frb-g17-normalized-v1';
const SERIES=Object.freeze([
 ['TOTASS','Total motor vehicle assemblies','MVA.TOTASS.S','Total motor vehicle assemblies; s.a.'],
 ['AUTOAS','Auto assemblies','MVA.AUTOAS.S','Auto assemblies; s.a.'],
 ['TRUCKS','Truck assemblies','MVA.TRUCKS.S','Truck assemblies; s.a.'],
 ['LTTRCK','Light truck assemblies','MVA.LTTRCK.S','Light truck assemblies; s.a.'],
 ['HMTRCK','Heavy and medium truck assemblies','MVA.HMTRCK.S','Heavy and medium truck assemblies; s.a.'],
 ['AUTLTT','Autos and light truck assemblies','MVA.AUTLTT.S','Autos and light truck assemblies; s.a.'],
]);
const YEAR=/^(?:19|20)\d\d$/;
const DECIMAL=/^(?:0|[1-9]\d{0,3})\.\d{4}$/;
const UTC=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const monthNumber=s=>Number(s.slice(0,4))*12+Number(s.slice(5))-1;
function captureTime(capturedAt){
 if(typeof capturedAt!=='string'||!UTC.test(capturedAt))
  throw new TypeError('A strict UTC local capture time is required');
 const ms=Date.parse(capturedAt);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==capturedAt.slice(0,19))
  throw new TypeError('Invalid UTC local capture time');
 return new Date(ms).toISOString().slice(0,7);
}
function decode(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>FRB_G17_TEXT_MAX_BYTES)
  throw new TypeError('G.17 text is missing or exceeds 64 KiB');
 let source;
 try{source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
 catch{throw new TypeError('Invalid G.17 text UTF-8');}
 if(source.startsWith('\uFEFF'))source=source.slice(1);
 if(/[^\x09\x0a\x0d\x20-\x7e]/.test(source))
  throw new TypeError('G.17 text contains non-ASCII or control characters');
 if(/\r(?!\n)/.test(source))throw new TypeError('Invalid G.17 line endings');
 const lines=source.replace(/\r\n/g,'\n').split('\n');
 if(lines.at(-1)==='')lines.pop();
 if(lines.length<12||lines.length>512||lines.some(x=>!x||x.length>256))
  throw new TypeError('Unexpected G.17 text line count or blank/overlong line');
 return lines;
}
export function parseOfflineFrbG17Text(bytes,{capturedAt}={}){
 const capturedMonth=captureTime(capturedAt);
 const lines=decode(bytes);
 const series=[],observations=[];
 let lineIndex=0;
 for(const [code,title,seriesId,description] of SERIES){
  if(lines[lineIndex++]!==`"${code}: ${title}"`)
   throw new TypeError('Missing, repeated or reordered G.17 series heading');
  let priorYear=null,priorWidth=null,first=null,last=null,count=0;
  while(lineIndex<lines.length&&!lines[lineIndex].includes(': ')){
   const fields=lines[lineIndex++].trimEnd().split(/[ \t]+/);
   if(fields.length<3||fields.length>14||fields[0]!==`"${code}"`||
    !YEAR.test(fields[1]))
    throw new TypeError('Invalid G.17 series row identity or width');
   const year=Number(fields[1]);
   if(year<1967||(priorYear!==null&&year!==priorYear+1)||
    (priorWidth!==null&&priorWidth!==12))
    throw new TypeError('G.17 years must be continuous with full prior years');
   const vals=fields.slice(2);
   if(vals.length>12)throw new TypeError('Too many G.17 monthly values');
   for(let j=0;j<vals.length;j++){
    const value=vals[j];
    if(!DECIMAL.test(value))throw new TypeError('Invalid G.17 decimal observation');
    const month=`${year}-${String(j+1).padStart(2,'0')}`;
    if(monthNumber(month)>monthNumber(capturedMonth))
     throw new TypeError('G.17 text contains a future month');
    if(first===null)first=month;
    last=month;count++;
    observations.push(Object.freeze({seriesId,month,valueAsReported:value}));
   }
   priorYear=year;priorWidth=vals.length;
   if(count>1000)throw new TypeError('G.17 text series exceeds 1000 months');
  }
  if(count<1)throw new TypeError('G.17 text series is empty');
  series.push(Object.freeze({
   seriesId,description,originalTextCode:code,
   firstObservedMonth:first,lastObservedMonth:last,observedCount:count,
   latestValueAsReported:observations.at(-1).valueAsReported,
  }));
 }
 if(lineIndex!==lines.length)
  throw new TypeError('Trailing or unknown G.17 text records');
 const first=series[0].firstObservedMonth,last=series[0].lastObservedMonth;
 const monthCount=monthNumber(last)-monthNumber(first)+1;
 if(monthCount<12||monthCount>1000||
  series.some(s=>s.lastObservedMonth!==last||
   monthNumber(s.firstObservedMonth)<monthNumber(first)))
  throw new TypeError('Inconsistent or insufficient G.17 monthly coverage');
 const normalized=series.map(s=>Object.freeze({
  ...s,leadingMissingMonths:monthNumber(s.firstObservedMonth)-monthNumber(first),
 }));
 observations.sort((a,b)=>a.month.localeCompare(b.month)||
  a.seriesId.localeCompare(b.seriesId));
 return Object.freeze({
  mode:FRB_G17_TEXT_MODE,origin:'operator_uploaded_text',
  declaredSourceId:'source_us_fed_motor_assemblies',
  declaredPublisher:'Federal Reserve Board, G.17 Table 3',
  declaredReleaseReference:'https://www.federalreserve.gov/releases/g17/current/table3.htm',
  declaredTextEndpoint:'https://www.federalreserve.gov/releases/g17/Current/ipdisk/auto_sa.txt',
  capturedAt,rawTextSha256:createHash('sha256').update(bytes).digest('hex'),
  rawByteCount:bytes.byteLength,earliestMonth:first,latestMonth:last,monthCount,
  fileUnit:null,fileMultiplier:null, // Not encoded in the TXT bytes.
  unitsFromSeparateDocumentation:'millions of units, seasonally adjusted annual rate',
  series:Object.freeze(normalized),observationCount:observations.length,
  observations:Object.freeze(observations),
  sourcePublicationDateInText:null,
  publisherAuthenticityVerified:false,publicationDateVerified:false,
  licensedReuseVerified:false,robotsApprovalVerified:false,
  approvedCollectionEndpoint:false,sourceAccessApproved:false,
  eligibleAutomatedEvidence:0,factualMarketClaimsVerified:0,
  marketDirectionEstablished:false,decisionReady:false,
  publicationEligible:false,analystAutoRunAllowed:false,
  sourceCollectionEnabled:false,trustedSourceApproval:false,
  productionReady:false,networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}

// Compare independently supplied local TEXT and CSV packets; never invent an
// official authenticity finding from matching self-reported values.
export function compareFrbG17TextToCsv(textPacket,csvPacket){
 if(textPacket?.mode!==FRB_G17_TEXT_MODE||csvPacket?.mode!==CSV_MODE||
  textPacket.publisherAuthenticityVerified!==false||
  csvPacket.publisherAuthenticityVerified!==false)
  throw new TypeError('Expected unapproved G.17 text and CSV parse results');
 const textMap=new Map(textPacket.observations.map(x=>[x.seriesId+'|'+x.month,x.valueAsReported]));
 const csvMap=new Map(csvPacket.observations.map(x=>[x.seriesId+'|'+x.month,x.valueAsReported]));
 if(textMap.size!==textPacket.observationCount||csvMap.size!==csvPacket.observationCount)
  throw new TypeError('Duplicate G.17 comparison keys');
 let mismatchCount=0;const mismatchExamples=[];
 for(const key of [...new Set([...textMap.keys(),...csvMap.keys()])].sort()){
  const a=textMap.get(key),b=csvMap.get(key);
  if(a===b)continue;
  mismatchCount++;
  if(mismatchExamples.length<12){
   const [seriesId,month]=key.split('|');
   mismatchExamples.push(Object.freeze({seriesId,month,
    textValue:a??null,csvValue:b??null}));
  }
 }
 return Object.freeze({
  mode:'chmi-local-frb-g17-cross-format-comparison-v1',
  match:mismatchCount===0,mismatchCount,
  mismatchExamples:Object.freeze(mismatchExamples),
  textSha256:textPacket.rawTextSha256,csvSha256:csvPacket.rawCsvSha256,
  textObservationCount:textPacket.observationCount,
  csvObservationCount:csvPacket.observationCount,
  authenticatedPublisherBytes:false,verifiedMarketEvidence:0,
  sourceCollectionEnabled:false,publicationEligible:false,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
export function renderOfflineFrbG17TextReport(packet,comparison=null){
 if(packet?.mode!==FRB_G17_TEXT_MODE||packet.publicationEligible!==false||
  packet.sourceCollectionEnabled!==false||packet.trustedSourceApproval!==false||
  packet.networkRequests!==0||packet.cloudflareWrites!==0||packet.modelCalls!==0)
  throw new TypeError('Only blocked, offline G.17 text packets may be reported');
 const out=[
  '# CHUCK | G.17 Historical TXT — OFFLINE / NOT APPROVED','',
  '**Local file SHA-256:** '+packet.rawTextSha256,
  '**Captured at (operator UTC):** '+packet.capturedAt,
  '**Observed coverage:** '+packet.earliestMonth+' to '+packet.latestMonth,
  '**Parsed:** '+packet.series.length+' series; '+packet.monthCount+' months; '+
   packet.observationCount+' exact decimal observations',
  '**Source release date in file:** absent',
  '**Measurement units in file:** absent (publisher page describes millions of units, SAAR)','',
  '| Series | First month | Latest month | Latest decimal |',
  '| --- | --- | --- | ---: |',
 ];
 for(const s of packet.series)out.push('| '+s.originalTextCode+' | '+
  s.firstObservedMonth+' | '+s.lastObservedMonth+' | '+s.latestValueAsReported+' |');
 out.push('');
 if(comparison){
  if(comparison.mode!=='chmi-local-frb-g17-cross-format-comparison-v1'||
   comparison.sourceCollectionEnabled!==false)
   throw new TypeError('Invalid local CSV comparison');
  out.push('**Local CSV comparison:** '+(comparison.match?'EXACT DATA MATCH':'MISMATCH')+
   '; differing series/month entries: '+comparison.mismatchCount,
   '**CSV SHA-256:** '+comparison.csvSha256);
  for(const x of comparison.mismatchExamples)
   out.push('- '+x.seriesId+' '+x.month+': text '+(x.textValue??'MISSING')+
    ', CSV '+(x.csvValue??'MISSING'));
 }else out.push('**Local CSV comparison:** NOT PERFORMED (no CSV supplied)');
 out.push('','- Neither upload is authenticated against publisher-hosted bytes.',
  '- Source rights, automated access and independent release approval remain unresolved.',
  '- No networking, Cloudflare/D1 writes, Worker deployment or AI calls.',
  '**STATUS: NOT READY FOR AUTOMATED COLLECTION OR ANALYSIS.**','');
 return out.join('\n');
}
