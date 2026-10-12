// Build 07C.1: bounded, provenance-linked TERM memory (NOT factual knowledge).
// Pure, deterministic. Nothing here fetches sources, approves crawler access,
// verifies real-world claims, writes D1, or calls a language model.
import {prioritizeTermCandidates} from './marketTermQuality.js';

export const TERM_MEMORY_VERSION='chmi-local-terms-v1';
export const TERM_MEMORY_LIMITS=Object.freeze({
 maxEntries:150,maxObservationsPerTerm:4,maxCandidatesPerRun:12,
 maxInputCards:30,maxTermLength:72,
});
const ENTRY=['market','region','term','status','firstSeen','lastSeen','reviewedAt','observations'];
const OBS=['sourceId','publisher','url','capturedAt','context'];
const STOP=new Set(('a an and are as at be been by can for from has have how in into is it its '+
 'more new news of on or over report reports rise rises rising says see shows some than that the their '+
 'this to today under update updated with year years your market markets industry industries '+
 'review growth opportunity outlook analysis example fictional about amid amid ongoing following '+
 'future according where which what when why after before near still during potential possible '+
 'first last major smaller larger latest overview higher lower high low').split(' '));
const DATE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const TERM=/^[\p{L}\p{N}](?:[\p{L}\p{N} -]{0,70}[\p{L}\p{N}])?$/u;
const SCOPE=/^[^\u0000-\u001f\u007f<>]{2,120}$/;
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&
 Object.keys(o).length===keys.length&&Object.keys(o).every(k=>keys.includes(k));
