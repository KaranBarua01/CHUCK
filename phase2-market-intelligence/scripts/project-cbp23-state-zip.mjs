#!/usr/bin/env node
// Build 10I. Manually supplied, official-format CBP state ZIP only.
// The program NEVER fetches URLs, requests API keys or writes to Cloudflare.
import {
 constants,openSync,closeSync,readFileSync,writeFileSync,
 lstatSync,fstatSync,
} from 'node:fs';
import {
 CBP23_ZIP_MAX_BYTES,projectCbp23Zip,CBP23_CANONICAL_URL,
} from '../shared/cbp23ZipOffline.js';
import {
 parseOfflineIndustryStatistics,renderOfflineIndustryStatistics,
} from '../shared/offlineIndustryStatistics.js';

const USAGE=[
 'Usage: npm run research:project-cbp23 --',
 ' --zip-file cbp23st.zip --codes 336412,333242',
 ' [--states 09,39] [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 ' [--output my-selection.cbp-state.csv]',
 'Reads one local Census-style ZIP; never downloads or approves sources.',
 'Output option is explicit, no-clobber, and ignored by Git.',
].join('\n');
const NAME=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.zip$/i;
const OUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.cbp-state\.csv$/i;
function load(zip){
 const before=lstatSync(zip);
 if(!before.isFile()||before.isSymbolicLink()||before.size<104||
  before.size>CBP23_ZIP_MAX_BYTES)
  throw new TypeError('ZIP must be a regular bounded local file, not a symlink');
 const noFollow=process.platform==='win32'?0:(constants.O_NOFOLLOW||0);
 const fd=openSync(zip,constants.O_RDONLY|noFollow);
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||after.size!==before.size||
   after.dev!==before.dev||after.ino!==before.ino)
   throw new TypeError('ZIP changed or is not a regular file');
  return readFileSync(fd);
 }finally{closeSync(fd);}
}
try{
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const opt={zip:null,codes:null,states:null,output:null,
   asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z')};
  const flags={'--zip-file':'zip','--codes':'codes','--states':'states',
   '--as-of':'asOf','--output':'output'};
  const seen=new Set();
  if(args.length%2)throw new TypeError('Expected flag/value pairs');
  for(let i=0;i<args.length;i+=2){
   const key=flags[args[i]],v=args[i+1];
   if(!key||seen.has(key)||typeof v!=='string'||
    !v||v.startsWith('--'))throw new TypeError(
     'Unknown, missing or duplicate CLI option');
   seen.add(key);opt[key]=v;
  }
  if(!NAME.test(opt.zip??'')||
   !/^\d{6}(?:,\d{6}){0,9}$/.test(opt.codes??'')||
   (opt.states!==null&&!/^\d{2}(?:,\d{2}){0,19}$/.test(opt.states))||
   (opt.output!==null&&!OUT.test(opt.output)))
   throw new TypeError('Only a local ZIP basename, 6-digit codes and safe output filenames are accepted');
  const packet=await projectCbp23Zip(load(opt.zip),{
   codes:opt.codes.split(','),
   states:opt.states===null?[]:opt.states.split(','),
   asOf:opt.asOf,
  });
  // Round-trip through the existing Build 10H unit/suppression validation.
  const normalized=parseOfflineIndustryStatistics(packet.projectedCsvBytes,{
   dataset:'cbp_state_2023',referenceYear:2023,naicsVintage:'2017',
   naicsCodes:packet.selectedCodes,asOf:opt.asOf,
  });
  console.log('# CHUCK | Census CBP 2023 State ZIP Projection — OFFLINE ONLY\n');
  console.log('**Publisher ZIP candidate (NOT fetched):** '+CBP23_CANONICAL_URL);
  console.log('**Local source ZIP SHA-256:** '+packet.ZIP.localZipSha256);
  console.log('**ZIP member:** '+packet.ZIP.entryName+
   ' ('+packet.ZIP.compression+', '+packet.ZIP.expandedBytes+' expanded bytes)');
  console.log('**Uncompressed member SHA-256:** '+packet.fullCsvSha256);
  console.log('**CSV CRC32 matched archive:** YES');
  console.log('**Full 73-column record layout:** matched published field names');
  console.log('**Source rows inspected:** '+packet.csvDataRowsInspected);
  console.log('**Six-digit all-LFO totals selected:** '+packet.matchingAllLfoRows);
  console.log('**Projected CSV SHA-256:** '+packet.projectedCsvSha256);
  console.log('**Source and release authenticated:** NO');
  console.log('**Collection/production enabled:** NO\n');
  process.stdout.write(renderOfflineIndustryStatistics(normalized));
  if(opt.output!==null){
   writeFileSync(opt.output,packet.projectedCsvBytes,{
    flag:'wx',mode:0o600,
   });
   console.log('**Unverified CSV saved (no overwrite):** '+opt.output);
  }else{
   console.log('**No output saved.** Use --output name.cbp-state.csv to create a local CSV.');
  }
 }
}catch(e){
 console.error('Offline Census ZIP projection stopped: '+
  (e instanceof TypeError||e?.code==='EEXIST'?
   e.message:'Local source file or ZIP processing failed'));
 console.error('No publisher requests, Cloudflare writes, or AI calls attempted.');
 console.error(USAGE);
 process.exitCode=1;
}
