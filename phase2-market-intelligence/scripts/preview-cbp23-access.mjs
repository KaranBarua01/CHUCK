#!/usr/bin/env node
// BUILD_10J.4: OFFLINE one-shot Census archive access preflight. Never fetches.
import {constants,openSync,closeSync,readFileSync,writeFileSync,lstatSync,fstatSync}
 from 'node:fs';
import {createCbp23AccessPreflightDraft,buildCbp23AccessPreflight,
 renderCbp23AccessPreflight} from '../shared/cbp23AccessPreflight.js';
const REVIEW=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.cbp-access-review\.json$/;
const REPORT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.cbp-access-preflight\.json$/;
const USAGE=[
 'Usage: node scripts/preview-cbp23-access.mjs',
 ' [--review-file example.cbp-access-review.json]',
 ' [--save-draft-file example.cbp-access-review.json]',
 ' [--save-packet-file example.cbp-access-preflight.json]',
 ' [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 'ZERO network requests; source approval and execution never enabled.',
].join('\n');
function readReview(name){
 const before=lstatSync(name);
 if(!before.isFile()||before.isSymbolicLink()||
  before.size<1||before.size>16384)
  throw new TypeError('Review must be a bounded ordinary file');
 const noFollow=process.platform==='win32'?0:(constants.O_NOFOLLOW||0);
 const fd=openSync(name,constants.O_RDONLY|noFollow);
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||after.size!==before.size||
   after.dev!==before.dev||after.ino!==before.ino)
   throw new TypeError('Review was replaced or modified before reading');
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(fd)));}
  catch{throw new TypeError('Review must be strict UTF-8 JSON');}
 }finally{closeSync(fd);}
}
try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const options={review:null,draft:null,packet:null,
   asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z')};
  const flags={'--review-file':'review','--save-draft-file':'draft',
   '--save-packet-file':'packet','--as-of':'asOf'};
  const seen=new Set();
  if(argv.length%2!==0)throw new TypeError('Flags require values');
  for(let i=0;i<argv.length;i+=2){
   const key=flags[argv[i]],value=argv[i+1];
   if(!key||seen.has(key)||typeof value!=='string'||
    !value||value.startsWith('--'))
    throw new TypeError('Unknown, missing or duplicate flag');
   seen.add(key);options[key]=value;
  }
  if(options.review!==null&&!REVIEW.test(options.review)||
   options.draft!==null&&!REVIEW.test(options.draft)||
   options.packet!==null&&!REPORT.test(options.packet)||
   options.review!==null&&options.draft!==null)
   throw new TypeError('Only safe local file basenames, and no input/output conflict');
  const draft=options.review===null?
   createCbp23AccessPreflightDraft():readReview(options.review);
  const packet=buildCbp23AccessPreflight({draft,asOf:options.asOf});
  const output=renderCbp23AccessPreflight(packet);
  if(options.draft!==null)
   writeFileSync(options.draft,JSON.stringify(draft,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  if(options.packet!==null)
   writeFileSync(options.packet,JSON.stringify(packet,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  process.stdout.write(output);
  if(options.draft!==null)process.stdout.write('Local unverified draft: '+options.draft+'\n');
  if(options.packet!==null)process.stdout.write('Local blocked preflight: '+options.packet+'\n');
 }
}catch(error){
 console.error('10J.4 preflight stopped: '+
  (error instanceof TypeError?error.message:'Unable to read or write local review'));
 console.error('No Census ZIP fetched, D1 access, production deployment or paid API/LLM.');
 console.error(USAGE);
 process.exitCode=1;
}
