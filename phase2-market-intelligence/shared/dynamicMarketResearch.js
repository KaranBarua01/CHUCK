// Chuck Build 07B: dynamic, per-request research plan + unverified brief.
// Pure function. NO search execution, source fetching, D1 or AI invocation.
import {validateResearchRequest} from './contracts.js';
import {compileSearchPreview} from './queryPlaybook.js';
import {BRIEF_MODE,buildOfflineMarketBrief,renderOfflineMarketBrief}
  from './offlineMarketBrief.js';
import {emptyTermMemory,approvedMarketTerms,termMemoryScopeStats}
  from './marketTermMemory.js';

const REQUIRED_FLAGS=new Set(['market','region','question']);
const ALLOWED_FLAGS=new Set(['market','region','question','signals',
  'lookback-days','max-sources','as-of','cards-file','memory-file']);

function safeResearchText(value){
  return typeof value==='string'&&
    !/[<>\x60]/.test(value)&&
    !/[\u0000-\u001f\u007f]/.test(value);
}
function intFlag(value,label){
  if(!/^[0-9]+$/.test(value))throw new TypeError('Invalid '+label+' integer');
  return Number(value);
}
export function parseDynamicResearchArgs(argv){
  if(!Array.isArray(argv)||argv.length===0)
    throw new TypeError('Market, region and question must be supplied at runtime');
  const raw={};
  for(let i=0;i<argv.length;i+=2){
    const flag=argv[i],value=argv[i+1];
    if(typeof flag!=='string'||!flag.startsWith('--')||
       !ALLOWED_FLAGS.has(flag.slice(2))||
       typeof value!=='string'||value.length===0||value.startsWith('--')||
       Object.hasOwn(raw,flag.slice(2)))
      throw new TypeError('Unsupported, repeated or missing research option');
    raw[flag.slice(2)]=value;
  }
  if([...REQUIRED_FLAGS].some(flag=>!Object.hasOwn(raw,flag)))
    throw new TypeError('A market, region and question are required');
  const research=validateResearchRequest({
    market:raw.market,
    region:raw.region,
    question:raw.question,
    ...(raw.signals!==undefined?{signalTypes:raw.signals.split(',').map(x=>x.trim())}:{}),
    ...(raw['lookback-days']!==undefined?{lookbackDays:intFlag(raw['lookback-days'],'lookback-days')}:{}),
    ...(raw['max-sources']!==undefined?{maxSources:intFlag(raw['max-sources'],'max-sources')}:{}),
  });
  if(![research.market,research.region,research.question].every(safeResearchText))
    throw new TypeError('Unsafe research text');
  const asOf=raw['as-of']??new Date().toISOString().replace(/\.\d{3}Z$/,'Z');
  return Object.freeze({research:Object.freeze(research),asOf,
   cardsFile:raw['cards-file']??null,memoryFile:raw['memory-file']??null});
}

export function prepareDynamicResearch({research,asOf,cards=[],termMemory=emptyTermMemory()}={}){
  const normalized=validateResearchRequest(research);
  if(![normalized.market,normalized.region,normalized.question].every(safeResearchText))
    throw new TypeError('Unsafe research text');
  const brief=buildOfflineMarketBrief({
    version:BRIEF_MODE,origin:'operator_supplied',asOf,
    research:normalized,cards,
  });
  const search=compileSearchPreview(normalized);
  const dateFloor=new Date(
    Date.parse(asOf)-normalized.lookbackDays*86400000).toISOString().slice(0,10);
  const approved=approvedMarketTerms(termMemory,normalized);
  const scopeTerms=termMemoryScopeStats(termMemory,normalized);
  const queries=search.queries.map(item=>Object.freeze({
    id:item.templateId,signal:item.signal,purpose:item.purpose,
    suggestedQuery:item.query+' after:'+dateFloor,
    approvedSourceIds:Object.freeze([]),executed:false,
  }));
  // At most two operator-approved vocabulary terms expand suggestions.
  // "Approved term" never means verified fact or permitted source access.
  for(const [index,term] of approved.entries())queries.push(Object.freeze({
    id:'reviewed_term_'+(index+1),signal:'reviewed_term',
    purpose:'Explore operator-reviewed market vocabulary (not verified facts)',
    suggestedQuery:'"'+normalized.market+'" "'+normalized.region+'" "'+
      term+'" after:'+dateFloor,
    approvedSourceIds:Object.freeze([]),executed:false,
  }));
  return Object.freeze({
    mode:'runtime_request_research_plan',
    market:normalized.market,region:normalized.region,
    question:normalized.question,asOf,
    lookbackDays:normalized.lookbackDays,
    queries:Object.freeze(queries),
    reviewedTerms:Object.freeze(approved),
    rememberedTerms:Object.freeze(scopeTerms),
    brief,sourceSearchExecuted:false,
    eligibleAutomatedSources:0,publicationEligible:false,
    networkRequests:0,cloudflareWrites:0,modelCalls:0,
  });
}

export function renderDynamicResearch(packet){
  if(!packet||packet.mode!=='runtime_request_research_plan'||
     packet.sourceSearchExecuted!==false||
     packet.eligibleAutomatedSources!==0||
     packet.publicationEligible!==false||
     !Array.isArray(packet.queries))
    throw new TypeError('Only nonexecuted dynamic research plans can be rendered');
  const out=[
    '# CHUCK | Dynamic Market Research — SEARCH PLAN ONLY','',
    '**Runtime-selected market:** '+packet.market,
    '**Runtime-selected region:** '+packet.region,
    '**As of (UTC):** '+packet.asOf,
    '**Lookback days:** '+packet.lookbackDays,
    '**Research question:** '+packet.question,'',
    '**Status:** Search queries are suggestions, NOT executed searches.',
    'No sources are approved for automated crawling by this command.','',
    '## Research queries to investigate','',
  ];
  for(const query of packet.queries){
    out.push('**'+query.signal+' — '+query.purpose+'**');
    // Indented code avoids treating query text as a Markdown link or command.
    out.push('','    '+query.suggestedQuery,'');
  }
  if(packet.rememberedTerms?.length){
    out.push('## Learned vocabulary — source-linked, not verified knowledge','');
    out.push('These terms were observed in unverified notes or indexed link metadata. Only explicitly reviewed terms are used to expand research queries.');
    out.push('');
    for(const item of packet.rememberedTerms.slice(0,20))
      out.push('- '+item.term+' — '+item.status+'; source references: '+item.referenceCount);
    if(packet.rememberedTerms.length>20)
      out.push('- More terms are retained locally; showing the first 20.');
    out.push('');
  }
  out.push('---','',renderOfflineMarketBrief(packet.brief),'',
    '**Dynamic research limitation:** These query templates are built from the input market/region, not from search results. The attached brief remains unverified; adding sources requires a separately collected, manually reviewed source-notes file.','','');
  return out.join('\n');
}
