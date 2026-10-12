#!/usr/bin/env node
// Only reads one local JSON file and prints Markdown to stdout.
import {readFileSync,statSync} from 'node:fs';
import {buildOfflineMarketBrief,renderOfflineMarketBrief}
 from '../shared/offlineMarketBrief.js';

const filename=process.argv[2];
if(process.argv.length!==3||!filename){
 console.error('Usage: node scripts/build-market-brief.mjs <local-json-file>');
 process.exitCode=2;
}else{
 try{
   if(statSync(filename).size>65536)throw new TypeError('Input exceeds 64 KiB');
   let input;
   try{input=JSON.parse(readFileSync(filename,'utf8'));}
   catch{throw new TypeError('Invalid local JSON file');}
   process.stdout.write(renderOfflineMarketBrief(buildOfflineMarketBrief(input)));
 }catch(error){
   console.error('Market brief stopped: '+
     (error instanceof TypeError?error.message:'Cannot access local input'));
   process.exitCode=1;
 }
}
