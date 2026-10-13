// Build 08A: pending human source review of already collected INDEX LINKS.
// Never fetch, approve crawlers, classify facts, call models, or write D1.
import {createHash} from 'node:crypto';
import {BRIEF_MODE,buildOfflineMarketBrief} from './offlineMarketBrief.js';

// URL/title SHAPE hints only: not article-content checks or source rejection.
function pageShapeHint(url,title){
 const path=new URL(url).pathname.toLowerCase();
 const label=title.toLowerCase();
 const looksListing=path.includes('/stock/markets/')||
  path.includes('/directory/')||path.includes('/categories/')||
  label.includes('stocks & companies')||label.includes('stocks and companies');
 return looksListing?'possible_directory_or_listing':'unclassified_unverified_page';
}

export const TRIAGE_MODE='chmi-offline-source-review-v1';
const PROVIDERS=Object.freeze({bing:'bing_news_discovered',gdelt:'search_discovered'});
const CHECKS=Object.freeze([
 'publisher_identity','canonical_article_url','market_relevance',
 'regional_relevance','publisher_publication_date','publisher_rights',
 'original_document_access','document_claim_and_method',
 'independent_confirmation','counter_evidence',
]);
const md=s=>s.replace(/\\/g,'\\\\').replace(/([*_\x60\[\]()|])/g,'\\$1')
 .replace(/</g,'&lt;').replace(/>/g,'&gt;');

export function buildOfflineSourceReview({research,asOf,cards=[],provider}={}){
 if(!Object.hasOwn(PROVIDERS,provider??''))
  throw new TypeError('A bing or gdelt provider label is required');
 // The operator declares provider identity. The local file does not prove it.
 const brief=buildOfflineMarketBrief({version:BRIEF_MODE,
  origin:PROVIDERS[provider],asOf,research,cards});
 const items=brief.cards.map(card=>{
  if(card.polarity!=='context_only'||card.note!==null||card.publishedAt!==null)
   throw new TypeError('Index reviews accept link metadata, not verified claims');
  return Object.freeze({
   id:'review_'+createHash('sha256').update(card.sourceId+'\n'+card.url)
      .digest('hex').slice(0,24),
   sourceId:card.sourceId,url:card.url,
   publisher:card.publisher,domain:card.host,title:card.title,
   pageShapeHint:pageShapeHint(card.url,card.title),
   searchLens:card.signalType,capturedAt:card.capturedAt,
   publisherPublishedAt:null,status:'pending_operator_review',
   publisherVerified:false,sourceAccessApproved:false,
   articleTextReviewed:false,regionalRelevanceVerified:false,
   claimVerified:false,publicationEligible:false,
   checks:Object.freeze(Object.fromEntries(CHECKS.map(k=>[k,'not_checked']))),
  });
 });
 const domainCounts=new Map();
 for(const item of items)
  domainCounts.set(item.domain,(domainCounts.get(item.domain)??0)+1);
 const domains=Object.freeze([...domainCounts.entries()]
  .sort(([a],[b])=>a.localeCompare(b))
  .map(([domain,linkCount])=>Object.freeze({
   domain,linkCount,independentReportingVerified:false,
  })));
 const searchLensCounts=Object.freeze(Object.fromEntries(
  brief.research.signalTypes.map(t=>[t,items.filter(x=>x.searchLens===t).length])));
 const reasons=Object.freeze([
  ...(items.length?[]:['no_discovered_links']),
  'publisher_identity_not_verified','publisher_rights_not_reviewed',
  'article_contents_not_accessed','publication_dates_unverified',
  'region_and_market_match_unverified','no_attributed_verified_claims',
  'independent_corroboration_not_verified','counter_evidence_unreviewed',
 ]);
 return Object.freeze({
  mode:TRIAGE_MODE,operatorDeclaredProvider:provider,
  providerIdentityAuthenticated:false,
  asOf:brief.asOf,research:Object.freeze({...brief.research}),
  summary:Object.freeze({
   indexedLinks:items.length,uniqueDomains:domains.length,
   publisherDatesUnverified:items.length,
   possibleListingPages:items.filter(x=>x.pageShapeHint==='possible_directory_or_listing').length,
   verifiedClaims:0,
   sourceDownloads:0,eligibleEvidence:0,independentSourcesVerified:0,
  }),
  searchLensCounts,domains,checks:CHECKS,
  items:Object.freeze(items),blockers:reasons,
  status:'NOT_READY',decisionReady:false,publishable:false,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
export function renderOfflineSourceReview(packet){
 if(!packet||packet.mode!==TRIAGE_MODE||packet.status!=='NOT_READY'||
  packet.decisionReady!==false||packet.publishable!==false||
  packet.networkRequests!==0||packet.cloudflareWrites!==0||
  packet.modelCalls!==0||!Array.isArray(packet.items))
  throw new TypeError('Expected nonpublishable offline review queue');
 const r=packet.research,s=packet.summary;
 const out=['# CHUCK | Offline Source Review — NOT MARKET EVIDENCE','',
  '**Market:** '+md(r.market),'**Region:** '+md(r.region),
  '**Question:** '+md(r.question),'**As of UTC:** '+packet.asOf,
  '**Operator-declared feed:** '+packet.operatorDeclaredProvider,
  '**Status:** NOT READY. No article content or factual claim has been verified.','',
  '## Review coverage','',
  '- Discovered links: '+s.indexedLinks,
  '- Domains: '+s.uniqueDomains+' (NOT independent-source verification)',
  '- Publisher publication dates unverified: '+s.publisherDatesUnverified,
  '- Potential directory/listing pages (URL/title hint only): '+s.possibleListingPages,
  '- Article downloads: 0; verified claims: 0; eligible evidence: 0','',
  '## Pending link queue',''];
 if(!packet.items.length)
  out.push('No indexed source links available. Keep evidence gates blocked.','');
 for(const item of packet.items){
  out.push('- **'+md(item.title)+'** — ['+md(item.publisher)+']('+item.url+')');
  if(item.pageShapeHint==='possible_directory_or_listing')
   out.push('  - **Review priority:** This link may be a directory or listing rather than a news article. Manually verify source relevance.');
  out.push('  - '+item.id+'; search lens: '+item.searchLens+
   '; captured UTC: '+item.capturedAt);
  out.push('  - Pending: publisher identity, location relevance, publication date, source rights and actual article claims.');
 }
 out.push('','## Search lenses (not factual evidence)','');
 for(const [name,n] of Object.entries(packet.searchLensCounts))
  out.push('- '+name+': '+n+' tagged links; signal not established.');
 out.push('','## Unmet gates','');
 for(const x of packet.blockers)out.push('- '+x.replaceAll('_',' '));
 out.push('','## Operator review checklist','');
 for(const x of packet.checks)out.push('- '+x.replaceAll('_',' '));
 out.push('','**Next:** Verify publisher pages manually, document source access rights and publication dates, inspect attributed primary facts, and search for credible counter-evidence.','',
 '**Safety:** This review queue is not a source registry approval, evidence record, market conclusion, or permission to crawl. No LLM calls, publisher requests or Cloudflare writes occurred.','');
 return out.join('\n');
}
