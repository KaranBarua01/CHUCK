#!/usr/bin/env node
// Read-only multi-lens query preview: NEVER executes a Bing search.
import {parseDynamicResearchArgs} from '../shared/dynamicMarketResearch.js';
import {listBingLensQueries} from '../shared/bingNewsSearchLenses.js';
import {planBingNewsDiscovery} from '../shared/bingNewsDiscovery.js';

const usage=[
 'Usage: npm run research:plan-bing-lenses --',
 '  --market "Market" --region "Region" --question "Research question"',
 '  --signals demand,technology,risk [--lookback-days 30]',
 '  [--max-sources 5] [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 'Offline preview ONLY. One explicitly approved live query at a time.',
].join('\n');
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(usage+'\n');
 }else{
  const params=parseDynamicResearchArgs(process.argv.slice(2));
  if(params.cardsFile!==null||params.memoryFile!==null)
   throw new TypeError('Query planning does not accept source files or memory');
  const queryPlans=listBingLensQueries(params.research).map(c=>{
   const validated=planBingNewsDiscovery(params.research,{
    asOf:params.asOf,searchLens:c.searchLens,
   });
   return {...c,requestUrl:validated.requestUrl};
  });
  const lines=[
   '# CHUCK | Bing News Lens Query Preview — NO NETWORK','',
   '**Market:** '+params.research.market,
   '**Region:** '+params.research.region,
   '**As of UTC:** '+params.asOf,
   '**Lookback days (locally enforced on feed timestamps only):** '+
     params.research.lookbackDays,
   '**Provider requests:** 0; **publisher requests:** 0; **model calls:** 0;',
   '**New Cloudflare writes:** 0; **quota reservations:** 0','',
   '**Important:** OR, grouping and quoted phrases are best-effort query suggestions; Bing News RSS may ignore or reinterpret operators. A recent feed date is not a verified publisher date. Search tags are not market evidence.','',
  ];
  for(const choice of queryPlans){
   lines.push('## '+choice.searchLens,'',
    '**Query:** '+choice.query,'',
    '**RSS URL (for operator review only):** '+choice.requestUrl,'',
    '**Execution:** NOT RUN; choose this lens explicitly with --search-lens '+choice.searchLens,
    '');
  }
  lines.push('Only the separately confirmed research:discover-bing command can make ONE bounded Bing request. It continues to require the approval phrase, original two-request-per-UTC-day ledger, safe 64 KiB response cap, and no publisher fetch.','');
  process.stdout.write(lines.join('\n'));
 }
}catch(error){
 console.error('Bing query lens preview stopped: '+
  (error instanceof TypeError?error.message:'Invalid local planning input'));
 console.error('No provider requests or quota changes were attempted.');
 console.error(usage);
 process.exitCode=1;
}
