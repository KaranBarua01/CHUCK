#!/usr/bin/env node
// Build 10C: local G.17 verification worksheet. No network or cloud access.
import {lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {FRB_G17_MAX_BYTES,parseOfflineFrbG17Csv} from '../shared/offlineFrbG17Dataset.js';
import {buildFrbG17SourceVerification,createFrbG17SourceReviewDraft,
 renderFrbG17SourceVerification} from '../shared/frbG17SourceVerification.js';

const REVIEW=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.frb-source-review\.json$/;
const CSV=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.csv$/;
const OUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.frb-source-verification\.json$/;
const USAGE='Usage: npm run research:verify-frb-source -- '+
 '[--review-file name.frb-source-review.json] [--csv-file FRB_G17.csv] '+
 '[--as-of YYYY-MM-DDTHH:mm:ssZ] '+
 '[--save-draft-file name.frb-source-review.json] '+
 '[--save-packet-file name.frb-source-verification.json]\n'+
 'OFFLINE human review only; no publisher access or collection authorization.';
function loadLocal(path,limit){
 const info=lstatSync(path);
 if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>limit)
  throw new TypeError('Input must be a bounded ordinary local file');
 return readFileSync(path);
}
function localJson(path){
 const bytes=loadLocal(path,16384);
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
 catch{throw new TypeError('Manual review is not valid strict UTF-8 JSON');}
}
try{
 const argv=process.argv.slice(2);
 if(argv.length===1&&argv[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const opt={review:null,csv:null,draft:null,save:null,
   asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z')};
  const flags={'--review-file':'review','--csv-file':'csv',
   '--save-draft-file':'draft','--save-packet-file':'save','--as-of':'asOf'};
  if(argv.length%2!==0)throw new TypeError('Expected name/value options');
  for(let i=0;i<argv.length;i+=2){
   const name=flags[argv[i]],value=argv[i+1];
   if(!name||opt[name]!==null&&name!=='asOf'||
    name==='asOf'&&opt._timeUsed===true||
    typeof value!=='string'||!value||value.startsWith('--'))
    throw new TypeError('Unsupported, missing or repeated command option');
   if(name==='asOf')opt._timeUsed=true;
   opt[name]=value;
  }
  if(opt.review!==null&&!REVIEW.test(opt.review)||
   opt.csv!==null&&!CSV.test(opt.csv)||
   opt.draft!==null&&!REVIEW.test(opt.draft)||
   opt.save!==null&&!OUT.test(opt.save)||
   opt.review!==null&&opt.draft!==null)
   throw new TypeError('Use safe local file names; review input and draft output are alternatives');
  const catalog=JSON.parse(readFileSync(new URL(
   '../config/automotive-usa.publisher-candidates.json',import.meta.url),'utf8'));
  const review=opt.review===null?createFrbG17SourceReviewDraft():localJson(opt.review);
  const dataset=opt.csv===null?null:parseOfflineFrbG17Csv(
   loadLocal(opt.csv,FRB_G17_MAX_BYTES),{capturedAt:opt.asOf});
  const packet=buildFrbG17SourceVerification({
   catalog,review,localDataset:dataset,asOf:opt.asOf,
  });
  if(opt.draft!==null)
   writeFileSync(opt.draft,JSON.stringify(review,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  if(opt.save!==null)
   writeFileSync(opt.save,JSON.stringify(packet,null,2)+'\n',{
    flag:'wx',encoding:'utf8',mode:0o600,
   });
  process.stdout.write(renderFrbG17SourceVerification(packet));
  if(opt.draft!==null)process.stdout.write('Local blank review saved: '+opt.draft+'\n');
  if(opt.save!==null)process.stdout.write('Local blocked verification packet saved: '+opt.save+'\n');
 }
}catch(error){
 console.error('G.17 source verification stopped: '+
  (error instanceof TypeError?error.message:'Unable to access local review file'));
 console.error('No network, production database or AI operations were attempted.');
 console.error(USAGE);
 process.exitCode=1;
}
