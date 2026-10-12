#!/usr/bin/env bash
# Never run automatically. Deletes ONLY the verified temporary probe D1.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(printenv CHUCK_REMOTE_CLEANUP_CONFIRM 2>/dev/null || true)" != 'DELETE_THIS_NONPRODUCTION_D1' ]
then
  echo 'Cleanup requires CHUCK_REMOTE_CLEANUP_CONFIRM=DELETE_THIS_NONPRODUCTION_D1' >&2
  exit 2
fi
# Both stored Wrangler OAuth and explicitly configured API tokens work.
# Unset any rejected CLOUDFLARE_API_TOKEN to use saved OAuth credentials.
for var in CLOUDFLARE_ACCOUNT_ID \
  CHUCK_EXPECTED_CLOUDFLARE_ACCOUNT_ID CHUCK_PROBE_DB_NAME \
  CHUCK_PROBE_DB_ID CHUCK_REMOTE_TEST_CONFIRM
do
  [ -n "$(printenv "$var" 2>/dev/null || true)" ] ||
    { echo "Missing environment: $var" >&2; exit 2; }
done

node --input-type=module <<'NODE'
import fs from 'node:fs';
import {constructRemoteD1ProbeConfig} from './shared/remoteD1ProofGate.js';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const baseline=['api','collector','analyst'].map(s=>
  read('chph2-mi-'+s+'/wrangler.jsonc'));
const config=constructRemoteD1ProbeConfig({
  accountId:process.env.CLOUDFLARE_ACCOUNT_ID,
  expectedAccountId:process.env.CHUCK_EXPECTED_CLOUDFLARE_ACCOUNT_ID,
  databaseName:process.env.CHUCK_PROBE_DB_NAME,
  databaseId:process.env.CHUCK_PROBE_DB_ID,
  productionWorkerConfigs:baseline,
  confirmation:process.env.CHUCK_REMOTE_TEST_CONFIRM,
});
if(!config.d1_databases[0].remote)throw Error('Not a remote test binding');
console.log('PASS nonproduction cleanup identity gate.');
NODE

scratch="$(mktemp)"
trap 'rm -f "$scratch"' EXIT
npx --yes wrangler@4.68.0 d1 list --json > "$scratch"
node --input-type=module - "$scratch" <<'NODE'
import fs from 'node:fs';
const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const rows=Array.isArray(data)?data:Array.isArray(data.result)?data.result:
  Array.isArray(data.databases)?data.databases:[];
const match=rows.filter(x=>x.name===process.env.CHUCK_PROBE_DB_NAME &&
  (x.uuid===process.env.CHUCK_PROBE_DB_ID ||
   x.id===process.env.CHUCK_PROBE_DB_ID));
if(match.length!==1)throw Error('STOP: cannot verify exact test database name and UUID.');
console.log('PASS: database identity matched before deletion.');
NODE
npx --yes wrangler@4.68.0 d1 delete "$CHUCK_PROBE_DB_NAME" --skip-confirmation
echo 'Test-only D1 deletion command completed; verify it no longer appears in D1 list.'
