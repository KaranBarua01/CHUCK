#!/usr/bin/env node
// BUILD_10Z: compare ACTUAL local CBP ZIP bytes to the earlier operator
// 10I digest and an optional, untrusted 10J receipt. Never fetch or deploy.
import {
 constants,openSync,closeSync,readFileSync,lstatSync,fstatSync,
} from 'node:fs';
import {
 inspectOfflineCbp23Custody,renderOfflineCbp23Custody,
} from '../shared/cbp23LocalCustody.js';
import {CBP23_ZIP_MAX_BYTES} from '../shared/cbp23ZipOffline.js';

const ZIP='cbp23st.zip';
const RECEIPT=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.cbp-release-receipt\.json$/;
const HELP=[
 'Usage: npm run research:cbp-custody --',
 ' --zip-file cbp23st.zip --codes 336412,333242',
 ' --as-of YYYY-MM-DDTHH:mm:ssZ [--states 09,39]',
 ' [--receipt-file example.cbp-release-receipt.json]',
 'Only reads already-present original local files; never downloads.',
 'Output is NOT publisher/source authentication or approval.',
].join('\n');
function localBytes(name,max){
 const before=lstatSync(name);
 if(!before.isFile()||before.isSymbolicLink()||
  before.size<1||before.size>max)
  throw new TypeError('Source must be a bounded regular local file');
 const flags=constants.O_RDONLY|
  (process.platform==='win32'?0:(constants.O_NOFOLLOW||0));
 const fd=openSync(name,flags);
 try{
  const checked=fstatSync(fd);
  if(!checked.isFile()||checked.size!==before.size||
   checked.dev!==before.dev||checked.ino!==before.ino)
   throw new TypeError('Local file identity changed before read');
  const bytes=readFileSync(fd);
  if(bytes.length!==checked.size)
   throw new TypeError('Local source changed while reading');
  return bytes;
 }finally{closeSync(fd);}
}
async function main(){
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help'){
  console.log(HELP);return;
 }
 const names={'--zip-file':'zip','--codes':'codes',
  '--states':'states','--receipt-file':'receipt','--as-of':'asOf'};
 const opt={zip:null,codes:null,states:'',receipt:null,asOf:null};
 if(args.length%2)throw new TypeError('Expected flag/value pairs');
 const found=new Set();
 for(let i=0;i<args.length;i+=2){
  const key=names[args[i]],value=args[i+1];
  if(!key||found.has(key)||!value||value.startsWith('--'))
   throw new TypeError('Unsupported or duplicate argument');
  found.add(key);opt[key]=value;
 }
 if(opt.zip!==ZIP||
  typeof opt.codes!=='string'||
  !/^\d{6}(?:,\d{6}){0,9}$/.test(opt.codes)||
  opt.states!==''&&!/^\d{2}(?:,\d{2}){0,19}$/.test(opt.states)||
  typeof opt.asOf!=='string'||
  !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(opt.asOf)||
  (opt.receipt!==null&&!RECEIPT.test(opt.receipt)))
  throw new TypeError('Exactly named local ZIP, valid date and filters required');
 let receipt=null;
 if(opt.receipt!==null){
  const bytes=localBytes(opt.receipt,16384);
  receipt=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }
 const report=await inspectOfflineCbp23Custody({
  archiveBytes:localBytes(ZIP,CBP23_ZIP_MAX_BYTES),
  asOf:opt.asOf,codes:opt.codes.split(','),
  states:opt.states===''?[]:opt.states.split(','),
  receipt,
 });
 process.stdout.write(renderOfflineCbp23Custody(report));
}
main().catch(error=>{
 console.error('Offline Census original-byte custody stopped: '+
  (error instanceof TypeError||error instanceof SyntaxError?error.message:
   'Unable to validate local source bytes'));
 console.error('No Census download, source approval, D1 write, AI or Cloudflare deploy.');
 console.error(HELP);
 process.exitCode=1;
});
