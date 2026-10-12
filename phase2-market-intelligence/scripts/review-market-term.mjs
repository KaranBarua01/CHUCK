#!/usr/bin/env node
// Explicit operator review of observed vocabulary; NOT source approval.
import {readLocalTermMemory,saveLocalTermMemory} from './local-term-store.mjs';
import {reviewMarketTerm,termMemoryScopeStats} from '../shared/marketTermMemory.js';

const allowed=['memory-file','market','region','term','action'];
try{
 const pairs=process.argv.slice(2),args={};
 if(pairs.length!==10)throw new TypeError('Exactly five --name value options are required');
 for(let i=0;i<pairs.length;i+=2){
  const key=pairs[i]?.slice(2);
  if(!pairs[i]?.startsWith('--')||!allowed.includes(key)||
   Object.hasOwn(args,key)||!pairs[i+1]||pairs[i+1].startsWith('--'))
   throw new TypeError('Invalid term review arguments');
  args[key]=pairs[i+1];
 }
 if(allowed.some(x=>!Object.hasOwn(args,x)))throw new TypeError('Missing term review option');
 const memory=readLocalTermMemory(args['memory-file']);
 const updated=reviewMarketTerm(memory,{
  market:args.market,region:args.region,term:args.term,
  action:args.action,reviewedAt:new Date().toISOString().replace(/\.\d{3}Z$/,'Z'),
 });
 saveLocalTermMemory(args['memory-file'],updated);
 const matching=termMemoryScopeStats(updated,{market:args.market,region:args.region})
  .find(x=>x.term===args.term.toLowerCase().trim());
 process.stdout.write('TERM REVIEW RECORDED: '+matching.term+
  ' | '+matching.status+' | cited source links: '+matching.referenceCount+'\n'+
  'This approves vocabulary for query planning only; it does NOT verify facts or approve crawling.\n');
}catch(e){
 console.error('Term review stopped: '+(e instanceof TypeError?e.message:'Cannot access local term memory'));
 console.error('Usage: npm run terms:review -- --memory-file chuck-term-memory.json --market "Automotive" --region "USA" --term "software-defined vehicles" --action approve');
 process.exitCode=1;
}
