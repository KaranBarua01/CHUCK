/**
 * Read-only verification that the 500-call accelerated backfill reaches the
 * existing LYNX -> CHUCK -> D1 aggregate gateway. Logs only safe counts.
 * Never print raw API records, call IDs, SDR labels or client details.
 */
const url='https://lynx.injindiaops.workers.dev/api/sagi/aggregates?from=2026-10-14&to=2026-11-13';
let latest='UNAVAILABLE';
for(let i=0;i<75;i++){
 try{
  const response=await fetch(url,{method:'GET',
   headers:{'Cache-Control':'no-cache'},redirect:'manual',
   signal:AbortSignal.timeout(12000)});
  if(response.status===200){
   const data=await response.json();
   if(data?.ok===true&&data.schema==='SAGI_CALLING_AGGREGATES/v1'&&Array.isArray(data.rows)){
    const bremer=data.rows.filter(x=>x.w==='SAGI_Bremer')
     .reduce((sum,row)=>sum+(Number(row.n)||0),0);
    const workspaces=new Set(data.rows.filter(x=>(Number(x.n)||0)>0).map(x=>x.w)).size;
    latest='OK';
    if(i%6===0||bremer>1)
     console.log('SAGI_D1_SAFE_SNAPSHOT='+JSON.stringify({
      bremerOutboundInWindow:bremer,workspacesWithOutboundInWindow:workspaces,
      truncated:Boolean(data.truncated)
     }));
    if(bremer>1||workspaces>1){
     console.log('SAGI_ACCELERATED_D1_READ=VERIFIED');
     process.exit(0);
    }
   }else latest='INVALID_SCHEMA';
  }else latest='HTTP_'+response.status;
 }catch{latest='NETWORK_ERROR'}
 if(i<74)await new Promise(resolve=>setTimeout(resolve,12000));
}
console.log('SAGI_ACCELERATED_D1_READ=NOT_YET_OBSERVED');
console.log('SAGI_D1_GATEWAY_STATUS='+latest);
process.exitCode=1;

// Follow-up read snapshot after first verified 500-row Bremer D1 import.
