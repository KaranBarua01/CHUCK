#!/usr/bin/env node
// One explicitly permitted public Bing News RSS feed request. Never article fetch.
import {writeFileSync,lstatSync} from 'node:fs';
import {readLocalTermMemory,saveLocalTermMemory} from './local-term-store.mjs';
import {approvedMarketTerms,emptyTermMemory,observeMarketTerms} from '../shared/marketTermMemory.js';
import {parseDynamicResearchArgs} from '../shared/dynamicMarketResearch.js';
import {planBingNewsDiscovery,normalizeBingNewsRss} from '../shared/bingNewsDiscovery.js';
import {BING_NEWS_CONFIRM,requestOneBingNewsRss} from './public-bing-rss-transport.mjs';
import {reserveOneBingNewsSearch,LOCAL_BING_NEWS_BUDGET_FILE} from './local-bing-news-budget.mjs';
import {BRIEF_MODE,buildOfflineMarketBrief,renderOfflineMarketBrief} from '../shared/offlineMarketBrief.js';
import {explainPublicDiscoveryFailure} from '../shared/discoveryFailure.js';

const usage=[
 'Usage: npm run research:discover-bing --',
 '  --market "Market" --region "Region" --question "Research question"',
 '  [--signals demand,technology,risk] [--lookback-days 30] [--max-sources 5]',
 '  [--memory-file chuck-term-memory.json] [--focus-reviewed-term yes]',
 '  [--search-lens demand|technology|risk|counter_evidence|other-requested-signal]',
 '  [--save-cards-file name.bing-discovery.json]',
 '  [--save-feed-file name.bing-feed.xml] (optional local replay snapshot)',
 '  [--confirm-live-search '+BING_NEWS_CONFIRM+']',
 'No confirmation: preview ONLY (zero requests).',
 'Confirmation: one public Bing News RSS request, no publisher crawling.',
].join('\n');

