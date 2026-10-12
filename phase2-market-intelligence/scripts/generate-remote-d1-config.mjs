// One-shot LOCAL config writer. Never creates Cloudflare resources.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {constructRemoteD1ProbeConfig} from '../shared/remoteD1ProofGate.js';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const CONFIG=path.join(ROOT,'tests','fixtures','wrangler.remote-d1-generated.jsonc');
const work=name=>JSON.parse(fs.readFileSync(path.join(ROOT,name),'utf8'));
const baseline=[
  work('chph2-mi-api/wrangler.jsonc'),
  work('chph2-mi-collector/wrangler.jsonc'),
  work('chph2-mi-analyst/wrangler.jsonc'),
];
const cfg=constructRemoteD1ProbeConfig({
  accountId:process.env.CLOUDFLARE_ACCOUNT_ID,
  expectedAccountId:process.env.CHUCK_EXPECTED_CLOUDFLARE_ACCOUNT_ID,
  databaseName:process.env.CHUCK_PROBE_DB_NAME,
  databaseId:process.env.CHUCK_PROBE_DB_ID,
  productionWorkerConfigs:baseline,
  confirmation:process.env.CHUCK_REMOTE_TEST_CONFIRM,
});
fs.writeFileSync(CONFIG,JSON.stringify(cfg,null,2)+'\n',
  {encoding:'utf8',mode:0o600,flag:'wx'});
console.log('PASS: generated restricted local Worker config for one nonproduction remote D1.');
console.log('No Cloudflare resource or production data was touched.');
