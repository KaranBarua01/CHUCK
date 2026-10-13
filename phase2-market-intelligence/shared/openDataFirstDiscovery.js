// CHUCK open-data-first discovery planner. No fetches, approvals, database or AI.
// Public API documentation is NOT an automatic authorization to collect/reuse.
import {validateResearchRequest,SIGNAL_TYPES} from './contracts.js';

export const OPEN_DATA_CATALOG_VERSION='chmi-open-data-catalog-v1';
export const OPEN_DATA_PLAN_MODE='chmi-open-data-discovery-plan-v1';
const FIELDS=['id','name','publisher','marketTags','regions','signals',
 'documentationUrl','termsUrl','access','reuse','sourceStatus','interpretation'];
const DOC_HOSTS=new Set([
 'datahelpdesk.worldbank.org','data.worldbank.org',
 'vpic.nhtsa.dot.gov','www.nhtsa.gov','www.bls.gov','www.census.gov',
]);
const REUSE=new Set([
 'default_cc_by_review_dataset_exceptions',
 'published_public_access_check_reuse',
]);
const LENS=Object.freeze({
 demand:'Look for quantified demand trends and identify which source measures actual demand',
 capacity:'Review documented production or labor-capacity measures and their limitations',
 supply:'Look for inventory, shipment or logistics evidence; flag unmeasured supply gaps',
 cost:'Check prices and wage indicators against appropriate units, time periods and coverage',
 policy:'Identify official rule or compliance change, including effective dates',
 technology:'Check vehicle/product specifications; never infer adoption from a catalog entry',
 risk:'Seek adverse indicators and counter-evidence, without treating incident counts as rates',
 confidence_context:'Record methodologies, publication lags, revisions and contrary explanations',
});
function keys(obj,allowed,label){
 if(!obj||typeof obj!=='object'||Array.isArray(obj)||
  Object.keys(obj).length!==allowed.length||
  Object.keys(obj).some(k=>!allowed.includes(k)))
  throw new TypeError('Invalid '+label+' shape');
}
function line(v,min,max){
 return typeof v==='string'&&v===v.trim()&&v.length>=min&&v.length<=max&&
  !/[\u0000-\u001f\u007f<>\x60]/.test(v);
}
function tags(v,max){
 return Array.isArray(v)&&v.length>=1&&v.length<=max&&
  v.every(s=>line(s,1,120))&&new Set(v.map(s=>s.toLowerCase())).size===v.length;
}
function url(v){
 if(typeof v!=='string'||v.length>350)return false;
 try{
  const u=new URL(v);
  return u.protocol==='https:'&&DOC_HOSTS.has(u.hostname)&&
   !u.port&&!u.username&&!u.password&&!u.hash&&!u.search&&
   u.href===v&&!v.includes('\\')&&!/%[0-9a-f]{2}/i.test(v);
 }catch{return false;}
}
function time(v){
 if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v))
  throw new TypeError('Strict UTC as-of timestamp required');
 const ms=Date.parse(v);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==v.slice(0,19))
  throw new TypeError('Invalid UTC as-of timestamp');
}
function matches(tags,value){
 return tags.includes('*')||tags.some(s=>s.toLowerCase()===value.toLowerCase());
}
function validateCatalog(catalog){
 keys(catalog,['version','sources'],'open data catalog');
 if(catalog.version!==OPEN_DATA_CATALOG_VERSION||
  !Array.isArray(catalog.sources)||catalog.sources.length<1||
  catalog.sources.length>12)
  throw new TypeError('Unexpected open data catalog version or count');
 const seen=new Set();
 for(const item of catalog.sources){
  keys(item,FIELDS,'open data source');
  if(!/^[a-z][a-z0-9_]{2,55}$/.test(item.id)||seen.has(item.id)||
   !line(item.name,4,120)||!line(item.publisher,4,160)||
   !line(item.interpretation,40,350)||
   !tags(item.marketTags,12)||!tags(item.regions,12)||
   !tags(item.signals,8)||item.signals.some(s=>!SIGNAL_TYPES.includes(s))||
   !url(item.documentationUrl)||!url(item.termsUrl)||
   !['no_signup_public_api','public_bulk_csv'].includes(item.access)||
   !REUSE.has(item.reuse)||item.sourceStatus!=='candidate_only')
   throw new TypeError('Invalid, unsupported or unreviewed open data candidate');
  seen.add(item.id);
 }
}
export function planOpenDataSources({catalog,research,asOf}={}){
 const request=validateResearchRequest(research);
 time(asOf);
 validateCatalog(catalog);
 const relevant=catalog.sources.filter(x=>
  matches(x.marketTags,request.market)&&matches(x.regions,request.region));
 const selected=relevant
  .map(item=>({item,signals:item.signals.filter(x=>request.signalTypes.includes(x))}))
  .filter(x=>x.signals.length)
  .slice(0,request.maxSources);
 const items=selected.map(({item,signals})=>Object.freeze({
  id:item.id,name:item.name,publisher:item.publisher,
  signals:Object.freeze(signals),
  documentationUrl:item.documentationUrl,termsUrl:item.termsUrl,
  interpretation:item.interpretation,
  publishedAccessRequirement:item.access,publishedReuseDescription:item.reuse,
  proposedMethod:item.access==='public_bulk_csv'?
   'operator_supplied_offline_csv':'documented_public_api',
  accessAndReuseFullyVerified:false,exactEndpointApproved:false,
  automaticCollectionEnabled:false,eligibleAutomatedEvidence:0,
  outreachPlanned:false,
 }));
 const covered=new Set(items.flatMap(x=>x.signals));
 const gaps=request.signalTypes.filter(x=>!covered.has(x));
 const lenses=request.signalTypes.map(signal=>Object.freeze({
  signal,question:LENS[signal],executed:false,
 }));
 const packet={
  mode:OPEN_DATA_PLAN_MODE,version:OPEN_DATA_CATALOG_VERSION,
  asOf,market:request.market,region:request.region,
  researchQuestion:request.question,
  requestedSignals:Object.freeze([...request.signalTypes]),
  lenses:Object.freeze(lenses),sources:Object.freeze(items),
  uncoveredSignals:Object.freeze(gaps),
  counterEvidence:'Look for contradictory trends, release revisions and alternative explanations.',
  summary:Object.freeze({
   reviewedCandidateCount:items.length,coveredSignals:covered.size,
   missingSignals:gaps.length,approvedCollectionEndpoints:0,
   verifiedClaims:0,
  }),
  status:'OPEN_DATA_SOURCES_PENDING_DOCUMENTED_TERMS_REVIEW',
  requiresIndividualPermissionRequest:false,
  outreachPlanned:false,collectorEnabled:false,analystEnabled:false,
  productionReady:false,publicationEligible:false,decisionReady:false,
  providerRequests:0,publisherRequests:0,cloudflareWrites:0,modelCalls:0,
 };
 return Object.freeze(packet);
}
const esc=s=>String(s).replace(/[<>\x60\r\n]/g,' ').replace(/[|]/g,'/');
export function renderOpenDataPlan(p){
 if(p?.mode!==OPEN_DATA_PLAN_MODE||
  p.status!=='OPEN_DATA_SOURCES_PENDING_DOCUMENTED_TERMS_REVIEW'||
  p.collectorEnabled!==false||p.analystEnabled!==false||
  p.productionReady!==false||p.publicationEligible!==false||
  p.decisionReady!==false||p.requiresIndividualPermissionRequest!==false||
  p.outreachPlanned!==false||p.providerRequests!==0||
  p.publisherRequests!==0||p.cloudflareWrites!==0||p.modelCalls!==0)
  throw new TypeError('Only non-executable open data discovery plans are reportable');
 const out=[
  '# CHUCK | Open-Data-First Search Plan (OFFLINE ONLY)','',
  '**Market:** '+esc(p.market)+'; **Region:** '+esc(p.region),
  '**Question:** '+esc(p.researchQuestion),
  '**As of UTC:** '+esc(p.asOf),
  '**Status:** Candidate APIs for published-terms review, NOT active collectors.','',
  '## Multiple research angles','',
 ];
 for(const l of p.lenses)out.push('- **'+esc(l.signal)+'**: '+esc(l.question));
 out.push('- **counter-evidence**: '+esc(p.counterEvidence),'',
  '## No-signup public API and downloadable CSV candidates','');
 if(!p.sources.length)out.push('No documented no-signup candidates match this market, region and signals.','');
 for(const s of p.sources){
  out.push('### '+esc(s.name),'',
   '- **Signals:** '+s.signals.map(esc).join(', '),
   '- **Documentation:** '+s.documentationUrl,
   '- **Published terms:** '+s.termsUrl,
   '- **Relevant interpretation:** '+esc(s.interpretation),
   '- **Reuse review:** '+esc(s.publishedReuseDescription)+
    '; exact dataset rights, endpoint, quotas and response limits pending.',
   '- **Approval:** NONE. Automatic collection disabled.','');
 }
 out.push('## Missing research lenses','');
 if(!p.uncoveredSignals.length)out.push('Every requested lens has a candidate, but none is verified evidence.');
 else for(const x of p.uncoveredSignals)out.push('- '+esc(x)+': no matching curated source');
 out.push('',
  '**Policy:** Prefer openly documented machine APIs and compatible published reuse licences. Skip restricted, unclear, login-only or individually permissioned sources. Do not scrape search result pages. No publisher outreach is planned.','',
  '**Safety:** No network requests, paid APIs, Cloudflare/D1 writes, model calls, collector activation, or conclusions.','');
 return out.join('\n');
}
