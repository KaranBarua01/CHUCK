#!/usr/bin/env node
// Offline exact-layout G.17 CSV import. Only local disk reads and opt-in JSON output.
import {lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {FRB_G17_MAX_BYTES,parseOfflineFrbG17Csv,renderOfflineFrbG17Report}
 from '../shared/offlineFrbG17Dataset.js';

const INPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.csv$/;
const OUTPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.g17-normalized\.json$/;
const USAGE='Usage: npm run research:ingest-frb -- '+
 '[--file FRB_G17.csv] [--as-of YYYY-MM-DDTHH:mm:ssZ] '+
 '[--save-normalized-file name.g17-normalized.json]\n'+
 'Offline operator-provided file only: no fetch, D1 writes or verified evidence.';
try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const options={file:'FRB_G17.csv',asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z'),save:null};
  const flags={'--file':'file','--as-of':'asOf','--save-normalized-file':'save'};
  const used=new Set();
  if(argv.length%2!==0)throw new TypeError('Expected name/value options');
  for(let i=0;i<argv.length;i+=2){
   const key=flags[argv[i]],value=argv[i+1];
   if(!key||used.has(key)||typeof value!=='string'||!value||value.startsWith('--'))
    throw new TypeError('Unknown, missing or duplicated option');
   used.add(key);options[key]=value;
  }
  if(!INPUT.test(options.file)||
   (options.save!==null&&!OUTPUT.test(options.save)))
   throw new TypeError('Use safe local CSV / *.g17-normalized.json names');
  const stat=lstatSync(options.file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||
   stat.size>FRB_G17_MAX_BYTES)
   throw new TypeError('Input is not a bounded ordinary G.17 CSV file');
  const packet=parseOfflineFrbG17Csv(readFileSync(options.file),{
   capturedAt:options.asOf,
  });
  if(options.save!==null)
   writeFileSync(options.save,JSON.stringify(packet,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  process.stdout.write(renderOfflineFrbG17Report(packet));
  if(options.save!==null)
   process.stdout.write('Local normalized JSON saved: '+options.save+'\n');
 }
}catch(error){
 console.error('G.17 offline ingestion stopped: '+
  (error instanceof TypeError?error.message:'Unable to read or write local file'));
 console.error('No network requests, Cloudflare writes or AI calls were attempted.');
 console.error(USAGE);
 process.exitCode=1;
}
