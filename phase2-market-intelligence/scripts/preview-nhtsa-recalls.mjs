#!/usr/bin/env node
// Build 10F NHTSA recall fixture parser. ZERO NETWORK, D1 OR AI.
import {lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {planNhtsaRecallRequest,parseOfflineNhtsaRecalls,
 renderNhtsaRecallPlan,renderOfflineNhtsaRecallReport,NHTSA_RECALL_MAX_BYTES}
 from '../shared/nhtsaRecallOffline.js';

const INPUT=/^(?:examples\/)?[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.nhtsa-recalls\.json$/;
const OUTPUT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.nhtsa-recalls-normalized\.json$/;
const USAGE=[
 'Usage: npm run research:preview-nhtsa --',
 '  --make "Example Motors" --model "Prototype" --year 2025',
 '  [--json-file examples/synthetic.nhtsa-recalls.json]',
 '  [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 '  [--save-normalized-file name.nhtsa-recalls-normalized.json]',
 'Offline only; no publisher requests or source authorization.',
].join('\n');
try{
 if(process.argv.length===3&&process.argv[2]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const args=process.argv.slice(2);
  const options={asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z'),
   make:null,model:null,year:null,file:null,save:null};
  const flags={'--make':'make','--model':'model','--year':'year',
   '--json-file':'file','--as-of':'asOf','--save-normalized-file':'save'};
  const seen=new Set();
  if(args.length%2)throw new TypeError('Expected paired CLI options');
  for(let i=0;i<args.length;i+=2){
   const key=flags[args[i]],value=args[i+1];
   if(!key||seen.has(key)||typeof value!=='string'||
    !value||value.startsWith('--'))
    throw new TypeError('Unsupported, repeated or empty option');
   seen.add(key);options[key]=value;
  }
  if(!/^\d{4}$/.test(options.year??''))
   throw new TypeError('A four-digit --year is required');
  if((options.file!==null&&!INPUT.test(options.file))||
   (options.save!==null&&!OUTPUT.test(options.save))||
   (options.save!==null&&options.file===null))
   throw new TypeError('Use a safe local source JSON and no-clobber output name');
  const input={make:options.make,model:options.model,
   modelYear:Number(options.year),capturedAt:options.asOf};
  const plan=planNhtsaRecallRequest(input);
  process.stdout.write(renderNhtsaRecallPlan(plan));
  if(options.file!==null){
   const stat=lstatSync(options.file);
   if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||
    stat.size>NHTSA_RECALL_MAX_BYTES)
    throw new TypeError('Local NHTSA JSON must be an ordinary file under 64 KiB');
   const packet=parseOfflineNhtsaRecalls(readFileSync(options.file),input);
   process.stdout.write(renderOfflineNhtsaRecallReport(packet));
   if(options.save!==null){
    writeFileSync(options.save,JSON.stringify(packet,null,2)+'\n',{
     flag:'wx',encoding:'utf8',mode:0o600,
    });
    process.stdout.write('Local unverified packet saved: '+options.save+'\n');
   }
  }
 }
}catch(error){
 console.error('Offline NHTSA preview stopped: '+
  (error instanceof TypeError?error.message:'Local file operation failed'));
 console.error('No publisher requests, Cloudflare writes, or AI calls attempted.');
 console.error(USAGE);
 process.exitCode=1;
}
