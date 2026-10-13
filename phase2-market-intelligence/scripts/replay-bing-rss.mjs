#!/usr/bin/env node
// Offline forensic replay of a locally provided capped Bing News RSS snapshot.
// ZERO outbound requests, quota reservations, publisher downloads or data writes.
import {readFileSync,lstatSync} from 'node:fs';
import {parseDynamicResearchArgs} from '../shared/dynamicMarketResearch.js';
import {planBingNewsDiscovery,normalizeBingNewsRss,BING_NEWS_LIMITS}
 from '../shared/bingNewsDiscovery.js';
import {BRIEF_MODE,buildOfflineMarketBrief,renderOfflineMarketBrief}
 from '../shared/offlineMarketBrief.js';

const usage=[
 'Usage: npm run research:replay-bing --',
 '  --feed-file snapshot.bing-feed.xml',
 '  --market "Market" --region "Region"',
 '  --question "Research question (10+ characters)"',
 '  --as-of "YYYY-MM-DDTHH:mm:ssZ" (original capture time)',
 '  [--signals demand,technology,risk] [--lookback-days 30]',
 '  [--max-sources 5] [--search-lens demand|technology|risk|counter_evidence]',
 'READ ONLY: no search, no budget change, no term-memory change.',
].join('\n');

try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(usage+'\n');
 }else{
  const feedFlags=argv.filter(x=>x==='--feed-file');
  if(feedFlags.length!==1)throw new TypeError('Exactly one --feed-file is required');
  const at=argv.indexOf('--feed-file'),name=argv[at+1];
  if(typeof name!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\.bing-feed\.xml$/.test(name))
   throw new TypeError('Use a local *.bing-feed.xml filename');
  let lens=null;
  const lensFlags=argv.filter(x=>x==='--search-lens');
  if(lensFlags.length>1)throw new TypeError('Only one --search-lens permitted');
  const lensAt=argv.indexOf('--search-lens');
  if(lensAt!==-1){
   lens=argv[lensAt+1];
   if(typeof lens!=='string'||lens.startsWith('--'))
    throw new TypeError('Missing --search-lens value');
  }
  const rest=argv.filter((_,i)=>i!==at&&i!==at+1&&
   (lensAt===-1||(i!==lensAt&&i!==lensAt+1)));
  if(!rest.includes('--as-of'))
   throw new TypeError('Original --as-of capture UTC is required for reproducible replay');
  const args=parseDynamicResearchArgs(rest);
  if(args.cardsFile!==null||args.memoryFile!==null)
   throw new TypeError('Offline replay does not modify source cards or term memory');
  const stat=lstatSync(name);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||
   stat.size>BING_NEWS_LIMITS.maxFeedBytes)
   throw new TypeError('Unsafe or oversized local Bing RSS snapshot');
  const plan=planBingNewsDiscovery(args.research,{asOf:args.asOf,searchLens:lens});
  const bytes=readFileSync(name);
  const result=normalizeBingNewsRss(bytes,plan);
  const brief=buildOfflineMarketBrief({
   version:BRIEF_MODE,origin:'bing_news_discovered',asOf:args.asOf,
   research:args.research,cards:result.cards,
  });
  const d=result.feedDateDiagnostics;
  process.stdout.write('# CHUCK | OFFLINE Bing RSS Replay — UNVERIFIED\n\n'+
   '**Source:** locally saved RSS metadata; NO live provider request\n\n'+
   '**Operator-declared query context (not authenticated to snapshot):** '+plan.query+'\n\n'+
   '**Search lens:** '+(plan.searchLens??'broad_legacy')+'\n\n'+
   '**Feed records:** '+result.returnedCount+
   '; accepted: '+result.acceptedCount+
   '; rejected: '+result.rejectedCount+'\n\n'+
   '**Provider-feed timestamp diagnostics (NOT verified article dates):**\n'+
   '- within lookback: '+d.withinWindow+'\n'+
   '- before lookback: '+d.beforeLookback+'\n'+
   '- after capture: '+d.afterCapture+'\n'+
   '- undated/unparsed: '+d.undatedOrUnparseable+'\n'+
   '- earliest feed date: '+(d.oldestFeedTimestampUtc??'unknown')+'\n'+
   '- latest feed date: '+(d.newestFeedTimestampUtc??'unknown')+'\n\n'+
   '**Rejection counts:**\n'+
   Object.entries(result.rejectionReasons).filter(([,count])=>count>0)
    .map(([reason,count])=>'- '+reason+': '+count+'\n').join('')+
   (result.rejectedCount===0?'- None\n':'')+
   '\n**Network requests: 0; local file writes: 0; Bing/GDELT quota changes: 0.**\n\n'+
   renderOfflineMarketBrief(brief)+'\n');
 }
}catch(error){
 console.error('Offline Bing RSS replay stopped: '+
  (error instanceof TypeError?error.message:'Cannot read or replay local RSS file'));
 console.error('Zero provider requests attempted.');
 console.error(usage);
 process.exitCode=1;
}
