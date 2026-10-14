#!/usr/bin/env node
// BUILD_10K: local JSON quality assessment only. Never invokes network or D1.
import {constants,openSync,closeSync,readFileSync,writeFileSync,lstatSync,fstatSync}
 from 'node:fs';
import {assessOfflineEvidenceQuality,renderOfflineEvidenceQuality}
 from '../shared/offlineEvidenceQuality.js';
const INPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-evidence-quality\.json$/;
const OUTPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-evidence-quality-report\.json$/;
const USAGE=[
 'Usage: node scripts/assess-evidence-quality.mjs --demo',
 ' OR: node scripts/assess-evidence-quality.mjs --input-file local.operator-evidence-quality.json',
 ' [--save-report-file local.operator-evidence-quality-report.json]',
 'No HTTP, publisher approval, production changes, D1, paid API or AI calls.',
].join('\n');
function readLocal(name){
 const before=lstatSync(name);
 if(!before.isFile()||before.isSymbolicLink()||before.size<1||before.size>65536)
  throw new TypeError('Input must be a bounded ordinary local JSON file');
 const fd=openSync(name,constants.O_RDONLY|
  (process.platform==='win32'?0:(constants.O_NOFOLLOW||0)));
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||before.size!==after.size||
   before.ino!==after.ino||before.dev!==after.dev)
   throw new TypeError('Local JSON input changed while opening');
  try{
   const text=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(fd));
   return JSON.parse(text);
  }catch{throw new TypeError('Source notes must be strict UTF-8 JSON');}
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
    if(demo||inputName!==null)throw new TypeError('Choose one source of evidence notes');
    demo=true;
   }else if(flag==='--input-file'){
    const name=argv[++i];
    if(demo||inputName!==null||typeof name!=='string'||!INPUT.test(name))
     throw new TypeError('Specify one safe local input filename');
    inputName=name;
   }else if(flag==='--save-report-file'){
    const name=argv[++i];
    if(outputName!==null||typeof name!=='string'||!OUTPUT.test(name))
     throw new TypeError('Specify one safe local report filename');
    outputName=name;
   }else throw new TypeError('Unknown or unsupported option');
  }
  if(demo===(inputName!==null))
   throw new TypeError('Choose exactly --demo or --input-file');
  const data=demo?
   JSON.parse(readFileSync(new URL('../examples/synthetic.evidence-quality.json',import.meta.url),'utf8')):
   readLocal(inputName);
  const report=assessOfflineEvidenceQuality(data);
  const markdown=renderOfflineEvidenceQuality(report);
  if(outputName!==null)
   writeFileSync(outputName,JSON.stringify(report,null,2)+'\n',{
    encoding:'utf8',flag:'wx',mode:0o600,
   });
  process.stdout.write(markdown);
  if(outputName!==null)process.stdout.write('Blocked local report saved: '+outputName+'\n');
 }
}catch(error){
 console.error('Offline evidence-quality review stopped: '+
  (error instanceof TypeError?error.message:'Unable to read or save local data'));
 console.error('No source access, quota reservation, model call or production action.');
 console.error(USAGE);
 process.exitCode=1;
}
