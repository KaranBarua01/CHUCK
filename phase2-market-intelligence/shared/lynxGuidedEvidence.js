// BUILD_10Q: guided, browser-local evidence-note entry.
// This translates human form fields into the EXISTING 10K contract,
// then always runs accepted 10K -> 10L -> 10M -> 10N validators.
// It DOES NOT fetch original documents, verify facts/rights, publish,
// use paid models, or write any database.
import {validateResearchRequest,SIGNAL_TYPES} from './contracts.js';
import {BRIEF_MODE} from './offlineMarketBrief.js';
import {QUALITY_INPUT_VERSION} from './offlineEvidenceQuality.js';
import {createOfflineHumanResearchDraft} from './offlineHumanResearchReview.js';
import {buildOfflineResearchWorkspace} from './offlineResearchWorkspace.js';

export const GUIDED_ENTRY_VERSION='chmi-lynx-guided-offline-entry-v1';
export const GUIDED_ENTRY_MAX_SOURCES=10;
const CASE_FIELDS=['origin','asOfDate','market','region','question','lookbackDays','signalTypes'];
const NOTE_FIELDS=['publisher','url','title','publishedOn','signalType',
 'polarity','note','rootGroup','sourceRole','indicatorId','unit',
 'geography','referenceYear','naicsVintage','naicsCode',
 'methodologyId','valueStatus','value'];
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const SLUG=/^[a-z][a-z0-9_]{2,49}$/;
const ORIGINAL=/^root_[a-z0-9_]{5,65}$/;
const DECIMAL=/^(?:0|[1-9][0-9]{0,13})(?:\.[0-9]{1,4})?$/;
const UNITS=new Set(['persons','establishments','usd','thousand_usd',
 'index','percent','days','qualitative']);
