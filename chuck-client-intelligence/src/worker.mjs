/**
 * Source-managed entrypoint for the EXISTING named chuck-client-intelligence
 * Worker. No public route is configured: reachable only by service binding.
 * No R2, D1, Slack credentials, AI bindings, or outbound requests.
 */
import {processMeeting} from './intelligence/index.mjs';
const MAX_BODY=2_500_000;
function json(body,status=200){return new Response(JSON.stringify(body),{
  status,headers:{'content-type':'application/json; charset=utf-8',
    'cache-control':'no-store'}
});}
export default {
  async fetch(request){
    const url=new URL(request.url);
    if(url.pathname!=='/internal/v1/intelligence/process')return json({ok:false,error:'NOT_FOUND'},404);
    if(request.method!=='POST')return json({ok:false,error:'METHOD_NOT_ALLOWED'},405);
    const length=Number(request.headers.get('content-length')||0);
    if(length>MAX_BODY)return json({ok:false,error:'INPUT_TOO_LARGE'},413);
    let body;
    try{
      const raw=await request.text();
      if(raw.length>MAX_BODY)return json({ok:false,error:'INPUT_TOO_LARGE'},413);
      body=JSON.parse(raw);
    }catch{return json({ok:false,error:'INVALID_INPUT'},400);}
    try{
      // Critical: ignore any input.options, caller-provided allowlist, registry,
      // processing timestamp, or requested output visibility. Current
      // production behavior is strictly the approved Bremer default.
      return json({ok:true,intelligence:processMeeting(body?.input)});
    }catch{
      // Do not put meeting data or arbitrary errors into logs/HTTP errors.
      return json({ok:false,error:'INTELLIGENCE_PROCESSING_REJECTED'},422);
    }
  }
};
