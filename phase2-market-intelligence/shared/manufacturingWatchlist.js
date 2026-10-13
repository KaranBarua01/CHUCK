// CHUCK industry publisher/portal watchlist, OFFLINE AND DISABLED.
// No implied right to scrape, train on, reproduce or reuse any site.
import {validateResearchRequest,SIGNAL_TYPES} from './contracts.js';

export const WATCHLIST_MODE='chmi-manufacturing-watchlist-v1';
const TOP=['version','origin','geographicFocus','scope','automationEnabled',
 'paidAccessEnabled','publisherOutreachPlanned','defaultPolicy','groups','sources'];
const GROUP=['id','label','signals','sourceCount'];
const SOURCE=['id','group','displayName','submittedLocator','submittedDescription',
 'kind','policyFlag','status','collectionEnabled','verifiedFeedUrl',
 'verifiedApiUrl','publishedReuseApproved'];
const KNOWN={
 'manufacturingdive.com':['automated_scraping_restricted','https://www.industrydive.com/terms-of-use'],
 'constructiondive.com':['automated_scraping_restricted','https://www.industrydive.com/terms-of-use'],
 'supplychaindive.com':['automated_scraping_restricted','https://www.industrydive.com/terms-of-use'],
 'thomasnet.com':['automated_scraping_restricted','https://www.thomasnet.com/terms'],
 'fastmarkets.com':['subscription_license_required','https://www.fastmarkets.com/platform/api/'],
 'enr.com':['paid_subscription_for_full_access','https://www.enr.com/FAQ'],
 'federalregister.gov':['public_api_documented_not_approved','https://www.federalregister.gov/developers/documentation/api/v1'],
};
const FLAGS=['not_reviewed','automated_scraping_restricted',
 'subscription_license_required','paid_subscription_for_full_access',
 'public_api_documented_not_approved'];
