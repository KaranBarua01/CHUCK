/**
 * SAGI-01 optional live Bremer probe.
 * Reads only the first two calls; never prints credentials, names, contacts,
 * recordings, notes or raw source JSON.
 */
import {fetchSagiCallPage,summarizeSagiCallPage} from '../src/features/sagi/callsClient.js';
const key=process.env.SAGI_BREMER_API_KEY;
if(!key){
  console.error('BLOCKED: SAGI_BREMER_API_KEY is not configured for this job.');
  process.exitCode=2;
}else{
  try{
    const result=await fetchSagiCallPage({apiKey:key,page:1,pageSize:2,timeoutMs:12000});
    const summary=summarizeSagiCallPage(result,'SAGI_Bremer');
    console.log('SAGI-01 BREMER RESULT (SAFE AGGREGATE ONLY)');
    console.log(JSON.stringify(summary));
    if(summary.invalidOnPage>0){
      console.error('SAGI-01: unexpected record schema; manual verification required.');
      process.exitCode=1;
    }
  }catch(error){
    console.error('SAGI-01 Bremer API probe failed:',error instanceof Error?error.message:'UNKNOWN');
    process.exitCode=1;
  }
}
