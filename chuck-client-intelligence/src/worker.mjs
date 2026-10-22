/**
 * Source-managed entrypoint for the EXISTING named chuck-client-intelligence
 * Worker. No public route is configured: reachable only by service binding.
 * No R2, D1, Slack credentials, AI bindings, or outbound requests.
 */
import {processMeeting} from './intelligence/index.mjs';
import {buildConnectedGraph} from './connected/graph.mjs';
import {mergeConnectedGraphs} from './connected/merge.mjs';
import {buildStrategicAssessments} from './strategy/assessments.mjs';
const MAX_BODY=2_500_000;
function json(body,status=200){return new Response(JSON.stringify(body),{
  status,headers:{'content-type':'application/json; charset=utf-8',
    'cache-control':'no-store'}
});}
export default {
  async fetch(request){
    const url=new URL(request.url);
    const paths=new Set(['/internal/v1/intelligence/process',
 '/internal/v1/connected/graph','/internal/v1/connected/merge',
 '/internal/v1/strategy/assess']);
    if(!paths.has(url.pathname))return json({ok:false,error:'NOT_FOUND'},404);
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
      if(url.pathname==='/internal/v1/connected/graph'){
        // Never accept request-provided registry/aliases, client scope, or policy.
        // Data Engine owns authorization; this private Worker only validates
        // and transforms Bremer-scoped Layer 2 documents.
        return json({ok:true,graph:await buildConnectedGraph(body?.documents)});
      }
      if(url.pathname==='/internal/v1/connected/merge')
        return json({ok:true,graph:await mergeConnectedGraphs(body?.graphs)});
      if(url.pathname==='/internal/v1/strategy/assess'){
        // SI-503: the caller cannot override the rulebook, identity policy,
        // review state, timestamps, or source authorization.
        return json({ok:true,assessments:await buildStrategicAssessments(body?.graph)});
      }
      return json({ok:true,intelligence:processMeeting(body?.input)});
    }catch{
      // Do not put meeting data or arbitrary errors into logs/HTTP errors.
      return json({ok:false,error:'INTELLIGENCE_PROCESSING_REJECTED'},422);
    }
  }
};
