// Chuck Phase 2 Build 06B.3D: pure nonproduction REMOTE D1 configuration gate.
// NO Cloudflare calls, Worker deployments, publisher requests or D1 writes.
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ACCOUNT=/^[a-f0-9]{32}$/;
const NAME=/^chmi-ph2-remote-proof-20[0-9]{6}-[a-f0-9]{6}$/;
const CONFIRM='I_APPROVE_ONE_REMOTE_D1_PROBE';
const PROD_NAME='chph2-mi-db';
const PROD_ID='0dd4c6e7-98e7-4427-96b4-6e50ccc66618';

function invalid(label){throw new TypeError('Remote D1 probe blocked: '+label);}
function knownProductionDatabases(configs){
  if(!Array.isArray(configs)||configs.length!==3)invalid('missing_worker_baselines');
  const ids=new Set();
  for(const cfg of configs){
    if(!cfg||typeof cfg!=='object'||!Array.isArray(cfg.d1_databases)||
       cfg.d1_databases.length!==1)invalid('unexpected_worker_database_binding');
    const db=cfg.d1_databases[0];
    if(db.binding!=='MI_DB'||db.database_name!==PROD_NAME||
       db.database_id!==PROD_ID||!ID.test(db.database_id))
      invalid('production_database_baseline_mismatch');
    ids.add(db.database_id);
  }
  return ids;
}
/**
 * This constructs an *inert* Wrangler config, not a deploy command.
 * The test Worker stays on 127.0.0.1. remote:true forwards its D1
 * binding operations to one independently provisioned test database.
 * Never set --local on the future dev command: it disables remote bindings.
 */
export function constructRemoteD1ProbeConfig({
  accountId,expectedAccountId,databaseName,databaseId,
  productionWorkerConfigs,confirmation,
}={}){
  const forbidden=knownProductionDatabases(productionWorkerConfigs);
  if(typeof accountId!=='string'||!ACCOUNT.test(accountId)||
     accountId==='0'.repeat(32)||expectedAccountId!==accountId)
    invalid('cloudflare_account_not_explicitly_verified');
  if(confirmation!==CONFIRM)invalid('missing_explicit_remote_probe_confirmation');
  if(typeof databaseName!=='string'||!NAME.test(databaseName)||
     databaseName.includes('prod')||databaseName===PROD_NAME)
    invalid('nonproduction_database_name_required');
  if(typeof databaseId!=='string'||!ID.test(databaseId)||
     databaseId==='00000000-0000-4000-8000-000000000009'||
     forbidden.has(databaseId)||databaseId===PROD_ID)
    invalid('database_id_not_proven_isolated');
  return Object.freeze({
    name:'chmi-ph2-d1-proof-local-runner',
    main:'../worker/localD1QuotaProof.js',
    compatibility_date:'2026-10-01',
    account_id:accountId,
    workers_dev:false,
    preview_urls:false,
    vars:Object.freeze({
      CHUCK_PROBE_GATE:'fixture_runner_local_only',
      PHASE2_CRAWLER_ENABLED:'false',
    }),
    d1_databases:Object.freeze([Object.freeze({
      binding:'MI_DB',
      database_name:databaseName,
      database_id:databaseId,
      remote:true,
    })]),
  });
}
export const REMOTE_D1_PROOF_RULES=Object.freeze({
  confirmation:CONFIRM,
  namePattern:NAME.source,
  productionDatabaseName:PROD_NAME,
  workerRunsOnLoopbackOnly:true,
  workerDeploymentPermitted:false,
  sourceFetchPermitted:false,
  remoteD1WritesRequireOperatorLaunch:true,
  callerMustVerifyFreshDatabase:true,
  remoteD1RunCompleted:false,
  cloudflareCostCapEnforced:false,
});
