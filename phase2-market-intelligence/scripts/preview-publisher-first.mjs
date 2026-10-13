#!/usr/bin/env node
// Build 10A: local source-review packet only. NEVER performs network requests.
import {readFileSync,lstatSync,writeFileSync} from 'node:fs';
import {parseDynamicResearchArgs} from '../shared/dynamicMarketResearch.js';
import {
 compilePublisherFirstReviewPacket,renderPublisherFirstReviewPacket,
} from '../shared/publisherFirstPilot.js';

const FILE=/^(?:config\/)?[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.publisher-candidates\.json$/;
const OUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.publisher-review\.json$/;
const DEFAULT_FILE='config/automotive-usa.publisher-candidates.json';
const usage=[
 'Usage: npm run research:publisher-first --',
 '  --market "Automotive" --region "USA"',
 '  --question "Where are emerging automotive growth opportunities?"',
 '  --signals demand,capacity,technology,risk',
 '  [--catalog-file config/automotive-usa.publisher-candidates.json]',
 '  [--save-packet-file automotive-usa.publisher-review.json]',
 'Local review-only source candidate inventory; no network or approvals.',
].join('\n');
function args(argv){
 const rest=[],special={catalog:DEFAULT_FILE,save:null};
 let seenCatalog=false;
 for(let i=0;i<argv.length;i++){
  if(argv[i]==='--catalog-file'){
   if(seenCatalog||typeof argv[i+1]!=='string'||argv[i+1].startsWith('--'))
    throw new TypeError('Invalid or repeated --catalog-file');
   seenCatalog=true;
   special.catalog=argv[++i];
  }else if(argv[i]==='--save-packet-file'){
   if(special.save!==null||typeof argv[i+1]!=='string'||argv[i+1].startsWith('--'))
    throw new TypeError('Invalid or repeated --save-packet-file');
   special.save=argv[++i];
  }else rest.push(argv[i]);
 }
 if(!FILE.test(special.catalog))throw new TypeError('Use a local *.publisher-candidates.json file');
 if(special.save!==null&&!OUT.test(special.save))
  throw new TypeError('Use a local *.publisher-review.json output name');
 const input=parseDynamicResearchArgs(rest);
 if(input.cardsFile!==null||input.memoryFile!==null)
  throw new TypeError('Source review does not accept discovery cards or vocabulary memory');
 return {...special,input};
}
function localCatalog(path){
 const stat=lstatSync(path);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>32768)
  throw new TypeError('Catalog must be a bounded local regular JSON file');
 try{return JSON.parse(readFileSync(path,'utf8'));}
 catch{throw new TypeError('Catalog is not valid UTF-8 JSON');}
}
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(usage+'\n');
 }else{
  const options=args(process.argv.slice(2));
  const catalog=localCatalog(options.catalog);
  const packet=compilePublisherFirstReviewPacket({
   catalog,research:options.input.research,asOf:options.input.asOf,
  });
  if(options.save!==null)
   writeFileSync(options.save,JSON.stringify(packet,null,2)+'\n',{
    encoding:'utf8',flag:'wx',mode:0o600,
   });
  process.stdout.write(renderPublisherFirstReviewPacket(packet));
 }
}catch(error){
 console.error('Publisher-first source preview stopped: '+
  (error instanceof TypeError?error.message:'Local source file operation failed'));
 console.error('No publisher requests, Bing/GDELT quota changes, Cloudflare writes or AI calls.');
 console.error(usage);
 process.exitCode=1;
}
