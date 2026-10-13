#!/usr/bin/env node
// OFFLINE candidate discovery only; no API request, no D1, no collector.
import {readFileSync,lstatSync} from 'node:fs';
import {parseDynamicResearchArgs} from '../shared/dynamicMarketResearch.js';
import {planOpenDataSources,renderOpenDataPlan} from '../shared/openDataFirstDiscovery.js';

const DEFAULT=new URL('../config/open-data-sources.v1.json',import.meta.url);
const USAGE=[
 'Usage: npm run research:open-data --',
 '  --market "Automotive" --region "USA"',
 '  --question "Where are emerging automotive opportunities?"',
 '  --signals demand,capacity,technology,risk',
 '  [--as-of YYYY-MM-DDTHH:mm:ssZ] [--max-sources 10]',
 'Only approved documentation CANDIDATES; no real network, writes or AI.',
].join('\n');
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const request=parseDynamicResearchArgs(process.argv.slice(2));
  if(request.cardsFile!==null||request.memoryFile!==null)
   throw new TypeError('Open data discovery does not import news cards or personal term memory');
  const stat=lstatSync(DEFAULT);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>16384)
   throw new TypeError('The bundled source catalog is not a bounded regular file');
  const catalog=JSON.parse(readFileSync(DEFAULT,'utf8'));
  process.stdout.write(renderOpenDataPlan(planOpenDataSources({
   catalog,research:request.research,asOf:request.asOf,
  })));
 }
}catch(error){
 console.error('Open-data discovery preview stopped: '+
  (error instanceof SyntaxError||error instanceof TypeError?
   error.message:'Unable to read bundled catalog'));
 console.error('No publisher requests, Cloudflare writes or AI calls.');
 console.error(USAGE);
 process.exitCode=1;
}
