#!/usr/bin/env node
// BUILD_10J.3 - zero-network, no-deployment release verification planning.
import {constants,openSync,closeSync,readFileSync,writeFileSync,lstatSync,fstatSync}
 from 'node:fs';
import {createCbp23ReleaseReceiptDraft,buildCbp23ReleaseVerificationPlan,
 renderCbp23ReleaseVerificationPlan} from '../shared/cbp23ReleaseVerification.js';

const RECEIPT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.cbp-release-receipt\.json$/;
const REPORT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.cbp-release-plan\.json$/;
const USAGE=[
 'Usage: node scripts/review-cbp23-release.mjs',
 ' [--receipt-file sample.cbp-release-receipt.json]',
 ' [--save-draft-file sample.cbp-release-receipt.json]',
 ' [--save-plan-file sample.cbp-release-plan.json]',
 ' [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 'Only local operator-reported metadata: NO archive download or publisher approval.',
].join('\n');
function input(path){
 const before=lstatSync(path);
 if(!before.isFile()||before.isSymbolicLink()||before.size<1||before.size>16384)
  throw new TypeError('Receipt input must be a bounded regular local file');
 const noFollow=process.platform==='win32'?0:(constants.O_NOFOLLOW||0);
 const fd=openSync(path,constants.O_RDONLY|noFollow);
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||after.size!==before.size||
   after.dev!==before.dev||after.ino!==before.ino)
   throw new TypeError('Receipt changed during opening');
  try{
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(fd)));
  }catch{
   throw new TypeError('Receipt input must be valid strict UTF-8 JSON');
  }
 }finally{closeSync(fd);}
}
try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const o={receipt:null,draft:null,plan:null,
   asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z')};
  const names={'--receipt-file':'receipt','--save-draft-file':'draft',
   '--save-plan-file':'plan','--as-of':'asOf'};
  const seen=new Set();
  if(argv.length%2!==0)throw new TypeError('Expected option/value pairs');
  for(let i=0;i<argv.length;i+=2){
   const key=names[argv[i]],value=argv[i+1];
   if(!key||seen.has(key)||typeof value!=='string'||!value||value.startsWith('--'))
    throw new TypeError('Unknown, duplicate or missing option');
   seen.add(key);o[key]=value;
  }
  if(o.receipt!==null&&!RECEIPT.test(o.receipt)||
   o.draft!==null&&!RECEIPT.test(o.draft)||
   o.plan!==null&&!REPORT.test(o.plan)||
   o.receipt!==null&&o.draft!==null)
   throw new TypeError('Use only safe local basenames; receipt input and draft are alternatives');
  const draft=o.receipt===null?createCbp23ReleaseReceiptDraft():input(o.receipt);
  const plan=buildCbp23ReleaseVerificationPlan({receipt:draft,asOf:o.asOf});
  const report=renderCbp23ReleaseVerificationPlan(plan);
  if(o.draft!==null)writeFileSync(o.draft,JSON.stringify(draft,null,2)+'\n',{
   flag:'wx',encoding:'utf8',mode:0o600,
  });
  if(o.plan!==null)writeFileSync(o.plan,JSON.stringify(plan,null,2)+'\n',{
   flag:'wx',encoding:'utf8',mode:0o600,
  });
  process.stdout.write(report);
  if(o.draft!==null)process.stdout.write('LOCAL UNVERIFIED receipt draft: '+o.draft+'\n');
  if(o.plan!==null)process.stdout.write('LOCAL BLOCKED release plan: '+o.plan+'\n');
 }
}catch(error){
 console.error('10J.3 offline release review stopped: '+
  (error instanceof TypeError?error.message:'Unable to access local receipt/report'));
 console.error('No publisher fetch, paid service, D1 or Worker deployment performed.');
 console.error(USAGE);
 process.exitCode=1;
}