function parseExtras(argv){
 const ordinary=[],special={confirmation:null,focus:null,save:null,feed:null,lens:null};
 const mapping={
  '--confirm-live-search':'confirmation',
  '--focus-reviewed-term':'focus',
  '--save-cards-file':'save',
  '--save-feed-file':'feed',
  '--search-lens':'lens',
 };
 for(let i=0;i<argv.length;i++){
  const key=mapping[argv[i]];
  if(key===undefined){ordinary.push(argv[i]);continue;}
  if(special[key]!==null||i+1>=argv.length||argv[i+1].startsWith('--'))
   throw new TypeError('Missing or duplicated discovery option');
  special[key]=argv[++i];
 }
 if(special.focus!==null&&!['yes','no'].includes(special.focus))
  throw new TypeError('Expected yes or no for reviewed term focus');
 return {...special,ordinary};
}
let stage='input_validation',quotaReserved=false;
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(usage+'\n');
 }else{
  const opts=parseExtras(process.argv.slice(2));
  const args=parseDynamicResearchArgs(opts.ordinary);
  if(args.cardsFile!==null)
   throw new TypeError('A public feed search does not accept source cards as input');
  stage='local_memory_read';
  const memory=args.memoryFile===null?emptyTermMemory():readLocalTermMemory(args.memoryFile);
  const known=approvedMarketTerms(memory,{...args.research,maxTerms:1});
  const focus=opts.focus==='yes'?known[0]??null:null;
  if(opts.focus==='yes'&&focus===null)
   throw new TypeError('No reviewed terminology in this market/region');
  const plan=planBingNewsDiscovery(args.research,{asOf:args.asOf,termFocus:focus,
   searchLens:opts.lens});
  if(opts.confirmation===null){
   if(opts.save!==null||opts.feed!==null)
    throw new TypeError('Cannot save files without executing discovery');
   process.stdout.write('# CHUCK | Bing News RSS — PLAN ONLY\n\n'+
    '**Query:** '+plan.query+'\n\n'+
    '**Search lens:** '+(plan.searchLens??'broad_legacy')+' (query selection, not evidence classification)\n\n'+
    '**URL:** '+plan.requestUrl+'\n\n'+
    '**Network requests: 0.** No sources retrieved or saved.\n'+
    'Bing News RSS is an unversioned feed; terms and availability require review.\n'+
    'To authorize ONE request, add --confirm-live-search '+BING_NEWS_CONFIRM+'.\n');
  }else{
   if(opts.confirmation!==BING_NEWS_CONFIRM)
    throw new TypeError('Bing News RSS live-search confirmation did not match');
   const now=new Date();
   if(!Number.isFinite(Date.parse(args.asOf))||
    Math.abs(now.getTime()-Date.parse(args.asOf))>600000)
    throw new TypeError('Live search as-of must be within ten minutes of now');
   if(opts.save!==null){
    if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\.bing-discovery\.json$/.test(opts.save))
     throw new TypeError('Use a local *.bing-discovery.json output filename');
    stage='local_output_preflight';
    try{
     lstatSync(opts.save);
     throw new TypeError('Selected output file already exists; use another name');
    }catch(error){if(error?.code!=='ENOENT')throw error;}
   }
   if(opts.feed!==null){
    if(!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\.bing-feed\.xml$/.test(opts.feed))
     throw new TypeError('Use a local *.bing-feed.xml filename');
    stage='local_feed_preflight';
    try{
     lstatSync(opts.feed);
     throw new TypeError('Selected feed snapshot already exists; use another name');
    }catch(error){if(error?.code!=='ENOENT')throw error;}
   }
   stage='local_budget_reservation';
   const budget=reserveOneBingNewsSearch(LOCAL_BING_NEWS_BUDGET_FILE,{
    nowUtc:now.toISOString().slice(0,19)+'Z',
   });
   quotaReserved=true;
   stage='provider_request';
   const response=await requestOneBingNewsRss(plan,{confirmation:opts.confirmation});
   if(opts.feed!==null){
    stage='local_feed_snapshot_write';
    // Explicitly requested. Keep the 64 KiB RSS metadata locally for
    // reproducible, zero-network offline diagnosis if normalization fails.
    writeFileSync(opts.feed,response.bytes,{flag:'wx',mode:0o600});
   }
   stage='provider_response_normalization';
   const results=normalizeBingNewsRss(response.bytes,plan);
   const brief=buildOfflineMarketBrief({
    version:BRIEF_MODE,origin:'bing_news_discovered',
    research:args.research,asOf:args.asOf,cards:results.cards,
   });
   const report=renderOfflineMarketBrief(brief);
   let learned=0;
   stage='local_term_memory_write';
   if(args.memoryFile!==null&&results.cards.length){
    const observation=observeMarketTerms(memory,brief);
    saveLocalTermMemory(args.memoryFile,observation.memory);
    learned=observation.newTerms.length;
   }
   stage='local_output_write';
   if(opts.save!==null)
    writeFileSync(opts.save,JSON.stringify(results.cards,null,2)+'\n',{
     encoding:'utf8',flag:'wx',mode:0o600,
    });
   stage='report_render';
   process.stdout.write('# CHUCK | Bing News RSS Discovery — UNVERIFIED\n\n'+
    '**Provider:** Bing News public RSS search feed (unversioned)\n\n'+
    '**Search:** '+plan.query+'\n\n'+
    '**Search lens:** '+(plan.searchLens??'broad_legacy')+' (NOT article content classification)\n\n'+
    '**Provider requests:** 1; publisher requests: 0; D1 writes: 0; model calls: 0\n\n'+
    '**Today local Bing RSS budget:** '+budget.used+'/'+budget.dailyLimit+
    ' (UTC '+budget.dayUtc+')\n\n'+
    '**Feed items:** '+results.returnedCount+
    '; candidate URLs retained (RSS date and URL checks only): '+results.acceptedCount+
    '; rejected or duplicate: '+results.rejectedCount+'\n\n'+
    '**Rejection reasons (counts only; no source URLs exposed):**\n'+
    Object.entries(results.rejectionReasons).filter(([,count])=>count>0)
      .map(([reason,count])=>'- '+reason+': '+count+'\n').join('')+
    (results.rejectedCount===0?'- None\n':'')+'\n'+
    '**Feed timestamp diagnostics (not verified publisher dates):**\n'+
    ' - dated: '+results.feedDateDiagnostics.dated+'; undated/unparsed: '+
      results.feedDateDiagnostics.undatedOrUnparseable+'\n'+
    ' - within requested period: '+results.feedDateDiagnostics.withinWindow+'\n'+
    ' - older than lookback: '+results.feedDateDiagnostics.beforeLookback+'\n'+
    ' - ahead of as-of time: '+results.feedDateDiagnostics.afterCapture+'\n'+
    ' - earliest feed time: '+(results.feedDateDiagnostics.oldestFeedTimestampUtc??'unknown')+'\n'+
    ' - latest feed time: '+(results.feedDateDiagnostics.newestFeedTimestampUtc??'unknown')+'\n\n'+
    '**New pending vocabulary:** '+learned+'\n\n'+
    '**Caution:** No article body or claim was verified. Geography and dates remain unverified.\n\n'+
    report+'\n');
  }
 }
}catch(error){
 const diagnosis=explainPublicDiscoveryFailure(error,{stage,quotaReserved});
 console.error('Bing RSS discovery stopped.');
 console.error('Failure stage: '+diagnosis.stage);
 console.error('Failure category: '+diagnosis.category);
 console.error('Reason: '+diagnosis.detail);
 console.error(diagnosis.budgetNotice);
 console.error('Read-only Bing budget status: npm run research:bing-status');
 console.error('No automatic retries.');
 console.error(usage);
 process.exitCode=1;
}
