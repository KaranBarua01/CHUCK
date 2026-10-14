// BUILD_10K: offline, unverified evidence-quality diagnostics only.
// Pure research staging: no URL fetching, dataset trust, D1, Workers, LLM or market verdict.
import {BRIEF_MODE,buildOfflineMarketBrief} from './offlineMarketBrief.js';
export const QUALITY_INPUT_VERSION='chmi-offline-evidence-quality-input-v1';
export const QUALITY_REPORT_MODE='chmi-offline-evidence-quality-report-v1';
const INPUT=['version','brief','annotations'];
const FIELDS=['sourceId','url','rootDocumentId','sourceRole','indicatorId','unit',
 'geography','referenceYear','naicsVintage','naicsCode','methodologyId','valueStatus','value'];
const UNITS=new Set(['persons','establishments','usd','thousand_usd','index','percent','days','qualitative']);
const ROLES=new Set(['primary_release','secondary_report','operator_note']);
const STATES=new Set(['reported','suppressed','missing','not_applicable']);
const SLUG=/^[a-z][a-z0-9_]{2,49}$/;
const ROOT=/^root_[a-z0-9_]{5,65}$/;
const NUM=/^(?:0|[1-9][0-9]{0,13})(?:\.[0-9]{1,4})?$/;
const YEAR_LAG=1;
function exact(v,keys,label){
 if(!v||typeof v!=='object'||Array.isArray(v)||
  Object.keys(v).length!==keys.length||
  Object.keys(v).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(v,k)))
  throw new TypeError('Invalid '+label+' fields');
}
function sourceKey(x){return x.sourceId+'\n'+x.url;}
function isFips(s){return s==='US'||typeof s==='string'&&/^(?:0[1-9]|[1-5][0-9])$/.test(s);}
function validateAnnotation(a,c,asOfYear){
 exact(a,FIELDS,'evidence annotation');
 if(a.sourceId!==c.sourceId||a.url!==c.url||
  typeof a.rootDocumentId!=='string'||!ROOT.test(a.rootDocumentId)||
  !ROLES.has(a.sourceRole)||typeof a.indicatorId!=='string'||
  !SLUG.test(a.indicatorId)||typeof a.methodologyId!=='string'||
  !SLUG.test(a.methodologyId)||!UNITS.has(a.unit)||!isFips(a.geography)||
  !STATES.has(a.valueStatus)||
  (a.referenceYear!==null&&(!Number.isInteger(a.referenceYear)||
   a.referenceYear<1990||a.referenceYear>asOfYear))||
  (a.naicsVintage!==null&&!['2017','2022'].includes(a.naicsVintage))||
  (a.naicsCode!==null&&(typeof a.naicsCode!=='string'||!/^[0-9]{6}$/.test(a.naicsCode)))||
  ((a.naicsVintage===null)!==(a.naicsCode===null)))
  throw new TypeError('Evidence annotation identity, scope or vintage invalid');
 if(a.unit==='qualitative'){
  if(a.valueStatus!=='not_applicable'||a.value!==null)
   throw new TypeError('Qualitative statement cannot be a numeric observation');
 }else{
  if(a.referenceYear===null||a.valueStatus==='not_applicable')
   throw new TypeError('Numeric observation requires a year and supported status');
  if(a.valueStatus==='reported'){
   if(typeof a.value!=='string'||!NUM.test(a.value))
    throw new TypeError('Numeric values must be bounded nonnegative decimal text');
  }else if(a.value!==null){
   throw new TypeError('Missing/suppressed values MUST be null, never an assumed zero');
  }
 }
 return Object.freeze({...a,publisher:c.publisher,host:c.host,title:c.title,
  signalType:c.signalType,polarity:c.polarity,publishedAt:c.publishedAt,
  outsideLookback:c.outsideWindow,operatorReportedRootOnly:true,
  publisherAuthenticated:false,independentSourceVerified:false});
}
function unique(x){return [...new Set(x)];}
function scopeKey(x){return JSON.stringify([x.signalType,x.indicatorId,x.unit,
 x.geography,x.referenceYear,x.naicsVintage,x.naicsCode,x.methodologyId]);}
