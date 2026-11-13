// Read-only observation: only count outbound SAGI_Bremer rows in the LYNX
// CHUCK-D1 aggregate gateway. No API keys, record-level data, or writes.
const url='https://lynx.injindiaops.workers.dev/api/sagi/aggregates?from=2026-10-13&to=2026-11-13';
// Recheck after verified first-page D1 writer completion.
let last='UNAVAILABLE';
for(let n=0;n<1;n++){
 try{
  const r=await fetch(url,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(10000)});
  if(r.status===200){
   const j=await r.json();
   if(j?.schema==='SAGI_CALLING_AGGREGATES/v1'&&j.ok===true&&Array.isArray(j.rows)){
    const count=j.rows.filter(x=>x.w==='SAGI_Bremer').reduce((s,x)=>s+(Number(x.n)||0),0);
    console.log('SAGI_READ_D1_OUTBOUND_BREMER='+count);
    if(count>0){
     console.log('SAGI_FIRST_PAGE_STORED_OBSERVED=TRUE');
     process.exit(0);
    }
    last='NO_OUTBOUND_BREMER_IN_WINDOW';
   }else last='INVALID_SCHEMA';
  }else last='HTTP_'+r.status;
 }catch{last='NETWORK_ERROR'}
 if(n<0)await new Promise(resolve=>setTimeout(resolve,15000));
}
console.error('SAGI_FIRST_PAGE_STORED_OBSERVED=NOT_YET_CONFIRMED');
console.error('SAGI_READ_CHECK='+last);
process.exitCode=1;
