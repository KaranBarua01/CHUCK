// Chuck Build 07A: deterministic offline brief of UNVERIFIED source notes.
// Never fetch, write D1, invoke an LLM, or claim that source access is approved.
import {validateResearchRequest} from './contracts.js';
import {SIGNAL_POLARITIES} from './taxonomy.js';

export const BRIEF_MODE='chmi-offline-brief-v1';
const POLARITIES=new Set(SIGNAL_POLARITIES);
const UTC=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const TOP=['version','origin','asOf','research','cards'];
const FIELDS=['sourceId','publisher','url','title','publishedAt',
 'capturedAt','signalType','polarity','note'];
const SECRET=/^(token|api_key|apikey|access_token|key|auth|authorization|secret|password)$/i;
const ACTIONS=Object.freeze({
 missing:'Find an attributed source before interpreting this angle',
 opposing:'Reconcile the opposing submitted notes with primary evidence',
 corroborate:'Find independent confirmation from another publisher',
 challenge:'Deliberately search for counter-evidence',
 verify:'Verify the original source documents and any numerical claims',
});
function exact(o,keys){
 if(!o||typeof o!=='object'||Array.isArray(o)||
    Object.keys(o).length!==keys.length||
    Object.keys(o).some(k=>!keys.includes(k)))
   throw new TypeError('Unexpected offline brief input fields');
}
function line(s,min,max){
 return typeof s==='string'&&s===s.trim()&&
 s.length>=min&&s.length<=max&&!/[\u0000-\u001f\u007f<>]/.test(s);
}
function time(s){
 if(typeof s!=='string'||!UTC.test(s))throw new TypeError('Strict UTC timestamp required');
 const n=Date.parse(s);
 if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,19)!==s.slice(0,19))
   throw new TypeError('Invalid UTC calendar date');
 return n;
}
function canonical(raw,origin){
 if(typeof raw!=='string'||raw.length>2048||/[()<>\[\]\s]/.test(raw))
   throw new TypeError('Unsafe canonical source URL');
 let url;
 try{url=new URL(raw);}catch{throw new TypeError('Invalid HTTPS source URL');}
 if(url.protocol!=='https:'||url.toString()!==raw||url.username||
    url.password||url.port||url.hash||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname)||
    ['.localhost','.local','.internal','.onion','.test','.invalid'].some(x=>url.hostname.endsWith(x))||
    /^\d+(?:\.\d+){3}$/.test(url.hostname)||
    [...url.searchParams.keys()].some(k=>SECRET.test(k)))
   throw new TypeError('Unsafe canonical source URL');
 const fake=url.hostname==='example.org'||url.hostname.endsWith('.example.org');
 if((origin==='fictional_demo'&&!url.hostname.endsWith('.example.org'))||
    (origin==='operator_supplied'&&fake))
   throw new TypeError('Source URL does not match declared origin');
 return url;
}
function md(s){
 return s.replace(/\\/g,'\\\\').replace(/[\[\]_*|\x60]/g,'\\$&');
}
const date=s=>s===null?'unknown':s.slice(0,10);

export function buildOfflineMarketBrief(input){
 exact(input,TOP);
 if(input.version!==BRIEF_MODE||
    !['fictional_demo','operator_supplied','search_discovered','bing_news_discovered'].includes(input.origin))
   throw new TypeError('Unsupported brief version or origin');
 const now=time(input.asOf),research=validateResearchRequest(input.research);
 if(!Array.isArray(input.cards)||input.cards.length>30)
   throw new TypeError('At most 30 source notes permitted');
 const seen=new Set(),ids=new Set(),cutoff=now-research.lookbackDays*86400000;
 const cards=input.cards.map(card=>{
   exact(card,FIELDS);
   const prefix=input.origin==='fictional_demo'?'source_test_':
    ['search_discovered','bing_news_discovered'].includes(input.origin)?'source_discovery_':'source_manual_';
   if(typeof card.sourceId!=='string'||
      !new RegExp('^'+prefix+'[a-z0-9_]{3,45}$').test(card.sourceId)||
      !line(card.publisher,3,160)||!line(card.title,3,240)||
      !research.signalTypes.includes(card.signalType)||
      !POLARITIES.has(card.polarity)||
      (card.note!==null&&!line(card.note,20,700))||
      (card.note===null&&card.polarity!=='context_only'))
     throw new TypeError('Invalid unverified source note');
   const url=canonical(card.url,input.origin);
   const capture=time(card.capturedAt);
   const publication=card.publishedAt===null?null:time(card.publishedAt);
   if(capture>now+300000||(publication!==null&&publication>capture))
     throw new TypeError('Future or inconsistent source date');
   const key=card.sourceId+'\n'+url.toString();
   if(seen.has(key))throw new TypeError('Duplicate source link');
   seen.add(key);ids.add(card.sourceId);
   return Object.freeze({
    ...card,url:url.toString(),host:url.hostname,
    outsideWindow:publication===null||publication<cutoff,
    verification:'unverified',publicationEligible:false,
   });
 });
 if(ids.size>research.maxSources||ids.size>10)
   throw new TypeError('Source count exceeds research cap');
 cards.sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt)||
  a.sourceId.localeCompare(b.sourceId)||a.url.localeCompare(b.url));
 const angles=research.signalTypes.map(signal=>{
   const items=cards.filter(c=>c.signalType===signal);
   const count=p=>items.filter(c=>c.polarity===p).length;
   const domains=new Set(items.map(c=>c.host)).size;
   const supports=count('supports'),contradicts=count('contradicts');
   const action=items.length===0?'missing':
     supports&&contradicts?'opposing':
     domains<2?'corroborate':
     !contradicts?'challenge':'verify';
   return Object.freeze({signal,count:items.length,supports,contradicts,
    mixed:count('mixed'),context:count('context_only'),domains,
    nextResearch:action,direction:'not_established'});
 });
 return Object.freeze({
  mode:'offline_unverified_market_brief',origin:input.origin,asOf:input.asOf,
  research:Object.freeze(research),cards:Object.freeze(cards),
  angles:Object.freeze(angles),
  coverage:Object.freeze({
   cards:cards.length,sourceIds:ids.size,
   publishers:new Set(cards.map(c=>c.publisher.toLowerCase())).size,
   domains:new Set(cards.map(c=>c.host)).size,
   unknownOrOld:cards.filter(c=>c.outsideWindow).length,
   contradictoryCards:cards.filter(c=>c.polarity==='contradicts').length,
  }),
  decisionReady:false,publicationEligible:false,manualReviewRequired:true,
  publisherRightsVerified:false,externalRequests:0,d1Writes:0,modelCalls:0,
 });
}

