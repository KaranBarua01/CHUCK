#!/usr/bin/env node
// BUILD_10L: local-only operator task queue. No HTTP, search, D1 or models.
import {constants,openSync,closeSync,readFileSync,writeFileSync,lstatSync,fstatSync}
 from 'node:fs';
import {prepareOfflineEvidenceGapQueue,renderOfflineEvidenceGapQueue}
 from '../shared/offlineEvidenceGapQueue.js';

const INPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-evidence-quality\.json$/;
const OUTPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-evidence-gap-report\.json$/;
const USAGE=[
 'Usage: node scripts/prepare-evidence-gaps.mjs --demo',
 ' OR: node scripts/prepare-evidence-gaps.mjs --input-file local.operator-evidence-quality.json',
 ' [--save-report-file local.operator-evidence-gap-report.json]',
 'OFFLINE manual research questions only; no search, publisher fetch or production work.',
].join('\n');
function localInput(name){
 const before=lstatSync(name);
 if(!before.isFile()||before.isSymbolicLink()||
  before.size<1||before.size>65536)
  throw new TypeError('Input must be a bounded ordinary local JSON file');
 const fd=openSync(name,constants.O_RDONLY|
  (process.platform==='win32'?0:(constants.O_NOFOLLOW||0)));
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||before.size!==after.size||
   before.dev!==after.dev||before.ino!==after.ino)
   throw new TypeError('Evidence file changed during opening');
  try{
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(fd)));
  }catch{throw new TypeError('Source evidence must be strict UTF-8 JSON');}
 }finally{closeSync(fd);}
}
try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  let demo=false,inputName=null,outputName=null;
  for(let i=0;i<argv.length;i++){
   const flag=argv[i];
   if(flag==='--demo'){
    if(demo||inputName!==null)throw new TypeError('Choose exactly one input');
    demo=true;
   }else if(flag==='--input-file'){
    const name=argv[++i];
    if(demo||inputName!==null||typeof name!=='string'||!INPUT.test(name))
     throw new TypeError('Use one safe local evidence input basename');
    inputName=name;
   }else if(flag==='--save-report-file'){
    const name=argv[++i];
    if(outputName!==null||typeof name!=='string'||!OUTPUT.test(name))
     throw new TypeError('Use one safe local report output basename');
    outputName=name;
   }else throw new TypeError('Unsupported or repeated option');
  }
  if(demo===(inputName!==null))
   throw new TypeError('Choose --demo OR --input-file');
  const evidence=demo?
   JSON.parse(readFileSync(new URL('../examples/synthetic.evidence-quality.json',import.meta.url),'utf8')):
   localInput(inputName);
  const queue=prepareOfflineEvidenceGapQueue(evidence);
  const report=renderOfflineEvidenceGapQueue(queue);
  if(outputName!==null){
   writeFileSync(outputName,JSON.stringify(queue,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  }
  process.stdout.write(report);
  if(outputName!==null)
   process.stdout.write('Local BLOCKED queue saved: '+outputName+'\n');
 }
}catch(error){
 console.error('Offline evidence gap review stopped: '+
  (error instanceof TypeError?error.message:'Local evidence access failed'));
 console.error('No publisher requests, search credits, AI, Cloudflare or D1 operations.');
 console.error(USAGE);
 process.exitCode=1;
}
