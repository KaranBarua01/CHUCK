#!/usr/bin/env node
// BUILD_10N offline workspace: one input -> evidence, gaps, human reviews.
// Optional static HTML has no scripts or remote resources.
import {constants,openSync,closeSync,readFileSync,writeFileSync,
 lstatSync,fstatSync,existsSync} from 'node:fs';
import {createOfflineHumanResearchDraft} from '../shared/offlineHumanResearchReview.js';
import {buildOfflineResearchWorkspace,renderOfflineResearchWorkspaceMarkdown,
 renderOfflineResearchWorkspaceHtml} from '../shared/offlineResearchWorkspace.js';

const QUALITY=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-evidence-quality\.json$/;
const REVIEW=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-human-review\.json$/;
const REPORT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-workspace-report\.json$/;
const HTML=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-workspace\.html$/;
const USAGE=[
 'Usage: node scripts/preview-research-workspace.mjs --demo',
 ' OR: node scripts/preview-research-workspace.mjs --from-quality-file local.operator-evidence-quality.json',
 ' OR: node scripts/preview-research-workspace.mjs --input-file local.operator-human-review.json',
 ' [--save-report-file local.operator-workspace-report.json]',
 ' [--save-html-file local.operator-workspace.html]',
 'Everything is offline. No publisher requests, company search, AI, D1 or Cloudflare deploy.',
].join('\n');
function boundedRead(filename,maxBytes){
 const before=lstatSync(filename);
 if(!before.isFile()||before.isSymbolicLink()||
  before.size<1||before.size>maxBytes)
  throw new TypeError('Input must be a bounded ordinary local file');
 const fd=openSync(filename,constants.O_RDONLY|
  (process.platform==='win32'?0:(constants.O_NOFOLLOW||0)));
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||after.dev!==before.dev||
   after.ino!==before.ino||after.size!==before.size)
   throw new TypeError('Local file changed while opening');
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(fd)));}
  catch{throw new TypeError('Input must be strict UTF-8 JSON');}
 }finally{closeSync(fd);}
}
try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  let mode=null,source=null,reportName=null,htmlName=null;
  for(let i=0;i<argv.length;i++){
   const flag=argv[i];
   if(flag==='--demo'){
    if(mode!==null)throw new TypeError('Select exactly one input mode');
    mode='demo';
   }else if(flag==='--from-quality-file'){
    const name=argv[++i];
    if(mode!==null||typeof name!=='string'||!QUALITY.test(name))
     throw new TypeError('Expected safe local quality file');
    mode='quality';source=name;
   }else if(flag==='--input-file'){
    const name=argv[++i];
    if(mode!==null||typeof name!=='string'||!REVIEW.test(name))
     throw new TypeError('Expected safe local review file');
    mode='review';source=name;
   }else if(flag==='--save-report-file'){
    const name=argv[++i];
    if(reportName!==null||typeof name!=='string'||!REPORT.test(name))
     throw new TypeError('Expected safe report output basename');
    reportName=name;
   }else if(flag==='--save-html-file'){
    const name=argv[++i];
    if(htmlName!==null||typeof name!=='string'||!HTML.test(name))
     throw new TypeError('Expected safe offline HTML basename');
    htmlName=name;
   }else throw new TypeError('Unknown, repeated or executable option');
  }
  if(mode===null)throw new TypeError('Select --demo, --from-quality-file, or --input-file');
  let input;
  if(mode==='demo'){
   const evidence=JSON.parse(readFileSync(new URL(
    '../examples/synthetic.evidence-quality.json',import.meta.url),'utf8'));
   const notes=JSON.parse(readFileSync(new URL(
    '../examples/synthetic.human-research-activity.json',import.meta.url),'utf8'));
   if(!notes||typeof notes!=='object'||Array.isArray(notes)||
    Object.keys(notes).length!==1||!Array.isArray(notes.reviews))
    throw new TypeError('Fictional review fixture malformed');
   input={...createOfflineHumanResearchDraft(evidence),reviews:notes.reviews};
  }else if(mode==='quality'){
   input=createOfflineHumanResearchDraft(boundedRead(source,65536));
  }else{
   input=boundedRead(source,262144);
  }
  const workspace=buildOfflineResearchWorkspace(input);
  const report=renderOfflineResearchWorkspaceMarkdown(workspace);
  const page=htmlName===null?null:renderOfflineResearchWorkspaceHtml(workspace);
  // Preflight every target: avoid partial output from a known preexisting file.
  if(reportName!==null&&existsSync(reportName)||
   htmlName!==null&&existsSync(htmlName))
   throw new TypeError('Report already exists; use a new basename (no-clobber)');
  if(reportName!==null)
   writeFileSync(reportName,JSON.stringify(workspace,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  if(htmlName!==null)
   writeFileSync(htmlName,page,{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  process.stdout.write(report);
  if(reportName!==null)process.stdout.write('Local BLOCKED JSON report: '+reportName+'\n');
  if(htmlName!==null)process.stdout.write('Offline script-free HTML snapshot: '+htmlName+'\n');
 }
}catch(error){
 console.error('10N integrated offline workspace stopped: '+
  (error instanceof TypeError?error.message:'Unable to read or save local workspace'));
 console.error('No publisher GET, search, paid AI, Cloudflare or D1 operations.');
 console.error(USAGE);
 process.exitCode=1;
}