function diag(items,signal,year){
 const rows=items.filter(x=>x.signalType===signal);
 const fresh=rows.filter(x=>['supports','contradicts'].includes(x.polarity)&&
  x.valueStatus==='reported'&&!x.outsideLookback&&
  x.referenceYear!==null&&x.referenceYear>=year-YEAR_LAG);
 const groups=new Map();
 for(const x of fresh){
  const k=scopeKey(x);if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push(x);
 }
 const scopes=[];
 for(const [key,all] of groups){
  const positive=all.filter(x=>x.polarity==='supports');
  const negative=all.filter(x=>x.polarity==='contradicts');
  const potential=positive.some(a=>negative.some(b=>
   a.rootDocumentId!==b.rootDocumentId&&
   a.publisher.toLowerCase().trim()!==b.publisher.toLowerCase().trim()));
  scopes.push(Object.freeze({
   scopeId:key,indicatorId:all[0].indicatorId,unit:all[0].unit,
   geography:all[0].geography,referenceYear:all[0].referenceYear,
   naicsVintage:all[0].naicsVintage,naicsCode:all[0].naicsCode,
   methodologyId:all[0].methodologyId,recordCount:all.length,
   operatorDeclaredRoots:unique(all.map(x=>x.rootDocumentId)).length,
   publisherLabels:unique(all.map(x=>x.publisher.toLowerCase().trim())).length,
   taggedSupports:positive.length,taggedContradicts:negative.length,
   operatorTaggedPotentialOpposition:potential,
   independentlyVerifiedOpposition:false,independentSourcesProven:false,
  }));
 }
 scopes.sort((a,b)=>a.scopeId.localeCompare(b.scopeId));
 const roots=new Map();
 for(const x of rows){
  if(!roots.has(x.rootDocumentId))roots.set(x.rootDocumentId,[]);
  roots.get(x.rootDocumentId).push(x);
 }
 const issues=[];
 if(!rows.length)issues.push('missing_signal_evidence');
 if(rows.some(x=>x.outsideLookback))issues.push('stale_or_unknown_publisher_date');
 if(rows.some(x=>['missing','suppressed'].includes(x.valueStatus)))
  issues.push('missing_or_suppressed_must_not_be_zero');
 if(rows.some(x=>x.unit==='qualitative'))
  issues.push('qualitative_tags_are_not_numeric_corroboration');
 if(rows.some(x=>x.referenceYear!==null&&x.referenceYear<year-YEAR_LAG))
  issues.push('historical_values_do_not_prove_current_market_demand');
 if(unique(rows.filter(x=>x.referenceYear!==null).map(x=>x.referenceYear)).length>1)
  issues.push('different_reference_years_not_comparable');
 if(unique(rows.filter(x=>x.naicsVintage!==null).map(x=>x.naicsVintage)).length>1)
  issues.push('unverified_2017_2022_naics_crosswalk');
 if(unique(rows.map(x=>[x.indicatorId,x.unit,x.methodologyId,x.geography].join('|'))).length>1)
  issues.push('different_indicators_units_geographies_or_methods_not_comparable');
 if([...roots.values()].some(g=>new Set(g.map(x=>x.url)).size>1))
  issues.push('republication_not_independent_confirmation');
 if([...roots.values()].some(g=>g.some(x=>x.polarity==='supports')&&
  g.some(x=>x.polarity==='contradicts')))
  issues.push('same_original_has_opposing_operator_tags');
 if(!fresh.length)issues.push('no_recent_comparable_numeric_observations');
 if(!scopes.some(x=>x.operatorTaggedPotentialOpposition))
  issues.push('no_scope_matched_counter_signal_from_distinct_reported_roots');
 issues.push('source_independence_not_verified');
 issues.push('source_claims_and_values_not_independently_verified');
 return Object.freeze({
  signal,cardCount:rows.length,operatorRoots:roots.size,
  publisherLabels:unique(rows.map(x=>x.publisher.toLowerCase().trim())).length,
  unknownOrSuppressed:rows.filter(x=>['missing','suppressed'].includes(x.valueStatus)).length,
  staleOrUnknownDate:rows.filter(x=>x.outsideLookback).length,
  comparableOperatorCards:fresh.length,
  scopes:Object.freeze(scopes),
  operatorTaggedPotentialOpposition:scopes.some(x=>x.operatorTaggedPotentialOpposition),
  verifiedContradictions:0,verifiedIndependentSources:0,
  marketDirection:'not_established',issues:Object.freeze(issues),
 });
}
const escapeMd=s=>String(s).replace(/\\/g,'\\\\')
 .replace(/([*_\x60[\]()|])/g,'\\$1').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function assessOfflineEvidenceQuality(input){
 exact(input,INPUT,'evidence-quality packet');
 if(input.version!==QUALITY_INPUT_VERSION)throw new TypeError('Unsupported quality version');
 exact(input.brief,['version','origin','asOf','research','cards'],'source brief');
 if(input.brief.version!==BRIEF_MODE||
  !['fictional_demo','operator_supplied'].includes(input.brief.origin))
  throw new TypeError('Only fictional or operator-supplied unverified offline source cards');
 const brief=buildOfflineMarketBrief(input.brief);
 if(!Array.isArray(input.annotations)||
  input.annotations.length!==brief.cards.length||input.annotations.length>30)
  throw new TypeError('Every bounded source note needs precisely one scope annotation');
 const year=Number(brief.asOf.slice(0,4));
 const cards=new Map(brief.cards.map(x=>[sourceKey(x),x]));
 const seen=new Set(),items=[];
 for(const a of input.annotations){
  const k=typeof a?.sourceId==='string'&&typeof a?.url==='string'?
   sourceKey(a):null;
  const c=cards.get(k);
  if(!c||seen.has(k))throw new TypeError('Unknown or repeated annotated source');
  seen.add(k);items.push(validateAnnotation(a,c,year));
 }
 items.sort((a,b)=>a.signalType.localeCompare(b.signalType)||
  a.sourceId.localeCompare(b.sourceId)||a.url.localeCompare(b.url));
 const signals=brief.research.signalTypes.map(x=>diag(items,x,year));
 const groups=new Map();
 for(const r of items){
  if(!groups.has(r.rootDocumentId))groups.set(r.rootDocumentId,[]);
  groups.get(r.rootDocumentId).push(r);
 }
 const repeats=[...groups.entries()].filter(([,v])=>v.length>1)
  .map(([rootDocumentId,v])=>Object.freeze({
   rootDocumentId,cardCount:v.length,
   publisherLabels:unique(v.map(x=>x.publisher.toLowerCase().trim())).length,
   urls:unique(v.map(x=>x.url)).length,independenceVerified:false,
  })).sort((a,b)=>a.rootDocumentId.localeCompare(b.rootDocumentId));
 const issues=unique(signals.flatMap(x=>x.issues));
 if(!items.length)issues.unshift('no_evidence');
 issues.push('no_authenticated_cross_publisher_independence');
 issues.push('market_thesis_or_publication_not_authorized');
 return Object.freeze({
  mode:QUALITY_REPORT_MODE,origin:input.brief.origin,
  asOf:brief.asOf,research:Object.freeze(brief.research),
  summary:Object.freeze({
   cards:items.length,operatorDeclaredRoots:groups.size,
   publisherLabels:unique(items.map(x=>x.publisher.toLowerCase().trim())).length,
   repeatedRoots:repeats.length,
   missingOrSuppressed:items.filter(x=>['missing','suppressed'].includes(x.valueStatus)).length,
   staleOrUnknownPublication:items.filter(x=>x.outsideLookback).length,
   compatibleScopes:signals.reduce((n,x)=>n+x.scopes.length,0),
   signalsWithPotentialOpposition:signals.filter(x=>x.operatorTaggedPotentialOpposition).length,
   independentlyVerifiedSources:0,verifiedMarketSignals:0,
  }),
  annotations:Object.freeze(items),signals:Object.freeze(signals),
  repeatedOperatorRoots:Object.freeze(repeats),issueCodes:Object.freeze(issues),
  interpretation:'OPERATOR_TAGGED_COMPATIBILITY_CHECKS_NOT_FACT_VERIFICATION',
  noAutoCrosswalk:true,missingNeverZero:true,suppressedNeverZero:true,
  independentEvidenceEstablished:false,marketDirectionEstablished:false,
  economicGrowthEstablished:false,decisionReady:false,publicationEligible:false,
  analystAutoRunAllowed:false,sourceCollectionEnabled:false,
  publisherRightsVerified:false,productionReady:false,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
export function renderOfflineEvidenceQuality(p){
 if(!p||p.mode!==QUALITY_REPORT_MODE||
  p.interpretation!=='OPERATOR_TAGGED_COMPATIBILITY_CHECKS_NOT_FACT_VERIFICATION'||
  p.noAutoCrosswalk!==true||p.suppressedNeverZero!==true||
  p.missingNeverZero!==true||p.independentEvidenceEstablished!==false||
  p.marketDirectionEstablished!==false||p.economicGrowthEstablished!==false||
  p.decisionReady!==false||p.publicationEligible!==false||
  p.analystAutoRunAllowed!==false||p.sourceCollectionEnabled!==false||
  p.publisherRightsVerified!==false||p.productionReady!==false||
  p.networkRequests!==0||p.cloudflareWrites!==0||p.modelCalls!==0||
  !Array.isArray(p.signals)||!Array.isArray(p.annotations))
  throw new TypeError('Only blocked offline diagnostics can be rendered');
 const s=p.summary;
 const out=['# CHUCK | Multi-Source Evidence Quality — NOT VERIFIED','',
  '**Origin:** '+(p.origin==='fictional_demo'?'FICTIONAL DEMO ONLY':'OPERATOR CLAIMS ONLY'),
  '**Market:** '+escapeMd(p.research.market),
  '**Region:** '+escapeMd(p.research.region),
  '**Question:** '+escapeMd(p.research.question),
  '**As of:** '+p.asOf,
  '**Market verdict:** NOT ESTABLISHED; no direction or investment recommendation.','',
  '## Source quality','',
  '- Cards: '+s.cards+'; reported original roots: '+s.operatorDeclaredRoots+
    '; publisher labels (NOT independent source proof): '+s.publisherLabels,
  '- Repeated original roots: '+s.repeatedRoots,
  '- Missing/suppressed measurements: '+s.missingOrSuppressed,
  '- Unknown/out-of-window published dates: '+s.staleOrUnknownPublication,
  '- Comparable operator-declared scopes: '+s.compatibleScopes,
  '- Signals with possible matched-scope opposing tags: '+s.signalsWithPotentialOpposition,
  '- Independently verified original sources: ZERO','',
  '## Counter-signals and comparability',''];
 for(const x of p.signals){
  out.push('### '+escapeMd(x.signal),'',
   '- Cards: '+x.cardCount+'; declared root families: '+x.operatorRoots+
   '; recent numeric records: '+x.comparableOperatorCards,
   '- Possible human-tagged opposing signals (not facts): '+
     (x.operatorTaggedPotentialOpposition?'YES':'NO'));
  for(const scope of x.scopes)
   out.push('  - '+escapeMd(scope.indicatorId)+' / '+escapeMd(scope.unit)+
    ' / '+escapeMd(scope.geography)+' / '+scope.referenceYear+
    ' / '+escapeMd(scope.naicsVintage??'no NAICS')+
    ' / '+escapeMd(scope.methodologyId)+': '+
    scope.taggedSupports+' supports, '+scope.taggedContradicts+
    ' contradicts (operator tags only)');
  for(const issue of x.issues)out.push('  - Review: '+escapeMd(issue.replaceAll('_',' ')));
  out.push('');
 }
 if(p.repeatedOperatorRoots.length){
  out.push('## Reused origin tags do not corroborate','');
  for(const r of p.repeatedOperatorRoots)
   out.push('- '+escapeMd(r.rootDocumentId)+': '+r.cardCount+
    ' cards and '+r.urls+' URLs; origin reported, not verified.');
  out.push('');
 }
 out.push('## Unresolved gates','');
 for(const issue of p.issueCodes)out.push('- '+escapeMd(issue.replaceAll('_',' ')));
 out.push('','**Scope limit:** Original documents, publisher independence, labels and numbers are unverified. Matching operator tags are not factual confirmation. Different years, NAICS vintages, units, geography and methods are never joined automatically. Missing/suppressed values stay unknown, not zero. Historical CBP data do not prove current CapEx, bookings or sector growth.','',
  '**Execution:** no HTTP, Cloudflare, D1, production publication, paid model or API calls.','');
 return out.join('\n');
}
