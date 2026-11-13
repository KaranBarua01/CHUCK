/**
 * Read-only SAGI backfill API suitability probe. No raw records, API keys,
 * SDR labels, IDs, prospect contact fields or workspace provider IDs printed.
 * Uses a GitHub Actions secret only if configured.
 */
import {fetchSagiCallPage} from '../../src/features/sagi/callsClient.js';
const key=process.env.SAGI_BREMER_API_KEY;
const fail=code=>{throw Error(code)};
const sizes=[999,500,250,100,50];
if(typeof key!=='string'||key.length<12){
 console.log('SAGI_SORT_PROBE_RESULT=REPO_API_KEY_UNAVAILABLE');
 process.exit(0);
}
for(const size of sizes){
 try{
  const get=page=>fetchSagiCallPage({apiKey:key,page,pageSize:size,
   sortBy:'call_date',sortOrder:'desc',maxResponseBytes:2097152,timeoutMs:20000});
  const one=await get(1);
  if(one.invalidRecords||one.perPage!==size||
   one.calls.length!==Math.min(size,one.total))fail('SAGI_BAD_SORT_PAGE');
  if(!one.calls.every((x,i,a)=>i===0||a[i-1].callDate>=x.callDate))
   fail('SAGI_SORT_NOT_HONORED');
  if(one.total>size){
   const two=await get(2);
   if(two.invalidRecords||two.perPage!==size||
    two.calls.length!==Math.min(size,one.total-size))fail('SAGI_BAD_SORT_PAGE');
   if(!two.calls.every((x,i,a)=>i===0||a[i-1].callDate>=x.callDate))
    fail('SAGI_SORT_NOT_HONORED');
   if(one.calls.at(-1)?.callDate<two.calls[0]?.callDate)
    fail('SAGI_SORT_BOUNDARY_FAILED');
   if(new Set([...one.calls,...two.calls].map(x=>x.callId)).size!==
     one.calls.length+two.calls.length)fail('SAGI_DUPLICATE_ACROSS_PAGES');
  }
  console.log('SAGI_SORT_PROBE_RESULT=PASS');
  console.log('SAGI_SORT_PAGE_SIZE='+size);
  console.log('SAGI_SORT_FIRST_PAGE_CALLS='+one.calls.length);
  console.log('SAGI_PROVIDER_TOTAL='+one.total);
  console.log('SAGI_SORT_BOUNDARY_CHECK=PASS');
  process.exit(0);
 }catch(e){
  const code=e instanceof Error&&/^SAGI_[A-Z0-9_]+$/.test(e.message)
   ?e.message:'SAGI_SORT_PROBE_FAILED';
  console.log('SAGI_SORT_ATTEMPT_PAGE_SIZE='+size);
  console.log('SAGI_SORT_ATTEMPT_RESULT='+code);
  if(!['SAGI_RESPONSE_TOO_LARGE','SAGI_HTTP_500','SAGI_HTTP_413'].includes(code)){
   console.log('SAGI_SORT_PROBE_RESULT=FAIL');
   process.exit(1);
  }
 }
}
console.log('SAGI_SORT_PROBE_RESULT=NO_ACCEPTABLE_PAGE_SIZE');
process.exit(1);
