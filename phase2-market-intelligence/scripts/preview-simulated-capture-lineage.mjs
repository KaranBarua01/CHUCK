#!/usr/bin/env node
// BUILD_11B: a *synthetic-only* local ZIP and operator evidence preview.
// No I/O beyond reading already-held ordinary files and printing stdout.
import {constants,openSync,closeSync,readFileSync,lstatSync,fstatSync}
 from 'node:fs';
import {INDUSTRIAL_CSV_MAX_BYTES} from '../shared/industrialCsvReader.js';
import {CBP23_CANONICAL_URL,CBP23_ZIP_MAX_BYTES}
 from '../shared/cbp23ZipOffline.js';
import {makeSyntheticCbp23Request}
 from '../shared/simulatedCbp23Capture.js';
import {
 buildOfflineSimulatedCaptureLineage,renderOfflineSimulatedCaptureLineage,
} from '../shared/offlineSimulatedCaptureLineage.js';

const PACK=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.operator-source-admission\.json$/;
const QCEW=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.qcew-annual\.csv$/;
const ZIP=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.synthetic-cbp23\.zip$/;
const USAGE=[
 'Usage: npm run research:capture-lineage --',
 ' --packet-file demo.operator-source-admission.json',
 ' --baseline-file before.qcew-annual.csv --candidate-file after.qcew-annual.csv',
 ' --synthetic-zip-file fictional.synthetic-cbp23.zip',
 ' --baseline-year 2024 --candidate-year 2025 --vintage 2022',
 ' --qcew-codes 336412,333242 --cbp-codes 336412,333242 [--cbp-states 09,39]',
 'All files must exist locally. ZIP must be FICTIONAL fixture bytes, not fetched.',
 'NO trusted Census evidence, live request, D1 write, model call or LYNX change.',
].join('\n');
function sourceBytes(name,kind,sizeLimit){
 if(typeof name!=='string'||!kind.test(name))
  throw new TypeError('A bounded local-only source basename is required');
 const initial=lstatSync(name);
 if(!initial.isFile()||initial.isSymbolicLink()||
  initial.size<1||initial.size>sizeLimit)
  throw new TypeError('Only ordinary, bounded, non-symlink source files accepted');
 const flags=constants.O_RDONLY|
  (process.platform==='win32'?0:constants.O_NOFOLLOW||0);
 const fd=openSync(name,flags);
 try {
  const actual=fstatSync(fd);
  if(!actual.isFile()||initial.size!==actual.size||
   initial.dev!==actual.dev||initial.ino!==actual.ino)
   throw new TypeError('Source identity changed before local read');
  const bytes=readFileSync(fd);
  if(bytes.length!==actual.size)
   throw new TypeError('Source file changed during local read');
  return bytes;
 }finally{closeSync(fd);}
}
function strictPacket(value){
 const keys=['asOf','evidenceInput','registryCandidates',
  'cbpReview','cbpReceipt','cbpAccessDraft'];
 if(!value||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).length!==keys.length||
  keys.some(k=>!Object.hasOwn(value,k)))
  throw new TypeError('Operator packet must contain original six unapproved fields only');
 return value;
}
async function main(){
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help'){
  process.stdout.write(USAGE+'\n');return;
 }
 const flags={'--packet-file':'packet','--baseline-file':'baseline',
  '--candidate-file':'candidate','--synthetic-zip-file':'zip',
  '--baseline-year':'from','--candidate-year':'to',
  '--vintage':'vintage','--qcew-codes':'qcewCodes',
  '--cbp-codes':'cbpCodes','--cbp-states':'cbpStates'};
 const opt={packet:null,baseline:null,candidate:null,zip:null,
  from:null,to:null,vintage:null,qcewCodes:null,cbpCodes:null,cbpStates:''};
 if(args.length%2)throw new TypeError('Only option/value pairs allowed');
 const used=new Set();
 for(let i=0;i<args.length;i+=2){
  const key=flags[args[i]],value=args[i+1];
  if(!key||used.has(key)||typeof value!=='string'||
   !value||value.startsWith('--'))
   throw new TypeError('Unrecognized, repeated or empty source option');
  used.add(key);opt[key]=value;
 }
 if(!PACK.test(opt.packet??'')||!QCEW.test(opt.baseline??'')||
  !QCEW.test(opt.candidate??'')||!ZIP.test(opt.zip??'')||
  opt.baseline===opt.candidate||
  !/^\d{4}$/.test(opt.from??'')||!/^\d{4}$/.test(opt.to??'')||
  !/^(2017|2022)$/.test(opt.vintage??'')||
  !/^\d{6}(?:,\d{6}){0,9}$/.test(opt.qcewCodes??'')||
  !/^\d{6}(?:,\d{6}){0,9}$/.test(opt.cbpCodes??'')||
  opt.cbpStates!==''&&!/^\d{2}(?:,\d{2}){0,19}$/.test(opt.cbpStates))
  throw new TypeError('Missing or invalid bounded offline fixture scope');
 const packet=strictPacket(JSON.parse(
  new TextDecoder('utf-8',{fatal:true}).decode(
   sourceBytes(opt.packet,PACK,131072))));
 const zip=sourceBytes(opt.zip,ZIP,CBP23_ZIP_MAX_BYTES);
 const frames=[];
 for(let offset=0;offset<zip.length;offset+=262144)
  frames.push({atMs:frames.length+1,bytes:zip.subarray(offset,offset+262144)});
 const admissionInput={...packet,cohortInput:{
  baseline:{dataset:'qcew_annual',
   bytes:sourceBytes(opt.baseline,QCEW,INDUSTRIAL_CSV_MAX_BYTES),
   referenceYear:Number(opt.from),naicsVintage:opt.vintage},
  candidate:{dataset:'qcew_annual',
   bytes:sourceBytes(opt.candidate,QCEW,INDUSTRIAL_CSV_MAX_BYTES),
   referenceYear:Number(opt.to),naicsVintage:opt.vintage},
  naicsCodes:opt.qcewCodes.split(','),asOf:packet.asOf,
 }};
 const captureFixture={
  request:makeSyntheticCbp23Request(),
  response:{
   finalUrl:CBP23_CANONICAL_URL,status:200,
   headers:{'content-type':'application/zip',
    'content-length':String(zip.length)},
   chunks:frames,completedAtMs:frames.length+2,
   redirectCount:0,attemptCount:1,
  },
  asOf:packet.asOf,
  codes:opt.cbpCodes.split(','),
  states:opt.cbpStates===''?[]:opt.cbpStates.split(','),
 };
 const result=await buildOfflineSimulatedCaptureLineage({
  admissionInput,captureFixture,
 });
 process.stdout.write(renderOfflineSimulatedCaptureLineage(result));
}
main().catch(error=>{
 console.error('Blocked offline simulated capture lineage: '+
  (error instanceof TypeError||error instanceof SyntaxError?
    error.message:'Invalid bounded local file or dataset'));
 console.error('No publisher contact, source admission, D1 write, Worker deploy or AI.');
 console.error(USAGE);
 process.exitCode=1;
});
