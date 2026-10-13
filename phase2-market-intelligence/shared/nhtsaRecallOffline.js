// CHUCK Build 10F: NHTSA recall API request PLANNING and local JSON parsing.
// Never fetch a publisher URL, grant rights, call AI, or change Cloudflare/D1.
import {createHash} from 'node:crypto';

export const NHTSA_RECALL_MODE='chmi-local-nhtsa-recalls-v1';
export const NHTSA_RECALL_PLAN_MODE='chmi-nhtsa-recalls-request-plan-v1';
export const NHTSA_RECALL_MAX_BYTES=65536;
const BASE='https://api.nhtsa.gov/recalls/recallsByVehicle';
const UTC=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const CAMPAIGN=/^\d{2}[A-Z]\d{6}$/;
const DATE=/^\d\d\/\d\d\/\d{4}$/;
const REQUIRED=['Manufacturer','NHTSACampaignNumber','ReportReceivedDate',
 'Component','Summary','Consequence','Remedy'];
const OPTIONAL=['Notes','parkIt','parkOutSide','overTheAirUpdate'];
const TOP=['Count','Message','results'];
function capture(v){
 if(typeof v!=='string'||!UTC.test(v))throw new TypeError('Strict UTC capture time required');
 const ms=Date.parse(v);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==v.slice(0,19))
  throw new TypeError('Invalid UTC capture time');
 return ms;
}
function vehicle({make,model,modelYear,capturedAt}={}){
 const stamp=capture(capturedAt);
 const name=/^[A-Za-z][A-Za-z0-9 .-]{0,45}$/;
 if(typeof make!=='string'||typeof model!=='string'||
  make!==make.trim()||model!==model.trim()||
  !name.test(make)||!name.test(model)||
  !Number.isInteger(modelYear)||modelYear<1950||
  modelYear>Number(new Date(stamp).toISOString().slice(0,4))+1)
  throw new TypeError('Bounded vehicle make, model and modelYear required');
 return {make,model,modelYear,capturedAt};
}
export function planNhtsaRecallRequest(input){
 const v=vehicle(input);
 const url=BASE+'?make='+encodeURIComponent(v.make.toLowerCase())+
  '&model='+encodeURIComponent(v.model.toLowerCase())+
  '&modelYear='+v.modelYear;
 return Object.freeze({
  mode:NHTSA_RECALL_PLAN_MODE,
  declaredPublisher:'U.S. NHTSA',
  documentationUrl:'https://www.nhtsa.gov/nhtsa-datasets-and-apis',
  apiPolicyUrl:'https://api.nhtsa.gov/',
  method:'GET',proposedExactUrl:url,
  vehicle:Object.freeze({make:v.make,model:v.model,modelYear:v.modelYear}),
  asOf:v.capturedAt,scope:'one_make_model_and_model_year',
  intendedPurpose:'risk_context_not_market_demand_or_sales',
  maximumApprovedRequestsPerDay:0,
  executable:false,permissionAndReuseApproved:false,
  sourceCollectionEnabled:false,productionReady:false,
  publisherRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
function asText(v,min,max,label){
 if(typeof v!=='string'||v.length<min||v.length>max||
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v))
  throw new TypeError('Invalid NHTSA recall '+label);
 return v;
}
function receivedDate(value,capMs){
 asText(value,10,10,'received date');
 if(!DATE.test(value))throw new TypeError('Unexpected NHTSA recall date format');
 const [dd,mm,yyyy]=value.split('/').map(Number);
 const date=new Date(Date.UTC(yyyy,mm-1,dd));
 if(date.getUTCFullYear()!==yyyy||date.getUTCMonth()!==mm-1||
  date.getUTCDate()!==dd||date.getTime()>capMs)
  throw new TypeError('Invalid or future NHTSA recall report date');
 return String(yyyy).padStart(4,'0')+'-'+String(mm).padStart(2,'0')+
  '-'+String(dd).padStart(2,'0');
}
function parseJson(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||
  bytes.byteLength>NHTSA_RECALL_MAX_BYTES)
  throw new TypeError('NHTSA local JSON missing or above 64 KiB');
 let text;
 try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
 catch{throw new TypeError('Invalid UTF-8 in local NHTSA JSON');}
 if(text.startsWith('\uFEFF'))text=text.slice(1);
 let data;
 try{data=JSON.parse(text);}
 catch{throw new TypeError('Malformed local NHTSA JSON');}
 if(!data||typeof data!=='object'||Array.isArray(data)||
  Object.keys(data).length!==TOP.length||
  Object.keys(data).some(k=>!TOP.includes(k)))
  throw new TypeError('Unexpected NHTSA response top-level fields');
 if(!Number.isInteger(data.Count)||data.Count<0||data.Count>64||
  !Array.isArray(data.results)||data.results.length!==data.Count)
  throw new TypeError('NHTSA result count mismatch or bound exceeded');
 asText(data.Message,1,200,'message');
 return data;
}
export function parseOfflineNhtsaRecalls(bytes,{make,model,modelYear,capturedAt}={}){
 const query=planNhtsaRecallRequest({make,model,modelYear,capturedAt});
 const capMs=capture(capturedAt),data=parseJson(bytes);
 const ids=new Set(),records=[];
 for(const r of data.results){
  if(!r||typeof r!=='object'||Array.isArray(r)||
   REQUIRED.some(k=>!Object.hasOwn(r,k))||
   Object.keys(r).some(k=>![...REQUIRED,...OPTIONAL].includes(k)))
   throw new TypeError('Unexpected NHTSA recall record fields');
  const id=asText(r.NHTSACampaignNumber,9,9,'campaign number');
  if(!CAMPAIGN.test(id)||ids.has(id))
   throw new TypeError('Invalid or duplicate NHTSA recall campaign');
  ids.add(id);
  const record={
   campaignNumber:id,
   manufacturer:asText(r.Manufacturer,2,180,'manufacturer'),
   reportReceivedDate:receivedDate(r.ReportReceivedDate,capMs),
   component:asText(r.Component,2,220,'component'),
   summary:asText(r.Summary,1,5000,'summary'),
   consequence:asText(r.Consequence,1,5000,'consequence'),
   remedy:asText(r.Remedy,1,5000,'remedy'),
  };
  if(Object.hasOwn(r,'Notes'))
   record.notes=r.Notes===null?null:asText(r.Notes,0,5000,'notes');
  for(const key of ['parkIt','parkOutSide','overTheAirUpdate']){
   if(Object.hasOwn(r,key)){
    if(typeof r[key]!=='boolean')throw new TypeError('Invalid NHTSA recall flag');
    record[key]=r[key];
   }
  }
  records.push(Object.freeze(record));
 }
 records.sort((a,b)=>a.reportReceivedDate.localeCompare(b.reportReceivedDate)||
  a.campaignNumber.localeCompare(b.campaignNumber));
 return Object.freeze({
  mode:NHTSA_RECALL_MODE,
  origin:'unverified_operator_local_json',
  sourceId:'nhtsa_recalls',
  declaredPublisher:'U.S. NHTSA',
  declaredApiDocumentation:query.documentationUrl,
  declaredApiUrl:query.proposedExactUrl,
  declaredVehicle:query.vehicle,
  capturedAt,localJsonSha256:createHash('sha256').update(bytes).digest('hex'),
  rawByteCount:bytes.byteLength,observationCount:records.length,
  records:Object.freeze(records),
  responseDateVerified:false,publisherBytesAuthenticated:false,
  sourceAccessApproved:false,licensedReuseVerified:false,
  independentCorroborationVerified:false,eligibleAutomatedEvidence:0,
  factualMarketClaimsVerified:0,marketDirectionEstablished:false,
  decisionReady:false,publicationEligible:false,
  analystAutoRunAllowed:false,sourceCollectionEnabled:false,
  productionReady:false,networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
function esc(s){return String(s).replace(/[<>\x60\r\n|]/g,' ').replace(/\*/g,' ').slice(0,220);}
export function renderOfflineNhtsaRecallReport(p){
 if(p?.mode!==NHTSA_RECALL_MODE||p.sourceCollectionEnabled!==false||
  p.sourceAccessApproved!==false||p.publicationEligible!==false||
  p.decisionReady!==false||p.networkRequests!==0||
  p.cloudflareWrites!==0||p.modelCalls!==0)
  throw new TypeError('Only unapproved, offline recall packets can be rendered');
 const out=[
  '# CHUCK | NHTSA Recalls — OFFLINE LOCAL JSON ONLY','',
  '**Declared vehicle:** '+esc(p.declaredVehicle.make)+' / '+
   esc(p.declaredVehicle.model)+' / '+p.declaredVehicle.modelYear,
  '**Local capture UTC:** '+p.capturedAt,
  '**Local file SHA-256:** '+p.localJsonSha256,
  '**Recall records parsed:** '+p.observationCount,
  '**Data source authenticated:** NO; **automated collection approved:** NO','',
  '| Campaign | Report received | Component |',
  '| --- | --- | --- |',
 ];
 for(const r of p.records)
  out.push('| '+r.campaignNumber+' | '+r.reportReceivedDate+' | '+esc(r.component)+' |');
 out.push('',
  '**Interpretation:** Counts refer to listed recall campaigns for a selected vehicle make/model/year, not incident rates, safety rankings, consumer demand, sales or investment opportunities.','',
  '**Status: SYNTHETIC OR OPERATOR-SUPPLIED DATA ONLY; NOT VERIFIED EVIDENCE.**','',
  '**Safety:** no API calls, scraping, production D1, Workers, paid models or deployment.','');
 return out.join('\n');
}
export function renderNhtsaRecallPlan(p){
 if(p?.mode!==NHTSA_RECALL_PLAN_MODE||
  p.executable!==false||p.sourceCollectionEnabled!==false||
  p.maximumApprovedRequestsPerDay!==0||p.publisherRequests!==0||
  p.cloudflareWrites!==0||p.modelCalls!==0)
  throw new TypeError('Only disabled NHTSA request plans can be reported');
 return [
  '# CHUCK | NHTSA Recall Request PLAN ONLY','',
  '**Proposed GET (NOT executed):** '+p.proposedExactUrl,
  '**Official documentation:** '+p.documentationUrl,
  '**API policy:** '+p.apiPolicyUrl,
  '**Status:** API method and terms review pending; no API request permitted.','',
 ].join('\n');
}
