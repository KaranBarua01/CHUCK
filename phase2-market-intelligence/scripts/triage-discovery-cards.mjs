#!/usr/bin/env node
// Build 08A: read local index-link cards and print a pending review queue.
import {lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {parseDynamicResearchArgs} from '../shared/dynamicMarketResearch.js';
import {buildOfflineSourceReview,renderOfflineSourceReview}
 from '../shared/offlineSourceReview.js';

const usage=[
 'Usage: npm run research:triage --',
 '  --market "Market" --region "Region" --question "Research question"',
 '  --signals demand,technology,risk --cards-file local-cards.json',
 '  --provider bing|gdelt [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 '  [--max-sources 10] [--lookback-days 30]',
 '  [--save-review-file output.review-queue.json]',
 'Reads only local index metadata. Never queries Bing, D1 or AI.',
].join('\n');
function separate(argv){
 const other=[];let provider=null,output=null;
 for(let i=0;i<argv.length;i++){
  const flag=argv[i];
  if(flag==='--provider'||flag==='--save-review-file'){
   const value=argv[++i];
   if(typeof value!=='string'||!value||value.startsWith('--'))
    throw new TypeError('Invalid or missing triage option');
   if(flag==='--provider'){
    if(provider!==null)throw new TypeError('Duplicate provider option');
    provider=value;
   }else{
    if(output!==null)throw new TypeError('Duplicate output file');
    output=value;
   }
  }else other.push(flag);
 }
 return {other,provider,output};
}
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(usage+'\n');
 }else{
  const extras=separate(process.argv.slice(2));
  const params=parseDynamicResearchArgs(extras.other);
  if(params.cardsFile===null)throw new TypeError('The --cards-file is required');
  if(params.memoryFile!==null)throw new TypeError('Review queue cannot modify vocabulary memory');
  const st=lstatSync(params.cardsFile);
  if(!st.isFile()||st.isSymbolicLink()||st.size>65536)
   throw new TypeError('Unsafe or oversized source-link metadata file');
  let cards;
  try{cards=JSON.parse(readFileSync(params.cardsFile,'utf8'));}
  catch{throw new TypeError('Invalid JSON in local card file');}
  const queue=buildOfflineSourceReview({
   research:params.research,asOf:params.asOf,
   cards,provider:extras.provider,
  });
  const report=renderOfflineSourceReview(queue);
  if(extras.output!==null){
   if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.review-queue\.json$/.test(extras.output))
    throw new TypeError('Use a local *.review-queue.json filename');
   writeFileSync(extras.output,JSON.stringify(queue,null,2)+'\n',{
    encoding:'utf8',flag:'wx',mode:0o600,
   });
  }
  process.stdout.write(report);
 }
}catch(error){
 console.error('Offline triage stopped: '+(error instanceof TypeError?
  error.message:'Cannot access the local file'));
 console.error('No web request or Cloudflare operation was attempted.');
 console.error(usage);
 process.exitCode=1;
}