function utc(value){
 if(typeof value!=='string'||!DATE.test(value))throw new TypeError('Invalid term memory UTC timestamp');
 const n=Date.parse(value);
 if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,19)!==value.slice(0,19))
  throw new TypeError('Invalid term memory UTC calendar date');
 return n;
}
const scope=value=>{
 if(typeof value!=='string'||value!==value.trim()||!SCOPE.test(value))
  throw new TypeError('Invalid term memory market or region');
 return value.toLowerCase().replace(/\s+/g,' ');
};
function termKey(value){
 if(typeof value!=='string')throw new TypeError('Term must be a string');
 const key=value.toLowerCase().replace(/\s+/g,' ').trim();
 if(key.length<3||key.length>TERM_MEMORY_LIMITS.maxTermLength||!TERM.test(key)||
   key.split(' ').some(w=>w.length>36))
  throw new TypeError('Invalid term text');
 return key;
}
function sourceObservation(o){
 if(!exact(o,OBS)||typeof o.sourceId!=='string'||!/^(?:source_manual_|source_discovery_)[a-z0-9_]{3,45}$/.test(o.sourceId)||
  typeof o.publisher!=='string'||o.publisher.length<3||o.publisher.length>160||
  typeof o.url!=='string'||!/^https:\/\/[A-Za-z0-9.-]+\/[^<>\s]{0,2000}$/.test(o.url)||
  typeof o.context!=='string'||o.context.length<3||o.context.length>240||
  /[\u0000-\u001f\u007f<>]/.test(o.context))
  throw new TypeError('Invalid provenance in term memory');
 utc(o.capturedAt);
 return Object.freeze({...o});
}
export function emptyTermMemory(){
 return Object.freeze({version:TERM_MEMORY_VERSION,entries:Object.freeze([])});
}
export function validateTermMemory(memory){
 if(!exact(memory,['version','entries'])||memory.version!==TERM_MEMORY_VERSION||
  !Array.isArray(memory.entries)||memory.entries.length>TERM_MEMORY_LIMITS.maxEntries)
  throw new TypeError('Invalid term memory schema, version or size');
 const seen=new Set();
 const entries=memory.entries.map(entry=>{
  if(!exact(entry,ENTRY)||typeof entry.market!=='string'||
    typeof entry.region!=='string'||typeof entry.term!=='string'||
    !['pending','approved','ignored'].includes(entry.status)||
    !Array.isArray(entry.observations)||entry.observations.length<1||
    entry.observations.length>TERM_MEMORY_LIMITS.maxObservationsPerTerm)
   throw new TypeError('Invalid term memory entry');
  const mk=scope(entry.market),rg=scope(entry.region),term=termKey(entry.term);
  if(entry.market!==mk||entry.region!==rg||entry.term!==term)
   throw new TypeError('Term memory keys must be normalized');
  const key=mk+'\n'+rg+'\n'+term;
  if(seen.has(key))throw new TypeError('Duplicate term memory key');
  seen.add(key);
  if(utc(entry.firstSeen)>utc(entry.lastSeen)||
   (entry.reviewedAt!==null&&utc(entry.reviewedAt)<utc(entry.firstSeen))||
   (entry.status==='pending'&&entry.reviewedAt!==null)||
   (entry.status!=='pending'&&entry.reviewedAt===null))
   throw new TypeError('Inconsistent term memory review or capture dates');
  const sourceKeys=new Set();
  const observations=entry.observations.map(item=>{
    const safe=sourceObservation(item);
    const sourceKey=safe.sourceId+'\n'+safe.url;
    if(sourceKeys.has(sourceKey))throw new TypeError('Duplicate term memory provenance');
    sourceKeys.add(sourceKey);
    return safe;
  });
  return Object.freeze({...entry,observations:Object.freeze(observations)});
 });
 return Object.freeze({version:TERM_MEMORY_VERSION,entries:Object.freeze(entries)});
}
function tokens(s){
 return [...s.matchAll(/[\p{L}][\p{L}\p{N}]*(?:-[\p{L}\p{N}]+)*/gu)]
 .map(x=>x[0]).filter(x=>x.length<=36);
}
function fragments(card){
 const phrases=new Map();
 const add=(raw,score)=>{
  let key;
  try{key=termKey(raw);}catch{return;}
  const words=key.split(' ');
  if(words.some(w=>STOP.has(w))||STOP.has(words[0])||
    STOP.has(words.at(-1)))return;
  const before=phrases.get(key)??0;
  phrases.set(key,Math.max(before,score));
 };
 const words=tokens(card.title);
 for(let n=2;n<=3;n++){
  for(let j=0;j+n<=words.length;j++){
   const slice=words.slice(j,j+n);
   const score=3+n+(slice.some(w=>w.includes('-'))?8:0)+
    (slice.some(w=>/^[A-Z]{2,7}$/.test(w))?7:0);
   add(slice.join(' '),score);
  }
 }
 for(const w of words)
  if((/^[A-Z]{2,7}$/.test(w)||w.includes('-')||w.length>=11)&&
   !STOP.has(w.toLowerCase()))add(w,5);
 // Short quoted terminology and acronyms in the manual note; NOT instructions.
 if(card.note!==null){
  const quotes=card.note.matchAll(/["“]([\p{L}\p{N}][\p{L}\p{N} -]{2,68})["”]/gu);
  for(const match of quotes)add(match[1],9);
  for(const w of tokens(card.note)){
   if(/^[A-Z]{2,7}$/.test(w)||w.includes('-'))add(w,7);
  }
 }
 return phrases;
}
function memoryKey(market,region,term){return market+'\n'+region+'\n'+term;}
function makeObservation(card){
 return sourceObservation({
  sourceId:card.sourceId,publisher:card.publisher,url:card.url,
  capturedAt:card.capturedAt,context:card.title.slice(0,240),
 });
}
export function observeMarketTerms(memory,brief){
 const valid=validateTermMemory(memory);
 if(!brief||brief.mode!=='offline_unverified_market_brief'||
  !['operator_supplied','search_discovered','bing_news_discovered'].includes(brief.origin)||!Array.isArray(brief.cards)||
  brief.cards.length>TERM_MEMORY_LIMITS.maxInputCards||
  brief.publicationEligible!==false||brief.decisionReady!==false)
  throw new TypeError('Only validated, unverified operator source cards can teach terms');
 const market=scope(brief.research.market),region=scope(brief.research.region);
 const pool=new Map();
 for(const card of brief.cards){
  // A forged brief can never create source eligibility or verified knowledge.
  if(!/^(?:source_manual_|source_discovery_)[a-z0-9_]{3,45}$/.test(card.sourceId)||
   card.verification!=='unverified'||card.publicationEligible!==false)
   throw new TypeError('Unverified source identity is mandatory');
  const obs=makeObservation(card);
  for(const [term,score] of fragments(card)){
   if(market.includes(term)||region.includes(term))continue;
   const record=pool.get(term)??{term,score:0,sources:new Map()};
   record.score=Math.max(record.score,score);
   record.sources.set(obs.sourceId+'\n'+obs.url,obs);
   pool.set(term,record);
  }
 }
 const existing=new Map(valid.entries.map(e=>[memoryKey(e.market,e.region,e.term),e]));
 // Deterministic top-N candidate set per input batch. Do not continue
 // discovering lower-ranked phrases simply because the SAME cards are rerun.
 const ordered=prioritizeTermCandidates([...pool.values()],{
   limit:TERM_MEMORY_LIMITS.maxCandidatesPerRun,
 });
 const added=[],refreshed=[];
 let available=TERM_MEMORY_LIMITS.maxEntries-valid.entries.length;
 for(const candidate of ordered){
  const key=memoryKey(market,region,candidate.term);
  const old=existing.get(key);
  if(!old&&!available)continue;
  if(old?.status==='ignored')continue;
  const original=old?old.observations:[];
  const merged=new Map(original.map(o=>[o.sourceId+'\n'+o.url,o]));
  for(const item of candidate.sources.values()){
   if(merged.size>=TERM_MEMORY_LIMITS.maxObservationsPerTerm)break;
   if(!merged.has(item.sourceId+'\n'+item.url))
    merged.set(item.sourceId+'\n'+item.url,item);
  }
  const observations=[...merged.values()];
  const observedDates=[...candidate.sources.values()].map(x=>x.capturedAt);
  const firstSeen=[old?.firstSeen,...observedDates].filter(Boolean).sort()[0];
  const lastSeen=[old?.lastSeen,...observedDates].filter(Boolean).sort().at(-1);
  existing.set(key,Object.freeze({
   market,region,term:candidate.term,status:old?.status??'pending',
   firstSeen,lastSeen,reviewedAt:old?.reviewedAt??null,
   observations:Object.freeze(observations),
  }));
  if(old)refreshed.push(candidate.term);
  else {available--;added.push(candidate.term);}
 }
 const out=validateTermMemory({version:TERM_MEMORY_VERSION,
  entries:[...existing.values()].sort((a,b)=>
   a.market.localeCompare(b.market)||a.region.localeCompare(b.region)||
   a.term.localeCompare(b.term))});
 return Object.freeze({memory:out,newTerms:Object.freeze(added),
  observedAgain:Object.freeze(refreshed)});
}
export function reviewMarketTerm(memory,{market,region,term,action,reviewedAt}){
 const valid=validateTermMemory(memory);
 const mk=scope(market),rg=scope(region),key=termKey(term);
 if(!['approve','ignore'].includes(action))throw new TypeError('Unknown term review action');
 const when=utc(reviewedAt);
 let found=false;
 const entries=valid.entries.map(e=>{
  if(e.market!==mk||e.region!==rg||e.term!==key)return e;
  if(e.status!=='pending')throw new TypeError('Term already reviewed');
  if(when<utc(e.firstSeen))throw new TypeError('Review predates term observation');
  found=true;
  return Object.freeze({...e,status:action==='approve'?'approved':'ignored',
   reviewedAt});
 });
 if(!found)throw new TypeError('Term must already have observed provenance');
 return validateTermMemory({version:TERM_MEMORY_VERSION,entries});
}
export function approvedMarketTerms(memory,{market,region,maxTerms=2}){
 const valid=validateTermMemory(memory),mk=scope(market),rg=scope(region);
 if(!Number.isInteger(maxTerms)||maxTerms<0||maxTerms>5)
  throw new TypeError('Invalid learned-query budget');
 return Object.freeze(valid.entries
  .filter(e=>e.market===mk&&e.region===rg&&e.status==='approved')
  .sort((a,b)=>a.term.localeCompare(b.term)).slice(0,maxTerms)
  .map(e=>e.term));
}
export function termMemoryScopeStats(memory,{market,region}){
 const valid=validateTermMemory(memory),mk=scope(market),rg=scope(region);
 return Object.freeze(valid.entries
  .filter(e=>e.market===mk&&e.region===rg)
  .map(e=>Object.freeze({term:e.term,status:e.status,
   referenceCount:e.observations.length,
   sources:Object.freeze(e.observations.map(s=>s.url))})));
}
