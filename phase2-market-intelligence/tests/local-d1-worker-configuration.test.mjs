import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const config=JSON.parse(read('./fixtures/wrangler.local-d1-proof.jsonc'));
const prod=JSON.parse(read('../chph2-mi-collector/wrangler.jsonc'));
const main=read('./worker/localD1QuotaProof.js');
const ci=read('../../.github/workflows/phase2-collection-validate.yml');

test('the local Worker quota proof config has a different fictional D1 ID and no remote binding',()=>{
 assert.equal(config.name,'chmi-fixture-quota-proof-local');
 assert.equal(config.main,'../worker/localD1QuotaProof.js');
 assert.equal(config.d1_databases.length,1);
 assert.equal(config.d1_databases[0].binding,'MI_DB');
 assert.equal(config.d1_databases[0].database_name,config.name);
 assert.equal(config.d1_databases[0].database_id,'00000000-0000-4000-8000-000000000009');
 assert.equal(config.d1_databases[0].remote,false);
 assert.notEqual(config.d1_databases[0].database_id,prod.d1_databases[0].database_id);
 assert.notEqual(config.name,prod.name);
 assert.equal(config.workers_dev,false);
 assert.equal(config.preview_urls,false);
 assert.equal(config.vars.CHUCK_PROBE_GATE,'fixture_runner_local_only');
 assert.equal(config.vars.PHASE2_CRAWLER_ENABLED,'false');
});

test('local quota Worker is not in the production Collector and never makes network requests',()=>{
 const collector=read('../chph2-mi-collector/src/index.js');
 assert.doesNotMatch(collector,/localD1QuotaProof|CHUCK_PROBE_GATE/);
 assert.ok(collector.includes('status: 404'));
 assert.doesNotMatch(main,/\bfetch\s*\(\s*['"\x60]|await\s+fetch\s*\(/);
 assert.doesNotMatch(main,/scheduled\s*\(/);
 assert.doesNotMatch(main,/source_fed_board_press/);
 assert.match(main,/127\.0\.0\.1/);
 assert.match(main,/fixture_runner_local_only/);
 assert.match(main,/planOfflinePilotReservation/);
 assert.match(main,/\.batch\(/);
});

test('CI tests loopback runtime only and never issues remote D1 commands or Worker deploys',()=>{
 assert.match(ci,/Verify local Worker D1 transactional batch in isolated Wrangler dev/);
 assert.match(ci,/wrangler@4\.68\.0 dev/);
 assert.match(ci,/--local/);
 assert.match(ci,/--ip 127\.0\.0\.1/);
 assert.match(ci,/local-d1-worker-proof\.mjs/);
 assert.doesNotMatch(ci,/d1 execute[^\n]*--remote/);
 assert.doesNotMatch(ci,/wrangler@4\.68\.0 deploy(?:\s|\\\n)+(?!.*--dry-run)/);
});
