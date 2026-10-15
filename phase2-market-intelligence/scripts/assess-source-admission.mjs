#!/usr/bin/env node
// BUILD_10Y: local-only Census/registry/10K/10L/10W/10X admission preview.
// NO network path, write operation, production Worker, D1, LYNX or paid AI.
import {constants,openSync,closeSync,readFileSync,lstatSync,fstatSync} from 'node:fs';
import {INDUSTRIAL_CSV_MAX_BYTES} from '../shared/industrialCsvReader.js';
import {assessOfflineSourceAdmission,renderOfflineSourceAdmission}
 from '../shared/offlineSourceAdmission.js';

const PACKET=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.operator-source-admission\.json$/;
const CSV=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.qcew-annual\.csv$/;
const HELP=[
 'Usage: npm run research:source-admission --',
 ' --packet-file local.operator-source-admission.json',
 ' --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv',
 ' --baseline-year 2024 --candidate-year 2025 --vintage 2022 --codes 336412,333242',
 'Requires bounded local sources only; no remote URLs, publisher requests, D1 writes or AI.',
].join('\n');
function readStrict(name,re,max){
 if(typeof name!=='string'||!re.test(name))
  throw new TypeError('Only constrained ordinary local basenames accepted');
 const before=lstatSync(name);
 if(!before.isFile()||before.isSymbolicLink()||
  before.size<1||before.size>max)
  throw new TypeError('Only bounded, regular local files accepted');
 const noFollow=process.platform==='win32'?0:constants.O_NOFOLLOW||0;
 const fd=openSync(name,constants.O_RDONLY|noFollow);
 try{
  const checked=fstatSync(fd);
  if(!checked.isFile()||checked.size!==before.size||
   checked.dev!==before.dev||checked.ino!==before.ino)
   throw new TypeError('Local source identity changed before read');
  return readFileSync(fd);
 }finally{closeSync(fd);}
}
try{
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help')console.log(HELP);
 else{
  const options={'--packet-file':'packet','--baseline-file':'baseline',
   '--candidate-file':'candidate','--baseline-year':'baselineYear',
   '--candidate-year':'candidateYear','--vintage':'vintage','--codes':'codes'};
  const selected={packet:null,baseline:null,candidate:null,
   baselineYear:null,candidateYear:null,vintage:null,codes:null};
  const used=new Set();
  if(args.length%2!==0)throw new TypeError('Invalid flag-value sequence');
  for(let i=0;i<args.length;i+=2){
   const key=options[args[i]],value=args[i+1];
   if(!key||used.has(key)||!value||value.startsWith('--'))
    throw new TypeError('Unsupported, repeated or empty option');
   used.add(key);selected[key]=value;
  }
  if(!PACKET.test(selected.packet??'')||
   !CSV.test(selected.baseline??'')||!CSV.test(selected.candidate??'')||
   selected.baseline===selected.candidate||
   !/^\d{4}$/.test(selected.baselineYear??'')||
   !/^\d{4}$/.test(selected.candidateYear??'')||
   !/^(2017|2022)$/.test(selected.vintage??'')||
   !/^\d{6}(?:,\d{6}){0,9}$/.test(selected.codes??''))
   throw new TypeError('Incomplete or unsafe admission review arguments');
  const bundle=JSON.parse(new TextDecoder('utf-8',{fatal:true})
   .decode(readStrict(selected.packet,PACKET,131072)));
  const report=assessOfflineSourceAdmission({
   ...bundle,
   cohortInput:{
    baseline:{bytes:readStrict(selected.baseline,CSV,INDUSTRIAL_CSV_MAX_BYTES),
     dataset:'qcew_annual',referenceYear:Number(selected.baselineYear),
     naicsVintage:selected.vintage},
    candidate:{bytes:readStrict(selected.candidate,CSV,INDUSTRIAL_CSV_MAX_BYTES),
     dataset:'qcew_annual',referenceYear:Number(selected.candidateYear),
     naicsVintage:selected.vintage},
    naicsCodes:selected.codes.split(','),asOf:bundle?.asOf,
   },
  });
  process.stdout.write(renderOfflineSourceAdmission(report));
 }
}catch(error){
 console.error('CHUCK source admission review stopped: '+
  (error instanceof TypeError||error instanceof SyntaxError?error.message:
   'Unable to validate bounded local input'));
 console.error('No network requests, D1 writes, model calls or deployments attempted.');
 console.error(HELP);
 process.exitCode=1;
}
