#!/usr/bin/env node
// BUILD_10W read-only local QCEW year-pair comparison. Never fetch/download.
import {constants,openSync,closeSync,readFileSync,lstatSync,fstatSync} from 'node:fs';
import {INDUSTRIAL_CSV_MAX_BYTES} from '../shared/industrialCsvReader.js';
import {
 compareOfflineQcewCohorts,renderOfflineQcewCohorts,
} from '../shared/offlineQcewCohortComparison.js';

const FILE=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.qcew-annual\.csv$/;
const USAGE=[
 'Usage: npm run research:qcew-cohort --',
 ' --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv',
 ' --baseline-year 2024 --candidate-year 2025 --vintage 2022',
 ' --codes 336412,333242 [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 'Two operator-supplied, filtered QCEW annual files in current directory ONLY.',
 'No URLs, login, database write, live collection or market verdict.',
].join('\n');
function safeFile(name){
 if(typeof name!=='string'||!FILE.test(name))
  throw new TypeError('Only local *.qcew-annual.csv basenames are permitted');
 const before=lstatSync(name);
 if(!before.isFile()||before.isSymbolicLink()||before.size<1||
  before.size>INDUSTRIAL_CSV_MAX_BYTES)
  throw new TypeError('CSV must be a bounded ordinary local file');
 const nofollow=process.platform==='win32'?0:(constants.O_NOFOLLOW||0);
 const fd=openSync(name,constants.O_RDONLY|nofollow);
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||after.size!==before.size||
   after.dev!==before.dev||after.ino!==before.ino)
   throw new TypeError('CSV changed or is not a regular file');
  return readFileSync(fd);
 }finally{closeSync(fd);}
}
try{
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const opt={baselineFile:null,candidateFile:null,baselineYear:null,
   candidateYear:null,vintage:null,codes:null,
   asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z')};
  const flags={'--baseline-file':'baselineFile','--candidate-file':'candidateFile',
   '--baseline-year':'baselineYear','--candidate-year':'candidateYear',
   '--vintage':'vintage','--codes':'codes','--as-of':'asOf'};
  if(args.length%2)throw new TypeError('Expected flag/value pairs');
  const seen=new Set();
  for(let i=0;i<args.length;i+=2){
   const key=flags[args[i]],value=args[i+1];
   if(!key||seen.has(key)||typeof value!=='string'||
    !value||value.startsWith('--'))
    throw new TypeError('Unexpected, repeated or missing option');
   seen.add(key);opt[key]=value;
  }
  if(!FILE.test(opt.baselineFile??'')||!FILE.test(opt.candidateFile??'')||
   opt.baselineFile===opt.candidateFile||
   !/^\d{4}$/.test(opt.baselineYear??'')||
   !/^\d{4}$/.test(opt.candidateYear??'')||
   !/^(2017|2022)$/.test(opt.vintage??'')||
   !/^\d{6}(?:,\d{6}){0,9}$/.test(opt.codes??''))
   throw new TypeError('Explicit distinct local files, annual years, NAICS vintage and codes required');
  const result=compareOfflineQcewCohorts({
   baseline:{bytes:safeFile(opt.baselineFile),dataset:'qcew_annual',
    referenceYear:Number(opt.baselineYear),naicsVintage:opt.vintage},
   candidate:{bytes:safeFile(opt.candidateFile),dataset:'qcew_annual',
    referenceYear:Number(opt.candidateYear),naicsVintage:opt.vintage},
   naicsCodes:opt.codes.split(','),asOf:opt.asOf,
  });
  process.stdout.write(renderOfflineQcewCohorts(result));
 }
}catch(error){
 console.error('Offline QCEW comparison stopped: '+
  (error instanceof TypeError?error.message:'Local file or processing failure'));
 console.error('No publisher request, D1 write, Worker change or inference attempted.');
 console.error(USAGE);
 process.exitCode=1;
}
