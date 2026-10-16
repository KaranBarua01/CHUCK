#!/usr/bin/env node
// BUILD_11C: compare two LOCAL fictional CBP ZIP fixtures only.
// Reads three operator files and two synthetic archives; prints stdout.
// No network, publisher rights, D1, Worker deployment or LYNX.
import {constants,lstatSync,openSync,readFileSync,fstatSync,closeSync}
 from 'node:fs';
import {CBP23_CANONICAL_URL,CBP23_ZIP_MAX_BYTES}
 from '../shared/cbp23ZipOffline.js';
import {INDUSTRIAL_CSV_MAX_BYTES} from '../shared/industrialCsvReader.js';
import {makeSyntheticCbp23Request}
 from '../shared/simulatedCbp23Capture.js';
import {compareOfflineSyntheticArchiveRevisions,
 renderOfflineSyntheticArchiveRevisionComparison}
 from '../shared/offlineSyntheticArchiveRevisionComparison.js';
const PK=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.operator-source-admission\.json$/;
const QCEW=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.qcew-annual\.csv$/;
const ZIP=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.synthetic-cbp23\.zip$/;
const HELP=[
 'Usage: npm run research:cbp-revisions --',
 ' --packet-file demo.operator-source-admission.json',
 ' --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv',
 ' --first-zip-file first.synthetic-cbp23.zip',
 ' --second-zip-file second.synthetic-cbp23.zip',
 ' --baseline-year 2024 --candidate-year 2025 --vintage 2022',
 ' --qcew-codes 336412,333242 --cbp-codes 336412,333242',
 ' [--cbp-states 09,39]',
 'Local-only FICTIONAL source ZIPs; no publisher retrieval or source approval.',
].join('\n');
function bounded(name,re,limit){
 if(typeof name!=='string'||!re.test(name))
  throw new TypeError('Only local constrained source basenames allowed');
 const before=lstatSync(name);
 if(!before.isFile()||before.isSymbolicLink()||
  before.size<1||before.size>limit)
  throw new TypeError('Input must be a bounded non-symlink ordinary file');
 const fd=openSync(name,constants.O_RDONLY|
  (process.platform==='win32'?0:constants.O_NOFOLLOW||0));
 try{
  const now=fstatSync(fd);
  if(!now.isFile()||now.size!==before.size||
   now.dev!==before.dev||now.ino!==before.ino)
   throw new TypeError('Local input identity changed before read');
  const bytes=readFileSync(fd);
  if(bytes.length!==now.size)
   throw new TypeError('Input bytes changed during local read');
  return bytes;
 }finally{closeSync(fd);}
}
function packetStrict(x){
 const keys=['asOf','evidenceInput','registryCandidates',
  'cbpReview','cbpReceipt','cbpAccessDraft'];
 if(!x||typeof x!=='object'||Array.isArray(x)||
  Object.keys(x).length!==keys.length||
  keys.some(k=>!Object.hasOwn(x,k)))
  throw new TypeError('Only original six-field operator packet accepted');
 return x;
}
function fakeCapture(bytes,asOf,codes,states){
 const chunks=[];
 for(let i=0;i<bytes.length;i+=262144){
  chunks.push({atMs:chunks.length+1,
   bytes:bytes.subarray(i,i+262144)});
 }
 return {
  request:makeSyntheticCbp23Request(),
  response:{
   finalUrl:CBP23_CANONICAL_URL,status:200,
   headers:{'content-type':'application/zip',
    'content-length':String(bytes.length)},
   chunks,completedAtMs:chunks.length+1,
   redirectCount:0,attemptCount:1,
  },
  asOf,codes,states,
 };
}
async function main(){
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){console.log(HELP);return;}
 const args={'--packet-file':'packet','--baseline-file':'baseline',
  '--candidate-file':'candidate','--first-zip-file':'first',
  '--second-zip-file':'second','--baseline-year':'from',
  '--candidate-year':'to','--vintage':'vintage',
  '--qcew-codes':'qcewCodes','--cbp-codes':'cbpCodes',
  '--cbp-states':'cbpStates'};
 const x={packet:null,baseline:null,candidate:null,
  first:null,second:null,from:null,to:null,vintage:null,
  qcewCodes:null,cbpCodes:null,cbpStates:''};
 if(argv.length%2)throw new TypeError('Only option-value pairs allowed');
 const seen=new Set();
 for(let i=0;i<argv.length;i+=2){
  const flag=args[argv[i]],v=argv[i+1];
  if(!flag||seen.has(flag)||!v||v.startsWith('--'))
   throw new TypeError('Unsupported or duplicate local option');
  seen.add(flag);x[flag]=v;
 }
 if(!PK.test(x.packet??'')||!QCEW.test(x.baseline??'')||
  !QCEW.test(x.candidate??'')||!ZIP.test(x.first??'')||
  !ZIP.test(x.second??'')||x.first===x.second||
  x.baseline===x.candidate||
  !/^\d{4}$/.test(x.from??'')||!/^\d{4}$/.test(x.to??'')||
  !/^(2017|2022)$/.test(x.vintage??'')||
  !/^\d{6}(?:,\d{6}){0,9}$/.test(x.qcewCodes??'')||
  !/^\d{6}(?:,\d{6}){0,9}$/.test(x.cbpCodes??'')||
  x.cbpStates!==''&&!/^\d{2}(?:,\d{2}){0,19}$/.test(x.cbpStates))
  throw new TypeError('Missing, unsupported or unsafe source/NAICS scope');
 const packet=packetStrict(JSON.parse(
  new TextDecoder('utf-8',{fatal:true}).decode(bounded(x.packet,PK,131072))));
 const admissionInput={...packet,cohortInput:{
  baseline:{bytes:bounded(x.baseline,QCEW,INDUSTRIAL_CSV_MAX_BYTES),
   dataset:'qcew_annual',referenceYear:Number(x.from),
   naicsVintage:x.vintage},
  candidate:{bytes:bounded(x.candidate,QCEW,INDUSTRIAL_CSV_MAX_BYTES),
   dataset:'qcew_annual',referenceYear:Number(x.to),
   naicsVintage:x.vintage},
  naicsCodes:x.qcewCodes.split(','),asOf:packet.asOf,
 }};
 const codes=x.cbpCodes.split(',');
 const states=x.cbpStates===''?[]:x.cbpStates.split(',');
 const first=bounded(x.first,ZIP,CBP23_ZIP_MAX_BYTES);
 const second=bounded(x.second,ZIP,CBP23_ZIP_MAX_BYTES);
 const comparison=await compareOfflineSyntheticArchiveRevisions({
  baseline:{admissionInput,
   captureFixture:fakeCapture(first,packet.asOf,codes,states)},
  candidate:{admissionInput,
   captureFixture:fakeCapture(second,packet.asOf,codes,states)},
 });
 process.stdout.write(renderOfflineSyntheticArchiveRevisionComparison(comparison));
}
main().catch(error=>{
 console.error('CHUCK fictional archive revision review stopped: '+
  (error instanceof TypeError||error instanceof SyntaxError?
   error.message:'Invalid bounded local input'));
 console.error('No source approval, network request, D1 write, AI, LYNX or Worker deploy.');
 console.error(HELP);
 process.exitCode=1;
});
