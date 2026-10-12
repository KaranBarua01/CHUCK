// LOCAL D1 Worker-binding proof ONLY. This is NOT a deployable collector.
// All endpoints are inaccessible without the dedicated Wrangler local
// fixture config and exact loopback URL. No fetch from this Worker.
// Neither this Worker nor its config is used by the real Collector.
import {planOfflinePilotReservation} from '../../shared/offlinePilotQuota.js';

const ALPHA='source_test_worker_alpha',BETA='source_test_worker_beta';
const KNOWN=new Set([ALPHA,BETA]);
const AT='2026-10-09T10:00:00Z';
const response=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const boundedJSON=async request=>{
  if(request.headers.get('content-type')!=='application/json')throw new TypeError('json_required');
  const length=Number(request.headers.get('content-length'));
  if(!Number.isFinite(length)||length>1024)throw new TypeError('body_too_large');
  const body=await request.json();
  if(!body||typeof body!=='object'||Array.isArray(body)||
     Object.keys(body).length!==3 ||
     !['sourceId','reservationId','atUtc'].every(k=>Object.hasOwn(body,k)))
    throw new TypeError('invalid_fixture_request');
  return body;
};
function fictionalSource(db,id){
  const host=id===ALPHA?'alpha.example.org':'beta.example.org';
  const url='https://'+host+'/feed.xml';
  return [
    db.prepare(
      'INSERT INTO chmi_sources '+
      '(source_id,organization,hostname,source_class,allowed_methods_json,seed_url,'+
      'enabled,review_status,approved_by,reviewed_at,crawl_min_interval_s,max_pages_per_day) '+
      'VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id,'Fictional Local D1 Quota Source',host,'official_statistics',
        '["rss"]',url,1,'approved','fixture-only-operator',AT,3600,2),
    db.prepare(
      'INSERT INTO chmi_source_review_policies '+
      '(source_id,review_status,endpoint_url,method,terms_reference_url,'+
      'robots_reference_url,rights_reference_url,terms_reviewed_at,robots_reviewed_at,'+
      'rights_reviewed_at,rights_basis,reviewed_by,reviewed_at,review_expires_at,'+
      'max_pages_per_day,min_interval_seconds,max_response_bytes,redirect_limit) '+
      'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id,'approved',url,'rss','https://'+host+'/terms',
        'https://'+host+'/robots.txt','https://'+host+'/license',
        AT,AT,AT,'open_data_license','fixture-only-operator',AT,
        '2026-11-01T00:00:00Z',2,3600,65536,0),
  ];
}
async function usage(db){
  const statements=[
    'SELECT COALESCE(SUM(attempts),0) AS n FROM chmi_pilot_request_global',
    'SELECT COALESCE(SUM(attempts),0) AS n FROM chmi_pilot_request_source',
    'SELECT COUNT(*) AS n FROM chmi_pilot_request_reservations',
    'SELECT COUNT(*) AS n FROM chmi_pilot_source_clock',
  ].map(sql=>db.prepare(sql));
  const result=await db.batch(statements);
  return {global:result[0].results[0].n,source:result[1].results[0].n,
    reservations:result[2].results[0].n,clocks:result[3].results[0].n};
}
export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.port!=='8789'||
       env.CHUCK_PROBE_GATE!=='fixture_runner_local_only'||
       env.PHASE2_CRAWLER_ENABLED!=='false'||
       !env.MI_DB||typeof env.MI_DB.batch!=='function')
      return new Response('Not Found',{status:404});

    if(url.pathname==='/fixture/health'&&request.method==='GET')
      return response({mode:'offline_d1_worker_fixture',networkRequests:0});
    if(url.pathname==='/fixture/status'&&request.method==='GET')
      return response({mode:'offline_d1_worker_fixture',...(await usage(env.MI_DB))});
    if(url.pathname==='/fixture/seed'&&request.method==='POST'){
      try{
        await env.MI_DB.batch([...fictionalSource(env.MI_DB,ALPHA),
          ...fictionalSource(env.MI_DB,BETA)]);
        return response({ok:true,seeded:2});
      }catch{return response({ok:false,reason:'fixture_seed_rejected'},409);}
    }
    if(url.pathname==='/fixture/reserve'&&request.method==='POST'){
      let input,plan;
      try{
        input=await boundedJSON(request);
        if(!KNOWN.has(input.sourceId))return response({ok:false,reason:'fictional_source_only'},400);
        plan=planOfflinePilotReservation(input);
      }catch{return response({ok:false,reason:'invalid_fixture_plan'},400);}
      try{
        await env.MI_DB.batch(plan.statements.map(({sql,bindings})=>
          env.MI_DB.prepare(sql).bind(...bindings)));
        return response({ok:true,state:'reserved'});
      }catch{
        return response({ok:false,reason:'quota_or_uniqueness_rejected'},409);
      }
    }
    if(url.pathname==='/fixture/revoke'&&request.method==='POST'){
      try{
        const result=await env.MI_DB.batch([
          env.MI_DB.prepare("UPDATE chmi_sources SET enabled=0,review_status='revoked' WHERE source_id=?").bind(BETA),
          env.MI_DB.prepare("UPDATE chmi_source_review_policies SET review_status='revoked' WHERE source_id=?").bind(BETA),
        ]);
        if(result.length!==2)return response({ok:false},409);
        return response({ok:true,sourceId:BETA});
      }catch{return response({ok:false,reason:'revoke_rejected'},409);}
    }
    return new Response('Not Found',{status:404});
  },
};
