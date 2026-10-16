#!/usr/bin/env node
// BUILD_11F: OFFLINE review of an already supplied 2023 Census API-shaped JSON.
// Does NOT request API data; NEVER takes or stores an API key.
import {constants,lstatSync,openSync,readFileSync,fstatSync,closeSync}
 from 'node:fs';
import {CBP_API_MAX_FILE_BYTES,inspectOperatorCbpApiJson,
 renderOperatorCbpApiJson} from '../shared/cbp23ApiPilotReview.js';

const FILE=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.operator-cbp-api\.json$/;
const HELP=[
 'Usage: npm run research:review-cbp-api --',
 ' --json-file fictional.operator-cbp-api.json --as-of 2026-10-16T00:00:00Z',
 ' --naics 336412 --state 39',
 'This is original local JSON only; no --key, --live, HTTP or publisher authentication.',
].join('\n');
function source(name){
 if(!FILE.test(name??''))throw new TypeError('Only an ordinary local operator-cbp-api JSON basename accepted');
 const before=lstatSync(name);
 if(!before.isFile()||before.isSymbolicLink()||
  before.size<20||before.size>CBP_API_MAX_FILE_BYTES)
  throw new TypeError('Only bounded non-symlink ordinary files permitted');
 const fd=openSync(name,constants.O_RDONLY|
  (process.platform==='win32'?0:constants.O_NOFOLLOW||0));
 try{
  const checked=fstatSync(fd);
  if(!checked.isFile()||before.size!==checked.size||
   before.ino!==checked.ino||before.dev!==checked.dev)
   throw new TypeError('Source file identity changed before read');
  const bytes=readFileSync(fd);
  if(bytes.length!==checked.size)
   throw new TypeError('Source changed during bounded local read');
  return bytes;
 }finally{closeSync(fd);}
}
try{
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help')console.log(HELP);
 else {
  const options={'--json-file':'file','--as-of':'asOf',
   '--naics':'naics2017','--state':'stateFips'};
  const opt={file:null,asOf:null,naics2017:null,stateFips:null};
  const used=new Set();
  if(args.length!==8)throw new TypeError('Four named local-only option/value pairs required');
  for(let i=0;i<args.length;i+=2){
   const key=options[args[i]],value=args[i+1];
   if(!key||used.has(key)||typeof value!=='string'||
    !value||value.startsWith('--'))
    throw new TypeError('Unsupported, repeated or empty option');
   used.add(key);opt[key]=value;
  }
  const report=inspectOperatorCbpApiJson({
   bytes:source(opt.file),asOf:opt.asOf,
   stateFips:opt.stateFips,naics2017:opt.naics2017,
  });
  process.stdout.write(renderOperatorCbpApiJson(report));
 }
}catch(error){
 console.error('BUILD_11F offline Census API source review stopped: '+
  (error instanceof TypeError||error instanceof SyntaxError?
   error.message:'Invalid local source file'));
 console.error('No API key, no publisher request, no Census ZIP, D1, AI, Cloudflare deployment or LYNX.');
 console.error(HELP);
 process.exitCode=1;
}
