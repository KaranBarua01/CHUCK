// Chuck Phase 2 Build 06B.3B: OFFLINE exact-origin Request construction
// and structural inspection. Request construction does NOT contact a host.
// No running Worker imports this module, and it cannot approve a pilot.
const SOURCE_ID='source_fed_board_press';
const EXACT_FEED='https://www.federalreserve.gov/feeds/press_all.xml';
const ACCEPT='application/rss+xml, application/xml;q=0.9, text/xml;q=0.8';

export const OFFLINE_EGRESS_CONTRACT=Object.freeze({
  mode:'source_only_does_not_authorize_io',
  sourceId:SOURCE_ID,
  exactUrl:EXACT_FEED,
  method:'GET',
  redirect:'manual',
  credentials:'omit',
  cache:'no-store',
  maxRedirects:0,
  maxRetries:0,
  maxBodyBytes:65536,
  requiresRealRequestAbort:true,
  pendingSource:true,
});

/**
 * Creates a Request object from a literal URL, never from a browser URL,
 * third-party feed item, redirected response, or incoming Request.
 * A caller supplies a real AbortSignal; a future network handler must
 * separately enforce and test the deadline and enforce egress itself.
 * This factory is not connected to any Worker and performs ZERO I/O.
 */
export function makeOfflineFedRequestSample({signal}={}){
  if(typeof AbortSignal==='undefined'||!(signal instanceof AbortSignal))
    throw new TypeError('An explicit external AbortSignal is required');
  if(signal.aborted)
    throw new TypeError('Already aborted signal is not a valid sample');
  return new Request(EXACT_FEED,{
    method:'GET',
    redirect:'manual',
    credentials:'omit',
    cache:'no-store',
    headers:new Headers({'Accept':ACCEPT}),
    signal,
  });
}

/**
 * Reviews the shape of a locally made Request without sending it.
 * A true result proves only a deterministic *shape*, not Cloudflare
 * DNS routing, TLS, cache isolation, publisher permission or cost caps.
 */
export function inspectOfflineFedRequestShape(request){
  const blockers=[];
  if(typeof Request==='undefined'||!(request instanceof Request)){
    blockers.push('not_a_request_object');
  }else{
    if(request.url!==EXACT_FEED)blockers.push('target_must_be_literal_exact_feed');
    if(request.method!=='GET'||request.body!==null)
      blockers.push('get_without_body_only');
    if(request.redirect!=='manual')blockers.push('redirects_must_not_follow');
    if(request.credentials!=='omit')blockers.push('credentials_must_be_omitted');
    if(request.cache!=='no-store')blockers.push('request_cache_must_be_disabled');
    const headers=[...request.headers.entries()];
    if(headers.length!==1||headers[0][0]!=='accept'||headers[0][1]!==ACCEPT)
      blockers.push('headers_must_contain_only_static_accept');
    if(typeof AbortSignal==='undefined'||!(request.signal instanceof AbortSignal)||
       request.signal.aborted)blockers.push('unusable_or_aborted_request_signal');
  }
  return Object.freeze({
    mode:'offline_egress_shape_inspection_only',
    sourceId:SOURCE_ID,
    matchesStaticShape:blockers.length===0,
    blockers:Object.freeze(blockers),
    actualDnsVerified:false,
    connectionPinned:false,
    publisherPermissionVerified:false,
    serverSideUsageReserved:false,
    canExecute:false,
    canCollectNow:false,
    networkRequests:0,
    remoteD1Writes:0,
  });
}