const STATUSES=new Set(['reported','suppressed','missing','not_applicable']);
const POLARITIES=new Set(['supports','contradicts','mixed','context_only']);
const ROLES=new Set(['primary_release','secondary_report','operator_note']);
function fail(msg){throw new TypeError('Guided offline entry: '+msg);}
function exact(o,fields,label){
 if(!o||typeof o!=='object'||Array.isArray(o)||
  Object.keys(o).length!==fields.length||
  fields.some(k=>!Object.hasOwn(o,k))||
  Object.keys(o).some(k=>!fields.includes(k)))
  fail('unexpected '+label+' fields');
}
function field(v,min,max,label){
 if(typeof v!=='string'||v.length<min||v.length>max||
  v.trim()!==v||/[\u0000-\u001f\u007f<>]/.test(v))
  fail('invalid '+label);
 return v;
}
function date(v,label){
 if(typeof v!=='string'||!DAY.test(v))fail(label+' must use YYYY-MM-DD');
 const timestamp=Date.parse(v+'T00:00:00Z');
 if(!Number.isFinite(timestamp)||
  new Date(timestamp).toISOString().slice(0,10)!==v)
  fail('invalid calendar '+label);
 return v;
}
function validDateNotFuture(v,label){
 const day=date(v,label);
 if(day>new Date().toISOString().slice(0,10))
  fail(label+' cannot be in the future');
 return day;
}
function boundedInteger(v,min,max,label){
 if(!Number.isSafeInteger(v)||v<min||v>max)fail('invalid '+label);
 return v;
}
function testCase(draft){
 // An unverified draft must pass the full current research pipeline.
 // A user cannot slip in "approved" flags, invalid source IDs or rights.
 return buildOfflineResearchWorkspace(createOfflineHumanResearchDraft(draft));
}
export function createGuidedEvidenceCase(spec){
 exact(spec,CASE_FIELDS,'research case');
 const origin=spec.origin;
 if(!['fictional_demo','operator_supplied'].includes(origin))
  fail('origin must be fictional_demo or operator_supplied');
 const asOfDate=validDateNotFuture(spec.asOfDate,'snapshot day');
 boundedInteger(spec.lookbackDays,1,365,'lookback days');
 if(!Array.isArray(spec.signalTypes)||spec.signalTypes.length===0||
  spec.signalTypes.length>8||
  spec.signalTypes.some(s=>!SIGNAL_TYPES.includes(s))||
  new Set(spec.signalTypes).size!==spec.signalTypes.length)
  fail('choose one to eight distinct research angles');
 const research=validateResearchRequest({
  market:field(spec.market,3,120,'market'),
  region:field(spec.region,2,80,'region'),
  question:field(spec.question,10,500,'research question'),
  lookbackDays:spec.lookbackDays,
  signalTypes:[...spec.signalTypes],
  maxSources:GUIDED_ENTRY_MAX_SOURCES,
 });
 const draft={
  version:QUALITY_INPUT_VERSION,
  brief:{
   version:BRIEF_MODE,origin,
   asOf:asOfDate+'T23:59:59Z',
   research,cards:[],
  },
  annotations:[],
 };
 testCase(draft);
 return draft;
}
function normalizeNote(spec,draft,index){
 exact(spec,NOTE_FIELDS,'source note');
 const publisher=field(spec.publisher,3,160,'publisher label');
 const title=field(spec.title,3,240,'source title');
 const url=field(spec.url,10,2048,'source URL');
 const note=field(spec.note,20,700,'operator note');
 if(!draft.brief.research.signalTypes.includes(spec.signalType))
  fail('source angle must belong to the current research case');
 if(!POLARITIES.has(spec.polarity)||!ROLES.has(spec.sourceRole))
  fail('invalid polarity or original source role');
 const asOfYear=Number(draft.brief.asOf.slice(0,4));
 const publishedOn=spec.publishedOn===''?null:date(spec.publishedOn,'publisher date');
 if(publishedOn!==null&&publishedOn>draft.brief.asOf.slice(0,10))
  fail('publisher date cannot follow the research snapshot');
 if(spec.rootGroup!==''&&!/^[a-z][a-z0-9_]{4,59}$/.test(spec.rootGroup))
  fail('original-family label must be 5-60 lowercase slug characters');
 const rootDocumentId=spec.rootGroup===''?
  'root_operator_note_'+index:'root_'+spec.rootGroup;
 if(!ORIGINAL.test(rootDocumentId))
  fail('original-family key invalid');
 if(!SLUG.test(spec.indicatorId)||!SLUG.test(spec.methodologyId))
  fail('indicator and methodology must be 3-50 lowercase slug characters');
 if(!UNITS.has(spec.unit)||!STATUSES.has(spec.valueStatus))
  fail('invalid unit or disclosure status');
 if(spec.geography!=='US'&&!/^(?:0[1-9]|[1-5][0-9])$/.test(spec.geography))
  fail('geography must be US or two-digit state FIPS');
 const vintage=spec.naicsVintage===''?null:spec.naicsVintage;
 const naics=spec.naicsCode===''?null:spec.naicsCode;
 if((vintage===null)!==(naics===null)||
  (vintage!==null&&!['2017','2022'].includes(vintage))||
  (naics!==null&&!/^[0-9]{6}$/.test(naics)))
  fail('NAICS code and 2017/2022 vintage must be specified together');
 let year=null,value=null,status=spec.valueStatus;
 if(spec.unit==='qualitative'){
  if(spec.referenceYear!==''||status!=='not_applicable'||spec.value!=='')
   fail('qualitative observations require N/A status, empty year and no number');
 }else{
  if(typeof spec.referenceYear!=='string'||!/^\d{4}$/.test(spec.referenceYear))
   fail('numeric evidence requires a reference year');
  year=Number(spec.referenceYear);
  boundedInteger(year,1990,asOfYear,'numeric reference year');
  if(status==='not_applicable')
   fail('numeric evidence cannot have N/A disclosure status');
  if(status==='reported'){
   if(typeof spec.value!=='string'||!DECIMAL.test(spec.value))
    fail('reported numeric value needs nonnegative decimal text');
   value=spec.value;
  }else if(spec.value!==''){
   fail('suppressed/missing values must stay blank and will be null');
  }
 }
 const sourceId=(draft.brief.origin==='fictional_demo'?'source_test_':'source_manual_')+
  'entry_'+String(index).padStart(3,'0');
 const card={
  sourceId,publisher,url,title,
  // The UI collects date only. Midnight is a normalized UTC
  // placeholder, NOT a verified original publisher timestamp.
  publishedAt:publishedOn===null?null:publishedOn+'T00:00:00Z',
  // The user-selected snapshot date is NOT an observed fetch time.
  capturedAt:draft.brief.asOf,
  signalType:spec.signalType,polarity:spec.polarity,note,
 };
 const annotation={
  sourceId,url,rootDocumentId,sourceRole:spec.sourceRole,
  indicatorId:spec.indicatorId,unit:spec.unit,
  geography:spec.geography,referenceYear:year,
  naicsVintage:vintage,naicsCode:naics,
  methodologyId:spec.methodologyId,valueStatus:status,value,
 };
 return {card,annotation};
}
export function addGuidedEvidenceNote(draft,spec){
 testCase(draft);
 const sources=draft.brief.cards.length;
 if(sources>=GUIDED_ENTRY_MAX_SOURCES)
  fail('at most ten source identities per research case');
 // Choose first unused ID so delete/re-add never silently reuses
 // another card's identity.
 const existing=new Set(draft.brief.cards.map(c=>c.sourceId));
 let index=1;
 const prefix=draft.brief.origin==='fictional_demo'?'source_test_':'source_manual_';
 while(existing.has(prefix+'entry_'+String(index).padStart(3,'0')))index++;
 const note=normalizeNote(spec,draft,index);
 const result={
  version:draft.version,
  brief:{...draft.brief,cards:[...draft.brief.cards,note.card]},
  annotations:[...draft.annotations,note.annotation],
 };
 testCase(result);
 return result;
}
export function removeGuidedEvidenceNote(draft,sourceId){
 testCase(draft);
 if(typeof sourceId!=='string'||!draft.brief.cards.some(c=>c.sourceId===sourceId))
  fail('cannot remove unknown source note');
 const result={
  version:draft.version,
  brief:{...draft.brief,
   cards:draft.brief.cards.filter(c=>c.sourceId!==sourceId)},
  annotations:draft.annotations.filter(a=>a.sourceId!==sourceId),
 };
 testCase(result);
 return result;
}
export function inspectGuidedEvidenceCase(draft){
 return testCase(draft);
}
