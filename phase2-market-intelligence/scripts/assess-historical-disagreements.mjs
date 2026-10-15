#!/usr/bin/env node
// BUILD_10X: bounded local offline source-quality+QCEW comparison.
import {constants,openSync,closeSync,readFileSync,lstatSync,fstatSync} from 'node:fs';
import {INDUSTRIAL_CSV_MAX_BYTES} from '../shared/industrialCsvReader.js';
import {assessOfflineHistoricalDisagreements,renderOfflineHistoricalDisagreements}
 from '../shared/offlineHistoricalDisagreements.js';
const QCEW=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.qcew-annual\.csv$/;
const QUALITY=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.operator-evidence-quality\.json$/;
const USAGE=[
 'Usage: npm run research:historical-gaps --',
 ' --quality-file demo.operator-evidence-quality.json',
 ' --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv',
 ' --baseline-year 2024 --candidate-year 2025 --vintage 2022',
 ' --codes 336412,333242',
 'Read-only local preview. No remote API, Cloudflare, D1 or AI operations.',
].join('\n');
function boundedFile(name,pattern,limit){
 if(typeof name!=='string'||!pattern.test(name))
  throw new TypeError('Invalid local source filename');
 const old=lstatSync(name);
 if(!old.isFile()||old.isSymbolicLink()||old.size<1||old.size>limit)
  throw new TypeError('Source must be a bounded non-symlink regular file');
 const flags=constants.O_RDONLY|(process.platform==='win32'?0:(constants.O_NOFOLLOW||0));
 const fd=openSync(name,flags);
 try{
  const now=fstatSync(fd);
  if(!now.isFile()||now.size!==old.size||now.dev!==old.dev||now.ino!==old.ino)
   throw new TypeError('Source identity changed before reading');
  return readFileSync(fd);
 }finally{closeSync(fd);}
}
try{
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help')console.log(USAGE);
 else{
  const flags={'--quality-file':'quality','--baseline-file':'baseline',
   '--candidate-file':'candidate','--baseline-year':'from',
   '--candidate-year':'to','--vintage':'vintage','--codes':'codes'};
  const opt={quality:null,baseline:null,candidate:null,from:null,to:null,
   vintage:null,codes:null};
  if(args.length%2)throw new TypeError('Expected flag-value arguments');
  const seen=new Set();
  for(let i=0;i<args.length;i+=2){
   const key=flags[args[i]],value=args[i+1];
   if(!key||seen.has(key)||!value||value.startsWith('--'))
    throw new TypeError('Duplicate, unsupported or empty local option');
   seen.add(key);opt[key]=value;
  }
  if(!QUALITY.test(opt.quality??'')||!QCEW.test(opt.baseline??'')||
   !QCEW.test(opt.candidate??'')||opt.baseline===opt.candidate||
   !/^\d{4}$/.test(opt.from??'')||!/^\d{4}$/.test(opt.to??'')||
   !/^(2017|2022)$/.test(opt.vintage??'')||
   !/^\d{6}(?:,\d{6}){0,9}$/.test(opt.codes??''))
   throw new TypeError('Missing or unsafe local comparison scope');
  const qualityBytes=boundedFile(opt.quality,QUALITY,65536);
  const json=new TextDecoder('utf-8',{fatal:true}).decode(qualityBytes);
  const evidenceInput=JSON.parse(json);
  const cohortInput={
   baseline:{bytes:boundedFile(opt.baseline,QCEW,INDUSTRIAL_CSV_MAX_BYTES),
    dataset:'qcew_annual',referenceYear:Number(opt.from),naicsVintage:opt.vintage},
   candidate:{bytes:boundedFile(opt.candidate,QCEW,INDUSTRIAL_CSV_MAX_BYTES),
    dataset:'qcew_annual',referenceYear:Number(opt.to),naicsVintage:opt.vintage},
   naicsCodes:opt.codes.split(','),asOf:evidenceInput?.brief?.asOf,
  };
  const report=assessOfflineHistoricalDisagreements({evidenceInput,cohortInput});
  process.stdout.write(renderOfflineHistoricalDisagreements(report));
 }
}catch(error){
 console.error('CHUCK historical offline review stopped: '+
  (error instanceof TypeError||error instanceof SyntaxError?error.message:
   'Unable to read a valid bounded local input'));
 console.error('No publisher request, production D1, Worker deployment or AI call.');
 console.error(USAGE);
 process.exitCode=1;
}
