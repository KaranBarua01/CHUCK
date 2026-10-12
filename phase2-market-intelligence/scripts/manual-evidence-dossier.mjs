#!/usr/bin/env node
// Local-only operator evidence template and conservative readiness assessment.
// No network, no external processes, no D1, no AI, no publisher download.
import {lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {
 prepareManualEvidenceTemplate,assessManualEvidenceDossier,
 renderManualEvidenceReadiness,
} from '../shared/manualEvidenceDossier.js';

const INPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.(?:review-queue|manual-evidence)\.json$/;
const OUTPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.(?:manual-evidence|readiness)\.json$/;
const usage=[
 'Usage: npm run research:evidence --',
 '  --review-file <name.review-queue.json>',
 '  --save-template-file <name.manual-evidence.json>',
 'OR',
 '  --review-file <name.review-queue.json>',
 '  --dossier-file <name.manual-evidence.json>',
 '  [--save-report-file <name.readiness.json>]',
 'Both modes are local-only. No search credits, Cloudflare or AI calls.',
].join('\n');
function args(argv){
 if(argv.length<2||argv.length%2!==0)throw new TypeError('Invalid evidence command flags');
 const result={};
 for(let i=0;i<argv.length;i+=2){
  const key=argv[i],value=argv[i+1];
  if(!['--review-file','--save-template-file','--dossier-file','--save-report-file'].includes(key)||
   Object.hasOwn(result,key)||typeof value!=='string'||!value||value.startsWith('--'))
   throw new TypeError('Unsupported, repeated, or missing evidence option');
  result[key]=value;
 }
 if(!result['--review-file']||
  Boolean(result['--save-template-file'])===Boolean(result['--dossier-file'])||
  (result['--save-template-file']&&result['--save-report-file']))
  throw new TypeError('Choose exactly one of template generation or dossier assessment');
 return result;
}
function readLocal(filename,limit){
 if(!INPUT.test(filename))throw new TypeError('Use a safe local review/dossier filename');
 const stat=lstatSync(filename);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>limit)
  throw new TypeError('Local evidence input must be a bounded regular file');
 try{return JSON.parse(readFileSync(filename,'utf8'));}
 catch{throw new TypeError('Local evidence file contains invalid JSON');}
}
function saveLocal(filename,contents){
 if(!OUTPUT.test(filename))throw new TypeError('Use a safe local evidence output filename');
 writeFileSync(filename,JSON.stringify(contents,null,2)+'\n',{
  encoding:'utf8',flag:'wx',mode:0o600,
 });
}
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(usage+'\n');
 }else{
  const argv=args(process.argv.slice(2));
  const queue=readLocal(argv['--review-file'],131072);
  if(argv['--save-template-file']){
   const template=prepareManualEvidenceTemplate(queue);
   saveLocal(argv['--save-template-file'],template);
   process.stdout.write('# CHUCK | Manual Evidence Template — CREATED LOCALLY\n\n'+
    'Source-link records: '+template.observations.length+'\n'+
    'Empty review fields are intentionally NOT evidence.\n'+
    'No source access, Bing/GDELT requests, D1 writes, AI calls or publications.\n');
  }else{
   const dossier=readLocal(argv['--dossier-file'],131072);
   const result=assessManualEvidenceDossier(queue,dossier);
   if(argv['--save-report-file'])saveLocal(argv['--save-report-file'],result);
   process.stdout.write(renderManualEvidenceReadiness(result));
  }
 }
}catch(error){
 console.error('Local evidence dossier stopped: '+(error instanceof TypeError?
  error.message:'Local input/output file operation failed'));
 console.error('No network request, budget reservation or D1 write was attempted.');
 console.error(usage);
 process.exitCode=1;
}
