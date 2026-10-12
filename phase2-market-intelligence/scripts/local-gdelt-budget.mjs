// Independent local GDELT query budget. Reserve BEFORE network traffic.
// Cannot enforce Cloudflare billing; limits this local CLI to 2 API calls/day.
import {lstatSync,readFileSync,writeFileSync,renameSync,unlinkSync,
  mkdirSync,rmdirSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {GDELT_DISCOVERY_CAPS} from '../shared/gdeltDiscovery.js';

const V='chmi-local-gdelt-budget-v1';
export const LOCAL_GDELT_BUDGET_FILE='chuck-gdelt-budget.json';
function readLedger(path){
 try{
  const stat=lstatSync(path);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>1024)
   throw new TypeError('Unsafe local provider budget file');
  const doc=JSON.parse(readFileSync(path,'utf8'));
  if(!doc||doc.version!==V||typeof doc.dayUtc!=='string'||
    !/^\d{4}-\d{2}-\d{2}$/.test(doc.dayUtc)||
    !Number.isInteger(doc.used)||doc.used<0||
    doc.used>GDELT_DISCOVERY_CAPS.maxLocalRequestsPerUtcDay)
   throw new TypeError('Unrecognized provider budget state');
  return doc;
 }catch(e){
  if(e.code==='ENOENT')return null;
  throw new TypeError('Provider budget cannot be trusted: '+e.message);
 }
}
export function reserveOnePublicSearch(path=LOCAL_GDELT_BUDGET_FILE,{nowUtc}={}){
 if(typeof path!=='string'||path.length>1024||
  basename(path)!==LOCAL_GDELT_BUDGET_FILE)
  throw new TypeError('Use the dedicated provider budget filename');
 if(typeof nowUtc!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(nowUtc)||
  !Number.isFinite(Date.parse(nowUtc)))
  throw new TypeError('UTC clock required to reserve API quota');
 const day=nowUtc.slice(0,10),lock=path+'.lock';
 try{mkdirSync(lock,{mode:0o700});}
 catch{throw new TypeError('Another discovery run holds the local budget lock');}
 const temp=join(dirname(path),'.'+basename(path)+'.'+process.pid+'.tmp');
 let tempCreated=false;
 try{
  const old=readLedger(path);
  if(old&&old.dayUtc>day)throw new TypeError('Provider budget clock moved backwards');
  const used=old?.dayUtc===day?old.used:0;
  if(used>=GDELT_DISCOVERY_CAPS.maxLocalRequestsPerUtcDay)
   throw new TypeError('Local two-requests-per-day GDELT limit reached');
  const next={version:V,dayUtc:day,used:used+1};
  writeFileSync(temp,JSON.stringify(next,null,2)+'\n',{
   encoding:'utf8',flag:'wx',mode:0o600,
  });
  tempCreated=true;
  renameSync(temp,path);
  return Object.freeze({dayUtc:day,used:next.used,
   dailyLimit:GDELT_DISCOVERY_CAPS.maxLocalRequestsPerUtcDay});
 }finally{
  if(tempCreated){try{unlinkSync(temp);}catch(e){if(e.code!=='ENOENT')throw e;}}
  rmdirSync(lock);
 }
}


/** Read-only local status. Never creates, changes or reserves a request. */
export function inspectLocalPublicSearchBudget(
 path=LOCAL_GDELT_BUDGET_FILE,{nowUtc}={}
){
 if(typeof path!=='string'||path.length>1024||
  basename(path)!==LOCAL_GDELT_BUDGET_FILE)
  throw new TypeError('Use the dedicated provider budget filename');
 if(typeof nowUtc!=='string'||
  !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(nowUtc)||
  !Number.isFinite(Date.parse(nowUtc)))
  throw new TypeError('Explicit UTC clock required for local budget inspection');
 const prior=readLedger(path);
 const day=nowUtc.slice(0,10);
 const used=prior?.dayUtc===day?prior.used:0;
 return Object.freeze({
  ledgerPresent:prior!==null,lastLedgerDay:prior?.dayUtc??null,
  lastLedgerUsed:prior?.used??null,dayUtc:day,usedToday:used,
  remainingToday:GDELT_DISCOVERY_CAPS.maxLocalRequestsPerUtcDay-used,
  dailyLimit:GDELT_DISCOVERY_CAPS.maxLocalRequestsPerUtcDay,
  networkRequests:0,localWrites:0,
 });
}
