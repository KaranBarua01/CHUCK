#!/usr/bin/env node
// BUILD_10J.2 - local file metadata review only; never downloads a ZIP.
import {constants,openSync,closeSync,readFileSync,writeFileSync,lstatSync,fstatSync}
 from 'node:fs';
import {buildCbp23ProvenancePacket,createCbp23ProvenanceReviewDraft,
 renderCbp23ProvenancePacket} from '../shared/cbp23SourceProvenance.js';
const REVIEW=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.cbp-provenance-review\.json$/;
const PACKET=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.cbp-provenance-packet\.json$/;
const USAGE=[
 'Usage: node scripts/review-cbp23-provenance.mjs',
 ' [--review-file sample.cbp-provenance-review.json]',
 ' [--save-draft-file sample.cbp-provenance-review.json]',
 ' [--save-packet-file sample.cbp-provenance-packet.json]',
 ' [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 'Strictly offline, always unapproved; no publisher data requests.',
].join('\n');
function loadReview(path){
 const before=lstatSync(path);
 if(!before.isFile()||before.isSymbolicLink()||before.size<1||before.size>16384)
  throw new TypeError('Review input must be a bounded regular local file');
 const noFollow=process.platform==='win32'?0:(constants.O_NOFOLLOW||0);
 const fd=openSync(path,constants.O_RDONLY|noFollow);
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||after.size!==before.size||
   after.dev!==before.dev||after.ino!==before.ino)
   throw new TypeError('Review input changed during opening');
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(fd)));}
  catch{throw new TypeError('Review must be strict UTF-8 JSON');}
 }finally{closeSync(fd);}
}
try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const o={review:null,draft:null,packet:null,
   asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z')};
  const names={'--review-file':'review','--save-draft-file':'draft',
   '--save-packet-file':'packet','--as-of':'asOf'};
  const seen=new Set();
  if(argv.length%2)throw new TypeError('Expected option/value pairs');
  for(let i=0;i<argv.length;i+=2){
   const key=names[argv[i]],value=argv[i+1];
   if(!key||seen.has(key)||typeof value!=='string'||!value||value.startsWith('--'))
    throw new TypeError('Unknown, missing or duplicate option');
   seen.add(key);o[key]=value;
  }
  if(o.review!==null&&!REVIEW.test(o.review)||
   o.draft!==null&&!REVIEW.test(o.draft)||
   o.packet!==null&&!PACKET.test(o.packet)||
   o.review!==null&&o.draft!==null)
   throw new TypeError('Unsafe output name or conflicting draft input/output');
  const review=o.review===null?createCbp23ProvenanceReviewDraft():loadReview(o.review);
  const packet=buildCbp23ProvenancePacket({review,asOf:o.asOf});
  const report=renderCbp23ProvenancePacket(packet);
  if(o.draft!==null)
   writeFileSync(o.draft,JSON.stringify(review,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  if(o.packet!==null)
   writeFileSync(o.packet,JSON.stringify(packet,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  process.stdout.write(report);
  if(o.draft!==null)process.stdout.write('UNVERIFIED draft saved: '+o.draft+'\n');
  if(o.packet!==null)process.stdout.write('BLOCKED packet saved: '+o.packet+'\n');
 }
}catch(err){
 console.error('CBP source review stopped: '+
  (err instanceof TypeError?err.message:'Unable to access local file'));
 console.error('No publisher requests, Cloudflare writes, deployment or AI calls.');
 console.error(USAGE);
 process.exitCode=1;
}
