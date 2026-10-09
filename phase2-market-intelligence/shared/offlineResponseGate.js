// Chuck Phase 2 Build 06B.1: bounded response inspection, OFFLINE only.
// Accepts an already-supplied Response-shaped fixture; NEVER issues outbound HTTP requests.
// Not connected to the Collector or a live request, D1, or AI.
export const RESPONSE_PILOT_CAPS=Object.freeze({
  maxDecodedBytes:65536,maxChunks:64,timeoutMs:4000,
  redirects:0,retries:0,
});
const XML_TYPES=new Set(['application/rss+xml','application/xml','text/xml']);
export class ResponseGateError extends Error {
  constructor(code){super('Offline pilot response refused: '+code);this.name='ResponseGateError';this.code=code;}
}
function blocked(code){throw new ResponseGateError(code);}
function acceptableHeaders(headers){
  if(!headers||typeof headers.get!=='function')blocked('missing_response_headers');
  const type=headers.get('content-type');
  if(typeof type!=='string')blocked('unsupported_content_type');
  const parts=type.toLowerCase().split(';').map(x=>x.trim());
  if(!XML_TYPES.has(parts[0]) ||
     parts.slice(1).some(x=>x!=='charset=utf-8'&&x!=='charset="utf-8"'))
    blocked('unsupported_content_type');
  const encoding=headers.get('content-encoding');
  if(encoding!==null&&encoding.toLowerCase().trim()!=='identity')
    blocked('compressed_response_not_approved');
  if(headers.get('location')!==null)blocked('redirect_location_not_approved');
  const length=headers.get('content-length');
  if(length===null)return null;
  if(!/^(0|[1-9]\d*)$/.test(length)||!Number.isSafeInteger(Number(length))||
     Number(length)<1||Number(length)>RESPONSE_PILOT_CAPS.maxDecodedBytes)
    blocked('declared_response_too_large_or_invalid');
  return Number(length);
}
function cancelResponseBody(body){
  try{
    if(body&&typeof body.cancel==='function'){
      const result=body.cancel();
      if(result&&typeof result.catch==='function')result.catch(()=>{});
    }
  }catch{/* Best-effort resource cleanup; never override the safety failure. */}
}
/**
 * Reads a pre-supplied stream, stopping after a TOTAL deadline. A real
 * network adapter must separately use AbortController to cancel the
 * underlying request; this reader is not a network timeout by itself.
 */
export async function readBoundedOfflinePilotResponse(response,{expectedUrl,timeoutMs=4000}={}){
  if(typeof expectedUrl!=='string'||expectedUrl.length>2048||
     !expectedUrl.startsWith('https://')||
     !Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>RESPONSE_PILOT_CAPS.timeoutMs)
    blocked('invalid_offline_reader_policy');
  if(!response||typeof response!=='object')blocked('missing_response');
  if(response.status!==200||response.redirected!==false||
     response.url!==expectedUrl){
    cancelResponseBody(response.body);
    blocked('redirect_error_or_unexpected_response_url');
  }
  let declared;
  try{declared=acceptableHeaders(response.headers);}
  catch(e){cancelResponseBody(response.body);throw e;}
  if(!response.body||typeof response.body.getReader!=='function')
    blocked('missing_streaming_body');

  const reader=response.body.getReader();
  const chunks=[];
  let total=0,count=0,done=false,timeoutHandle;
  const timeout=new Promise((_,reject)=>{
    timeoutHandle=setTimeout(()=>reject(new ResponseGateError('total_response_deadline_exceeded')),timeoutMs);
  });
  try{
    for(;;){
      const part=await Promise.race([reader.read(),timeout]);
      if(!part||typeof part!=='object')blocked('invalid_stream_frame');
      if(part.done){done=true;break;}
      if(!(part.value instanceof Uint8Array))blocked('non_binary_stream_chunk');
      count++;
      total+=part.value.byteLength;
      if(count>RESPONSE_PILOT_CAPS.maxChunks)blocked('too_many_response_chunks');
      if(total>RESPONSE_PILOT_CAPS.maxDecodedBytes)blocked('decoded_response_too_large');
      if(declared!==null&&total>declared)blocked('actual_response_exceeds_declared_length');
      chunks.push(new Uint8Array(part.value));
    }
    if(total<1)blocked('empty_response');
    if(declared!==null&&total!==declared)blocked('response_length_mismatch');
    return Object.freeze({
      mode:'offline_pre_supplied_response_only',
      bytesRead:total,chunkCount:count,
      chunks:Object.freeze(chunks),
      sourceResponseUrl:expectedUrl,
      networkRequests:0,cloudflareWrites:0,
      executable:false,collectionEnabled:false,
    });
  }catch(err){
    // On deadline, an ongoing reader.read() can still be pending. Cancel
    // asynchronously and do not wait for a malicious or stalled stream.
    try{
      const result=reader.cancel();
      if(result&&typeof result.catch==='function')result.catch(()=>{});
    }catch{/* ignored */}
    throw err instanceof ResponseGateError?err:
      new ResponseGateError('stream_processing_failed');
  }finally{
    clearTimeout(timeoutHandle);
    if(done)try{reader.releaseLock();}catch{/* ignored */}
  }
}
