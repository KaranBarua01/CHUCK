#!/usr/bin/env node
// Preview a human-research watchlist only. No API, RSS, scraping, D1 or AI.
import {readFileSync,lstatSync} from 'node:fs';
import {parseDynamicResearchArgs} from '../shared/dynamicMarketResearch.js';
import {
 compileManufacturingWatchlist,renderManufacturingWatchlist,
} from '../shared/manufacturingWatchlist.js';

const FILE=new URL('../config/manufacturing-observers.v1.json',import.meta.url);
const USAGE=[
 'Usage: npm run research:industry-watchlist --',
 '  --market "Automotive" --region "USA"',
 '  --question "Which US manufacturing sectors are growing?"',
 '  --signals capacity,supply,technology,risk',
 '  [--max-sources 10] [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 'Read-only source discovery, never network retrieval or source approval.',
].join('\n');
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const request=parseDynamicResearchArgs(process.argv.slice(2));
  if(request.cardsFile!==null||request.memoryFile!==null)
   throw new TypeError('The observer preview only accepts a research question');
  const stat=lstatSync(FILE);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>131072)
   throw new TypeError('Invalid local catalog size or file type');
  let catalog;
  try{catalog=JSON.parse(readFileSync(FILE,'utf8'));}
  catch{throw new TypeError('Bundled observer catalog is not valid JSON');}
  const packet=compileManufacturingWatchlist({
   catalog,research:request.research,asOf:request.asOf,
  });
  process.stdout.write(renderManufacturingWatchlist(packet));
 }
}catch(error){
 console.error('Manufacturing watchlist preview stopped: '+
  (error instanceof TypeError?error.message:'Local file operation failed'));
 console.error('No publisher retrieval, Cloudflare writes or AI calls.');
 console.error(USAGE);
 process.exitCode=1;
}