function exact(o,keys,label){
 if(!o||typeof o!=='object'||Array.isArray(o)||
  Object.keys(o).length!==keys.length||
  Object.keys(o).some(k=>!keys.includes(k)))
  throw new TypeError('Invalid '+label+' fields');
}
function str(v,n=3,max=550){
 return typeof v==='string'&&v===v.trim()&&v.length>=n&&
  v.length<=max&&!/[\u0000-\u001f\u007f<>\x60]/.test(v);
}
function date(s){
 if(typeof s!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s))
  throw new TypeError('Strict UTC watchlist timestamp required');
 const n=Date.parse(s);
 if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,19)!==s.slice(0,19))
  throw new TypeError('Invalid UTC watchlist timestamp');
}
function locator(s){
 return typeof s==='string'&&s.length<130&&!s.includes('..')&&
  /^[a-z0-9.-]+\.[a-z]{2,}(?:\/[a-zA-Z0-9_-]+)*$/.test(s);
}
export function validateManufacturingWatchlist(c){
 exact(c,TOP,'watchlist');
 if(c.version!=='chmi-industry-observer-catalog-v1'||
  c.origin!=='operator_provided_2026-10-13'||
  !str(c.geographicFocus,20,250)||!str(c.scope,20,300)||
  !str(c.defaultPolicy,20,300)||
  c.automationEnabled!==false||c.paidAccessEnabled!==false||
  c.publisherOutreachPlanned!==false||
  !Array.isArray(c.groups)||c.groups.length!==6||
  !Array.isArray(c.sources)||c.sources.length!==100)
  throw new TypeError('Must be exactly 100 nonexecuting, no-outreach sources');
 const groups=new Map();
 for(const g of c.groups){
  exact(g,GROUP,'sector');
  if(!/^[a-z_]{5,60}$/.test(g.id)||groups.has(g.id)||
   !str(g.label,15,140)||!Number.isInteger(g.sourceCount)||
   g.sourceCount<1||g.sourceCount>25||
   !Array.isArray(g.signals)||g.signals.length<1||
   new Set(g.signals).size!==g.signals.length||
   g.signals.some(x=>!SIGNAL_TYPES.includes(x)))
   throw new TypeError('Invalid sector coverage');
  groups.set(g.id,{declared:g.sourceCount,count:0});
 }
 const ids=new Set(),paths=new Set(),hosts=new Set();
 const flags={notReviewed:0,restricted:0,paidOrSubscription:0,documentedApi:0};
 for(const s of c.sources){
  const host=s.submittedLocator?.split('/')[0];
  const known=KNOWN[host],flag=known?.[0]||'not_reviewed';
  exact(s,known?[...SOURCE,'policyReference']:SOURCE,'candidate source');
  if(!/^obs_\d{3}$/.test(s.id)||ids.has(s.id)||!groups.has(s.group)||
   !str(s.displayName,3,160)||!locator(s.submittedLocator)||
   paths.has(s.submittedLocator)||!str(s.submittedDescription,20,550)||
   s.kind!==(host.endsWith('.gov')?'government_site_candidate':'industry_site_candidate')||
   !FLAGS.includes(s.policyFlag)||s.policyFlag!==flag||
   (known&&s.policyReference!==known[1])||
   s.status!=='discovery_candidate_only'||s.collectionEnabled!==false||
   s.verifiedFeedUrl!==null||s.verifiedApiUrl!==null||
   s.publishedReuseApproved!==false)
   throw new TypeError('Unsafe, duplicate or allegedly approved observer source');
  ids.add(s.id);paths.add(s.submittedLocator);hosts.add(host);
  groups.get(s.group).count++;
  if(flag==='not_reviewed')flags.notReviewed++;
  else if(flag==='automated_scraping_restricted')flags.restricted++;
  else if(flag==='public_api_documented_not_approved')flags.documentedApi++;
  else flags.paidOrSubscription++;
 }
 if([...groups.values()].some(g=>g.count!==g.declared)||
  hosts.size!==99||flags.notReviewed!==93||flags.restricted!==4||
  flags.paidOrSubscription!==2||flags.documentedApi!==1)
  throw new TypeError('Watchlist category and policy counts do not reconcile');
 return Object.freeze({total:100,uniqueHosts:99,flags:Object.freeze(flags)});
}
export function compileManufacturingWatchlist({catalog,research,asOf}={}){
 const r=validateResearchRequest(research);date(asOf);
 const audit=validateManufacturingWatchlist(catalog);
 const inRegion=['usa','united states','united states of america']
  .includes(r.region.toLowerCase());
 const groups=catalog.groups.filter(g=>g.signals.some(s=>r.signalTypes.includes(s)));
 const buckets=groups.map(g=>catalog.sources.filter(s=>s.group===g.id));
 const items=[];
 if(inRegion){
  for(let i=0;items.length<r.maxSources;i++){
   let hasNext=false;
   for(const bucket of buckets){
    if(items.length>=r.maxSources)break;
    if(bucket[i]){hasNext=true;items.push(bucket[i]);}
   }
   if(!hasNext)break;
  }
 }
 const preview=items.map(s=>Object.freeze({
  id:s.id,group:s.group,name:s.displayName,
  submittedLocator:s.submittedLocator,submittedDescription:s.submittedDescription,
  policyFlag:s.policyFlag,policyReference:s.policyReference??null,
  manualResearchOnly:true,collectionEnabled:false,verifiedRssOrApi:false,
 }));
 const available=new Set(inRegion?groups.flatMap(x=>x.signals):[]);
 return Object.freeze({
  mode:WATCHLIST_MODE,status:'DISCOVERY_ONLY_NOT_OPEN_DATA',
  market:r.market,region:r.region,question:r.question,asOf,
  totalSubmittedSources:audit.total,uniqueHostnames:audit.uniqueHosts,
  categories:Object.freeze(catalog.groups.map(x=>Object.freeze({
   id:x.id,label:x.label,count:x.sourceCount,
   potentialSignals:Object.freeze([...x.signals]),
  }))),
  policyFlags:audit.flags,previewSources:Object.freeze(preview),
  missingSignalCandidates:Object.freeze(r.signalTypes.filter(s=>!available.has(s))),
  descriptionSource:'operator-submitted; accuracy and current URL validity unverified',
  independentlyVerifiedFacts:0,approvedCollectionEndpoints:0,
  publisherOutreachPlanned:false,sourceCollectionEnabled:false,
  productionReady:false,publicationEligible:false,decisionReady:false,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
const safe=s=>String(s).replace(/[<>\r\n\x60|]/g,' ').slice(0,550);
export function renderManufacturingWatchlist(p){
 if(p?.mode!==WATCHLIST_MODE||p.status!=='DISCOVERY_ONLY_NOT_OPEN_DATA'||
  p.sourceCollectionEnabled!==false||p.publisherOutreachPlanned!==false||
  p.productionReady!==false||p.publicationEligible!==false||
  p.decisionReady!==false||p.networkRequests!==0||
  p.cloudflareWrites!==0||p.modelCalls!==0||
  p.approvedCollectionEndpoints!==0||p.independentlyVerifiedFacts!==0)
  throw new TypeError('Only non-executable observer packets are reportable');
 const lines=['# CHUCK | US Manufacturing Observation Sources — OFFLINE ONLY','',
  '**Market and region:** '+safe(p.market)+' / '+safe(p.region),
  '**Research question:** '+safe(p.question),
  '**Date UTC:** '+p.asOf,
  '**Cataloged:** '+p.totalSubmittedSources+' submitted entries on '+
   p.uniqueHostnames+' hostnames.',
  '**Status:** DISCOVERY_ONLY_NOT_OPEN_DATA; selected for preview: '+
   p.previewSources.length+'.','',
  '## Submitted sectors',''];
 for(const g of p.categories)lines.push('- '+safe(g.label)+': '+g.count+
  ' candidates (potential: '+g.potentialSignals.join(', ')+')');
 lines.push('','## Preliminary published-policy flags','',
  '- Sites whose published terms restrict automated scraping: '+p.policyFlags.restricted,
  '- Paid/subscription access examples: '+p.policyFlags.paidOrSubscription,
  '- Official public API documented, still unapproved: '+p.policyFlags.documentedApi,
  '- Sites individually unreviewed: '+p.policyFlags.notReviewed,'',
  '## Selected human-discovery leads (NOT executable)','');
 for(const s of p.previewSources){
  lines.push('**'+safe(s.name)+'** ('+safe(s.group)+')','',
   '- Submitted location: '+safe(s.submittedLocator),
   '- Suggested scope (unverified): '+safe(s.submittedDescription),
   '- Policy flag: '+safe(s.policyFlag)+
    '. No verified feed, reuse rights or executable endpoint.',
   ...(s.policyReference?['- Policy/documentation reference: '+s.policyReference]:[]),'');
 }
 if(!p.previewSources.length)
  lines.push('No candidate preview: the current catalog is primarily US/North America focused.','');
 if(p.missingSignalCandidates.length)
  lines.push('**Signal gaps:** '+p.missingSignalCandidates.join(', '),'');
 lines.push('**Limits:** No content collection, search-engine scraping, paid data, source approval, market conclusions or publisher contact. Articles may be paywalled, promotional, copied from one press release, outside the US or protected against bots. RSS availability never grants full-text reuse.','',
  '**NEXT:** Check specific published RSS/API terms and select a small group of permitted sources rather than polling 100 sites.','');
 return lines.join('\n');
}
