/**
 * One-shot read-only CHUCK/LYNX SAGI sort probe.
 * The upstream Worker validates both descending call-date pages.
 * Print only safe counts, no contact details or provider call rows.
 */
const url='https://lynx.injindiaops.workers.dev/api/sagi/diagnostics';
try{
 const r=await fetch(url,{method:'GET',redirect:'manual',
  headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(90000)});
 console.log('SAGI_SORT_PROBE_HTTP='+r.status);
 const j=await r.json();
 if(r.status!==200||j?.ok!==true||j.schema!=='SAGI_PROBE/v1'){
  const reason=typeof j?.reason==='string'&&/^SAGI_[A-Z0-9_]+$/.test(j.reason)
   ?j.reason:'UNAVAILABLE';
  console.log('SAGI_SORT_PROBE_RESULT=FAILED');
  console.log('SAGI_SORT_PROBE_REASON='+reason);
  process.exitCode=1;
 }else{
  console.log('SAGI_SORT_PROBE_RESULT='+(
   j.requestedPageSize>=50&&j.invalidOnPage===0&&j.callsOnPage>0?'PASS':'NOT_VERIFIED'
  ));
  console.log('SAGI_SORT_PROBE_EFFECTIVE_PAGE_SIZE='+Number(j.requestedPageSize||0));
  console.log('SAGI_SORT_PROBE_CALLS_ON_FIRST_PAGE='+Number(j.callsOnPage||0));
  console.log('SAGI_SORT_PROBE_PROVIDER_TOTAL='+Number(j.providerTotal||0));
  if(j.requestedPageSize<50||j.callsOnPage<1||j.invalidOnPage!==0)process.exitCode=1;
 }
}catch{
 console.error('SAGI_SORT_PROBE_RESULT=NETWORK_ERROR');
 process.exitCode=1;
}
