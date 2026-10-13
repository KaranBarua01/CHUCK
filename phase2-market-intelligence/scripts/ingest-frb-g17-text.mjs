#!/usr/bin/env node
// Offline, local-file G.17 text ingestion and OPTIONAL operator CSV comparison.
import {lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {FRB_G17_TEXT_MAX_BYTES,parseOfflineFrbG17Text,
 compareFrbG17TextToCsv,renderOfflineFrbG17TextReport}
 from '../shared/offlineFrbG17Text.js';
import {FRB_G17_MAX_BYTES,parseOfflineFrbG17Csv}
 from '../shared/offlineFrbG17Dataset.js';

const TEXT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.txt$/;
const CSV=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.csv$/;
const OUTPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.g17-text-normalized\.json$/;
const USAGE='Usage: npm run research:ingest-frb-text -- '+
 '[--file auto_sa.txt] [--csv-file FRB_G17.csv] '+
 '[--as-of YYYY-MM-DDTHH:mm:ssZ] '+
 '[--save-normalized-file name.g17-text-normalized.json]\n'+
 'Only operator-supplied local files; no publisher fetch, D1 write, or approval.';
function readLocal(name,max){
 const stat=lstatSync(name);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>max)
  throw new TypeError('Not a bounded ordinary local data file');
 return readFileSync(name);
}
try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const options={file:'auto_sa.txt',csvFile:null,
   asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z'),save:null};
  const flags={'--file':'file','--csv-file':'csvFile','--as-of':'asOf',
   '--save-normalized-file':'save'};
  const used=new Set();
  if(argv.length%2!==0)throw new TypeError('Expected name/value options');
  for(let i=0;i<argv.length;i+=2){
   const key=flags[argv[i]],value=argv[i+1];
   if(!key||used.has(key)||!value||value.startsWith('--'))
    throw new TypeError('Unknown, missing or duplicated option');
   used.add(key);options[key]=value;
  }
  if(!TEXT.test(options.file)||
   (options.csvFile!==null&&!CSV.test(options.csvFile))||
   (options.save!==null&&!OUTPUT.test(options.save)))
   throw new TypeError('Only safe local .txt/.csv/.g17-text-normalized.json names');
  const packet=parseOfflineFrbG17Text(readLocal(options.file,FRB_G17_TEXT_MAX_BYTES),{
   capturedAt:options.asOf,
  });
  let comparison=null;
  if(options.csvFile!==null){
   const csv=parseOfflineFrbG17Csv(readLocal(options.csvFile,FRB_G17_MAX_BYTES),{
    capturedAt:options.asOf,
   });
   comparison=compareFrbG17TextToCsv(packet,csv);
  }
  process.stdout.write(renderOfflineFrbG17TextReport(packet,comparison));
  if(comparison&&!comparison.match){
   console.error('Local text/CSV mismatch: no normalized output saved.');
   process.exitCode=1;
  }else if(options.save!==null){
   writeFileSync(options.save,JSON.stringify(packet,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
   process.stdout.write('Local normalized JSON saved: '+options.save+'\n');
  }
 }
}catch(error){
 console.error('G.17 offline text ingestion stopped: '+
  (error instanceof TypeError?error.message:'Unable to read or write local file'));
 console.error('No network requests, Cloudflare writes or AI calls were attempted.');
 console.error(USAGE);
 process.exitCode=1;
}
