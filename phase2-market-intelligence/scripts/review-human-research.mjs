#!/usr/bin/env node
// BUILD_10M: offline operator research review only. No network or live state.
import {constants,openSync,closeSync,readFileSync,writeFileSync,lstatSync,fstatSync}
 from 'node:fs';
import {
 createOfflineHumanResearchDraft,prepareOfflineHumanResearchReport,
 renderOfflineHumanResearchReport
} from '../shared/offlineHumanResearchReview.js';

const QUALITY=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-evidence-quality\.json$/;
const INPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-human-review\.json$/;
const REPORT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-human-review-report\.json$/;
const USAGE=[
 'Usage: node scripts/review-human-research.mjs --demo',
 ' OR: node scripts/review-human-research.mjs --from-quality-file local.operator-evidence-quality.json',
 ' OR: node scripts/review-human-research.mjs --input-file local.operator-human-review.json',
 ' [--save-draft-file local.operator-human-review.json]',
 ' [--save-report-file local.operator-human-review-report.json]',
 'Offline only; no search, publisher retrieval, independent authentication or approvals.',
].join('\n');
function readLocal(path,maxBytes){
 const before=lstatSync(path);
 if(!before.isFile()||before.isSymbolicLink()||
  before.size<1||before.size>maxBytes)
  throw new TypeError('Input must be a bounded ordinary local JSON file');
 const fd=openSync(path,constants.O_RDONLY|
  (process.platform==='win32'?0:(constants.O_NOFOLLOW||0)));
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||after.size!==before.size||
   after.dev!==before.dev||after.ino!==before.ino)
   throw new TypeError('Input changed while opening');
  try{
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(fd)));
  }catch{throw new TypeError('Review input must be strict UTF-8 JSON');}
 }finally{closeSync(fd);}
}
try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  let mode=null,source=null,draftName=null,reportName=null;
  for(let i=0;i<argv.length;i++){
   const flag=argv[i];
   if(flag==='--demo'){
    if(mode!==null)throw new TypeError('Specify exactly one input mode');
    mode='demo';
   }else if(flag==='--from-quality-file'){
    const file=argv[++i];
    if(mode!==null||typeof file!=='string'||!QUALITY.test(file))
     throw new TypeError('Expected one safe local evidence-quality basename');
    mode='quality';source=file;
   }else if(flag==='--input-file'){
    const file=argv[++i];
    if(mode!==null||typeof file!=='string'||!INPUT.test(file))
     throw new TypeError('Expected one safe local human-review basename');
    mode='input';source=file;
   }else if(flag==='--save-draft-file'){
    const file=argv[++i];
    if(draftName!==null||typeof file!=='string'||!INPUT.test(file))
     throw new TypeError('Expected one safe local draft basename');
    draftName=file;
   }else if(flag==='--save-report-file'){
    const file=argv[++i];
    if(reportName!==null||typeof file!=='string'||!REPORT.test(file))
     throw new TypeError('Expected one safe local report basename');
    reportName=file;
   }else throw new TypeError('Unknown or duplicate command option');
  }
  if(mode===null||(mode==='input'&&draftName!==null))
   throw new TypeError('Select demo, local quality input, or local review; no input/draft overwrite');
  let input;
  if(mode==='demo'){
   const evidence=JSON.parse(readFileSync(new URL(
    '../examples/synthetic.evidence-quality.json',import.meta.url),'utf8'));
   const fixture=JSON.parse(readFileSync(new URL(
    '../examples/synthetic.human-research-activity.json',import.meta.url),'utf8'));
   if(Object.keys(fixture).length!==1||!Array.isArray(fixture.reviews))
    throw new TypeError('Invalid fictional fixture');
   input={...createOfflineHumanResearchDraft(evidence),reviews:fixture.reviews};
  }else if(mode==='quality'){
   input=createOfflineHumanResearchDraft(readLocal(source,65536));
  }else input=readLocal(source,262144);
  const packet=prepareOfflineHumanResearchReport(input);
  const rendered=renderOfflineHumanResearchReport(packet);
  if(draftName!==null){
   writeFileSync(draftName,JSON.stringify(input,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  }
  if(reportName!==null){
   writeFileSync(reportName,JSON.stringify(packet,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  }
  process.stdout.write(rendered);
  if(draftName!==null)process.stdout.write('Local UNVERIFIED review draft: '+draftName+'\n');
  if(reportName!==null)process.stdout.write('Local BLOCKED activity report: '+reportName+'\n');
 }
}catch(error){
 console.error('10M offline research review stopped: '+
  (error instanceof TypeError?error.message:'Unable to read or write local review'));
 console.error('No publisher or search request, paid AI/API, Worker deployment or D1 write.');
 console.error(USAGE);
 process.exitCode=1;
}
