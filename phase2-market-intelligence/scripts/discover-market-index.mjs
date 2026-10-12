#!/usr/bin/env node
// ONE optional GDELT DOC 2.0 index request; local CLI only.
// Never fetches publisher content, deploys Workers, modifies D1 or calls AI.
import {readLocalTermMemory,saveLocalTermMemory} from './local-term-store.mjs';
import {approvedMarketTerms,emptyTermMemory,observeMarketTerms}
  from '../shared/marketTermMemory.js';
import {parseDynamicResearchArgs} from '../shared/dynamicMarketResearch.js';
import {planGdeltDiscovery,normalizeGdeltArticleIndex}
  from '../shared/gdeltDiscovery.js';
import {GDELT_OPERATOR_CONFIRM,requestOnePublicGdeltIndex}
  from './public-gdelt-transport.mjs';
import {reserveOnePublicSearch,LOCAL_GDELT_BUDGET_FILE}
  from './local-gdelt-budget.mjs';
import {BRIEF_MODE,buildOfflineMarketBrief,renderOfflineMarketBrief}
  from '../shared/offlineMarketBrief.js';
import {writeFileSync} from 'node:fs';

const usage=[
 'Usage: npm run research:discover --',
 '  --market "Any market" --region "Region"',
 '  --question "Research objective (10+ characters)"',
 '  [--signals demand,capacity,risk] [--lookback-days 30]',
 '  [--max-sources 5] [--memory-file chuck-term-memory.json]',
 '  [--focus-reviewed-term yes]',
 '  [--save-cards-file result.gdelt-discovery.json]',
 '  [--confirm-live-search '+GDELT_OPERATOR_CONFIRM+']',
 '',
 'Without explicit confirmation: PLAN ONLY, no network.',
 'With confirmation: ONE bounded public GDELT API request, max 8 indexed links.',
 'No publisher scraping, verification, production deployment or D1 mutations.',
].join('\n');

function extras(argv){
 const rest=[],opts={confirmation:null,focusReviewed:false,saveCardsFile:null};
 const special={
  '--confirm-live-search':'confirmation',
  '--focus-reviewed-term':'focusReviewed',
  '--save-cards-file':'saveCardsFile',
 };
 for(let i=0;i<argv.length;i++){
  const option=special[argv[i]];
  if(!option){rest.push(argv[i]);continue;}
  if(i+1>=argv.length||argv[i+1].startsWith('--')||
   opts[option]!==null&&option!=='focusReviewed'||
   option==='focusReviewed'&&opts.focusReviewed!==false)
   throw new TypeError('Duplicate or missing live search option');
  const value=argv[++i];
  opts[option]=option==='focusReviewed'?value==='yes'?true:
   value==='no'?false:(()=>{throw new TypeError('Use yes or no for term focus');})():value;
 }
 return {rest,...opts};
}
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(usage+'\n');
 }else{
  const opts=extras(process.argv.slice(2));
  const args=parseDynamicResearchArgs(opts.rest);
  if(args.cardsFile!==null)throw new TypeError('Live discovery cannot fetch a user-supplied cards file');
  const memory=args.memoryFile===null?emptyTermMemory():readLocalTermMemory(args.memoryFile);
  const approved=approvedMarketTerms(memory,{...args.research,maxTerms:1});
  const focus=opts.focusReviewed?(approved[0]??null):null;
  if(opts.focusReviewed&&focus===null)
   throw new TypeError('No reviewed term available in this market/region');
  const plan=planGdeltDiscovery(args.research,{asOf:args.asOf,termFocus:focus});
  if(opts.confirmation===null){
   if(opts.saveCardsFile!==null)
    throw new TypeError('Cannot save cards before executing a provider request');
   process.stdout.write('# CHUCK | GDELT public index search — PLAN ONLY\n\n'+
    '**Dynamic query:** '+plan.query+'\n\n'+
    '**URL:** '+plan.requestUrl+'\n\n'+
    '**Network requests: 0.** No query was sent; no sources discovered.\n'+
    'To execute ONE capped search, add --confirm-live-search '+GDELT_OPERATOR_CONFIRM+
    '. The query can still return zero links, and results remain unverified.\n');
  }else{
   if(opts.confirmation!==GDELT_OPERATOR_CONFIRM)
    throw new TypeError('Explicit one-request confirmation did not match');
   const now=new Date();
   const asOfMs=Date.parse(args.asOf);
   if(!Number.isFinite(asOfMs)||Math.abs(now.getTime()-asOfMs)>10*60*1000)
    throw new TypeError('Live search as-of must be within ten minutes of actual UTC now');
   if(opts.saveCardsFile!==null&&!/^[a-zA-Z0-9_.-]{1,100}\.gdelt-discovery\.json$/.test(opts.saveCardsFile))
    throw new TypeError('Use a local *.gdelt-discovery.json output filename');
   // Budget reservation is consumed even on an API timeout or malformed response:
   // avoids retry storms while the provider is unavailable/rate-limited.
   const budget=reserveOnePublicSearch(LOCAL_GDELT_BUDGET_FILE,{
    nowUtc:now.toISOString().slice(0,19)+'Z',
   });
   const response=await requestOnePublicGdeltIndex(plan,{
    confirmation:opts.confirmation,
   });
   const result=normalizeGdeltArticleIndex(response.json,plan);
   const brief=buildOfflineMarketBrief({
    version:BRIEF_MODE,origin:'search_discovered',
    asOf:args.asOf,research:args.research,cards:result.cards,
   });
   let learned=0;
   if(args.memoryFile!==null&&result.cards.length){
    const observation=observeMarketTerms(memory,brief);
    saveLocalTermMemory(args.memoryFile,observation.memory);
    learned=observation.newTerms.length;
   }
   if(opts.saveCardsFile!==null)
    writeFileSync(opts.saveCardsFile,JSON.stringify(result.cards,null,2)+'\n',{
     encoding:'utf8',flag:'wx',mode:0o600,
    });
   process.stdout.write(
    '# CHUCK | REAL Public Index Discovery — UNVERIFIED LINKS\n\n'+
    '**Provider:** GDELT DOC 2.0 public article index (not GDELT Cloud)\n\n'+
    '**Search:** '+plan.query+'\n\n'+
    '**Provider requests:** 1; source publisher requests: 0; D1 writes: 0; model calls: 0\n\n'+
    '**Today local request budget:** '+budget.used+'/'+budget.dailyLimit+
    ' (UTC '+budget.dayUtc+')\n\n'+
    '**Provider records returned:** '+result.returnedCount+
    '; accepted indexed links: '+result.acceptedCount+
    '; rejected/duplicate: '+result.rejectedCount+'\n\n'+
    '**New pending vocabulary:** '+learned+
    ' (source-index headlines are NOT verified evidence)\n\n'+
    '**Publication dates and regional relevance:** NOT verified. '+ 
    'Provider index time, when available, is not the article publication date.\n\n'+
    renderOfflineMarketBrief(brief)+'\n');
  }
 }
}catch(e){
 console.error('Public index discovery stopped: '+
  (e instanceof TypeError?e.message:
    'The public provider request or local file operation failed'));
 console.error('No automated retries. Any reserved daily request remains consumed.');
 console.error(usage);
 process.exitCode=1;
}
