#!/usr/bin/env node
// CLI runtime inputs; optional local source notes. No web or Cloudflare I/O.
import {readFileSync,statSync} from 'node:fs';
import {readLocalTermMemory,saveLocalTermMemory} from './local-term-store.mjs';
import {observeMarketTerms} from '../shared/marketTermMemory.js';
import {parseDynamicResearchArgs,prepareDynamicResearch,renderDynamicResearch}
  from '../shared/dynamicMarketResearch.js';

const usage=[
 'Usage: npm run research:dynamic --',
 '  --market "Market name" --region "Geographic area"',
 '  --question "Your research question (10+ characters)"',
 '  [--signals demand,capacity,risk] [--lookback-days 90]',
 '  [--max-sources 10] [--as-of 2026-10-12T16:00:00Z]',
 '  [--cards-file local-source-notes.json]',
 '  [--memory-file chuck-term-memory.json]',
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
  let memory=params.memoryFile===null?undefined:readLocalTermMemory(params.memoryFile);
  if(params.memoryFile!==null&&params.cardsFile!==null&&cards.length){
   const prepared=prepareDynamicResearch({
    research:params.research,asOf:params.asOf,cards,termMemory:memory,
   });
   const result=observeMarketTerms(memory,prepared.brief);
   memory=saveLocalTermMemory(params.memoryFile,result.memory);
   console.error('TERMS: remembered '+result.newTerms.length+
    ' new pending terms; '+result.observedAgain.length+
    ' previously observed terms. Terms need operator review before query expansion.');
  }
  process.stdout.write(renderDynamicResearch(prepareDynamicResearch({
   research:params.research,asOf:params.asOf,cards,termMemory:memory,
  })));
 }catch(e){
  console.error('Dynamic research stopped: '+
   (e instanceof TypeError?e.message:'Cannot read the supplied local file'));
  console.error(usage);
  process.exitCode=1;
 }
}
