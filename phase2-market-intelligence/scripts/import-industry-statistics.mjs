#!/usr/bin/env node
// Offline bounded statistics CSV import, no provider fetch, D1 or model.
import {lstatSync,readFileSync} from 'node:fs';
import {
 parseOfflineIndustryStatistics,renderOfflineIndustryStatistics,
} from '../shared/offlineIndustryStatistics.js';
import {INDUSTRIAL_CSV_MAX_BYTES} from '../shared/industrialCsvReader.js';

const FILE=/^(?:examples\/)?[A-Za-z0-9][A-Za-z0-9_.-]{0,89}\.csv$/;
const USAGE=[
 'Usage: npm run research:industry-stats --',
 ' --dataset cbp_state_2023|qcew_annual',
 ' --file examples/synthetic.cbp-state.csv',
 ' --year 2023 --naics-vintage 2017 --codes 336412,333242',
 ' [--as-of YYYY-MM-DDTHH:mm:ssZ]',
 'Only local filtered CSV slices up to 256 KiB / 1000 records.',
 'No API calls, bulk downloads, Cloudflare or model inference.',
].join('\n');
try{
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help'){
  process.stdout.write(USAGE+'\n');
 }else{
  const options={dataset:null,file:null,year:null,vintage:null,codes:null,
   asOf:new Date().toISOString().replace(/\.\d{3}Z$/,'Z')};
  const flags={'--dataset':'dataset','--file':'file','--year':'year',
   '--naics-vintage':'vintage','--codes':'codes','--as-of':'asOf'};
  if(args.length%2)throw new TypeError('Expected flag/value pairs');
  const used=new Set();
  for(let i=0;i<args.length;i+=2){
   const key=flags[args[i]],val=args[i+1];
   if(!key||used.has(key)||!val||val.startsWith('--'))
    throw new TypeError('Unknown, missing or duplicate CLI option');
   used.add(key);options[key]=val;
  }
  if(!FILE.test(options.file??'')||
   !/^\d{4}$/.test(options.year??'')||
   !/^(2017|2022)$/.test(options.vintage??'')||
   !/^\d{6}(?:,\d{6}){0,9}$/.test(options.codes??''))
   throw new TypeError('Only safe local filename, four-digit year and explicit 6-digit NAICS codes');
  const stat=lstatSync(options.file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||
   stat.size>INDUSTRIAL_CSV_MAX_BYTES)
   throw new TypeError('CSV must be an ordinary 1..256 KiB local file');
  const packet=parseOfflineIndustryStatistics(readFileSync(options.file),{
   dataset:options.dataset,referenceYear:Number(options.year),
   naicsVintage:options.vintage,naicsCodes:options.codes.split(','),
   asOf:options.asOf,
  });
  process.stdout.write(renderOfflineIndustryStatistics(packet));
 }
}catch(e){
 console.error('Local industry statistics import stopped: '+
  (e instanceof TypeError?e.message:'Unable to open bounded local file'));
 console.error('No publisher requests, Cloudflare writes or AI calls attempted.');
 console.error(USAGE);
 process.exitCode=1;
}
