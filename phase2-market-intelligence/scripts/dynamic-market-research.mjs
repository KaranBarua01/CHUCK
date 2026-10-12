#!/usr/bin/env node
// CLI runtime inputs; optional local source notes. No web or Cloudflare I/O.
import {readFileSync,statSync} from 'node:fs';
import {parseDynamicResearchArgs,prepareDynamicResearch,renderDynamicResearch}
  from '../shared/dynamicMarketResearch.js';

const usage=[
 'Usage: npm run research:dynamic --',
 '  --market "Market name" --region "Geographic area"',
 '  --question "Your research question (10+ characters)"',
 '  [--signals demand,capacity,risk] [--lookback-days 90]',
 '  [--max-sources 10] [--as-of 2026-10-12T16:00:00Z]',
 '  [--cards-file local-reviewed-source-notes.json]',
 'Sources are NOT searched or fetched by this command.',
].join('\n');
if(process.argv.length===3&&process.argv[2]==='--help'){
 process.stdout.write(usage+'\n');
}else{
 try{
  const params=parseDynamicResearchArgs(process.argv.slice(2));
  let cards=[];
  if(params.cardsFile!==null){
   if(statSync(params.cardsFile).size>65536)
     throw new TypeError('Local notes file exceeds 64 KiB');
   try{cards=JSON.parse(readFileSync(params.cardsFile,'utf8'));}
   catch{throw new TypeError('Invalid local source-notes JSON');}
  }
  process.stdout.write(renderDynamicResearch(prepareDynamicResearch({
   research:params.research,asOf:params.asOf,cards,
  })));
 }catch(e){
  console.error('Dynamic research stopped: '+
   (e instanceof TypeError?e.message:'Cannot read the supplied local file'));
  console.error(usage);
  process.exitCode=1;
 }
}