export function renderOfflineMarketBrief(brief){
 if(!brief||brief.mode!=='offline_unverified_market_brief'||
    brief.decisionReady!==false||brief.publicationEligible!==false)
   throw new TypeError('Only nonpublishable unverified briefs can be rendered');
 const r=brief.research,c=brief.coverage;
 const lines=[
  '# CHUCK | Market Intelligence Brief — UNVERIFIED','',
  '**Market:** '+md(r.market)+'  ',
  '**Region:** '+md(r.region)+'  ',
  '**As of (UTC):** '+brief.asOf+'  ',
  '**Data:** '+(brief.origin==='fictional_demo'?
    'FICTIONAL DEMO; NOT REAL MARKET DATA':brief.origin==='search_discovered'?
    'GDELT-indexed article LINKS only; publisher content not fetched or verified':
    brief.origin==='bing_news_discovered'?
    'Bing News RSS LINK metadata only; publisher pages not fetched or verified':
    'Operator-supplied links and notes; not independently verified'),
  '',
  '**Research question:** '+md(r.question),'',
  '**Decision status: NOT READY.** Source notes are not verified market facts. This is a research organizer, not an automated recommendation.','',
  '## Coverage','',
  '- Cards: '+c.cards+'; source IDs: '+c.sourceIds+'; publishers: '+
    c.publishers+'; domains: '+c.domains,
  '- Publisher publication date unknown or outside '+r.lookbackDays+'-day window: '+c.unknownOrOld,
  '- Operator-tagged contradictions: '+c.contradictoryCards,'',
  '## Signal map (submitted notes, not market movements)','',
  '| Angle | Cards | Supports | Contradicts | Mixed | Context | Investigate next |',
  '| --- | ---: | ---: | ---: | ---: | ---: | --- |',
 ];
 for(const a of brief.angles)
   lines.push('| '+a.signal+' | '+a.count+' | '+a.supports+' | '+a.contradicts+
     ' | '+a.mixed+' | '+a.context+' | '+ACTIONS[a.nextResearch]+' |');
 lines.push('','## Source links and notes','',
  ['search_discovered','bing_news_discovered'].includes(brief.origin)?
  'Search-lens tags come from the research request, NOT the article contents; no headline has been fact-checked.':
  'Every polarity is an operator tag, not a fact established by Chuck.','');
 if(!brief.cards.length)lines.push('No source notes supplied. Add links and notes before interpreting the market.','');
 for(const item of brief.cards){
   lines.push('- **'+item.signalType+' / '+item.polarity+'** — ['+
     md(item.title)+']('+item.url+')');
   lines.push('  - '+md(item.publisher)+'; published '+date(item.publishedAt)+
     '; captured '+date(item.capturedAt)+
     (item.publishedAt===null?'; **publisher publication date unverified; feed recency checked separately**':item.outsideWindow?'; **publisher publication date outside lookback**':''));
   lines.push('  - Note: '+(item.note===null?'Headline metadata only; no claim.':
     md(item.note)+' **(unverified)**'));
 }
 lines.push('','## Next research direction (not a market verdict)','');
 for(const a of brief.angles)lines.push('- **'+a.signal+'**: '+ACTIONS[a.nextResearch]+'.');
 lines.push('','## ChatGPT handoff','',
  'Treat this brief as unverified operator-supplied information. Check linked primary sources separately, seek counter-evidence, distinguish claims from independently supported facts, and summarize what is known, unknown and worth investigating next. Do not invent market direction, publisher rights or missing citations.','',
  '**Safety:** This report made zero source downloads, D1 writes, Worker deployments or AI API calls.','');
 return lines.join('\n');
}
