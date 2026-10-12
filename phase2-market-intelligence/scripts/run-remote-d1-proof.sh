#!/usr/bin/env bash
# OPERATOR-ONLY remote D1 test. Not invoked by CI or scheduler.
# Uses one newly created, independently named NONPRODUCTION D1 database.
set -euo pipefail
cd "$(dirname "$0")/.."

need() {
  [ -n "$(printenv "$1" 2>/dev/null || true)" ] ||
    { echo "Missing environment: $1" >&2; exit 2; }
}
# OAuth from wrangler login is accepted without an API token.
# A CLOUDFLARE_API_TOKEN override is optional, and takes priority over OAuth.
for var in CLOUDFLARE_ACCOUNT_ID \
  CHUCK_EXPECTED_CLOUDFLARE_ACCOUNT_ID CHUCK_PROBE_DB_NAME \
  CHUCK_PROBE_DB_ID CHUCK_REMOTE_TEST_CONFIRM
do
  need "$var"
done

cfg='tests/fixtures/wrangler.remote-d1-generated.jsonc'
if [ -e "$cfg" ]; then
  echo 'Old generated probe config exists; inspect it before rerunning.' >&2
  exit 2
fi
node scripts/generate-remote-d1-config.mjs

scratch="$(mktemp -d)"
worker_pid=''
cleanup() {
  if [ -n "$worker_pid" ]; then
    kill "$worker_pid" 2>/dev/null || true
    wait "$worker_pid" 2>/dev/null || true
  fi
  rm -f "$cfg"
  rm -rf "$scratch"
}
trap cleanup EXIT INT TERM

# Verify exact database name and UUID in the selected account first.
npx --yes wrangler@4.68.0 d1 list --json > "$scratch/databases.json"
node --input-type=module - "$scratch/databases.json" <<'NODE'
import fs from 'node:fs';
const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const rows=Array.isArray(data)?data:Array.isArray(data.result)?data.result:
  Array.isArray(data.databases)?data.databases:[];
const matches=rows.filter(row=>row.name===process.env.CHUCK_PROBE_DB_NAME &&
  (row.uuid===process.env.CHUCK_PROBE_DB_ID ||
   row.id===process.env.CHUCK_PROBE_DB_ID));
if(matches.length!==1)
  throw Error('STOP: exact test D1 name and UUID not found in the account.');
if(rows.some(row=>row.name==='chph2-mi-db' &&
  (row.uuid===process.env.CHUCK_PROBE_DB_ID ||
   row.id===process.env.CHUCK_PROBE_DB_ID)))
  throw Error('STOP: production D1 identity detected.');
console.log('PASS: remote nonproduction D1 identity verified.');
NODE

# Test requires an EMPTY remote D1; never migrate an existing Chuck DB.
npx --yes wrangler@4.68.0 d1 execute "$CHUCK_PROBE_DB_NAME" \
  --config "$cfg" --remote \
  --command "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name LIKE 'chmi_%';" \
  --json > "$scratch/empty.json"
node --input-type=module - "$scratch/empty.json" <<'NODE'
import fs from 'node:fs';
const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const rows=Array.isArray(data)?data.flatMap(s=>s.results??[]):data.results??[];
if(rows.length!==1||Number(rows[0].n)!==0)
  throw Error('STOP: nonproduction D1 already contains Chuck tables.');
console.log('PASS: remote test database has no Chuck tables.');
NODE

for schema in \
  db/migrations/0001_phase2_foundation.sql \
  db/migrations/0002_phase2_source_reviews.sql \
  db/migrations/0003_phase2_pilot_quota.sql
do
  npx --yes wrangler@4.68.0 d1 execute "$CHUCK_PROBE_DB_NAME" \
    --config "$cfg" --remote --file "$schema" --yes
done

# Do NOT add --local: it would disable remote:true bindings.
# The Worker is never deployed or exposed publicly.
npx --yes wrangler@4.68.0 dev --config "$cfg" \
  --ip 127.0.0.1 --port 8789 \
  --show-interactive-dev-session=false > "$scratch/worker.log" 2>&1 &
worker_pid=$!
ready=0
for attempt in $(seq 1 50); do
  if curl --silent --fail --max-time 2 \
      http://127.0.0.1:8789/fixture/health > /dev/null
  then ready=1; break; fi
  if ! kill -0 "$worker_pid" 2>/dev/null; then break; fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  echo 'STOP: local Worker with remote D1 binding did not start.' >&2
  tail -n 35 "$scratch/worker.log" >&2
  exit 1
fi
node tests/local-d1-worker-proof.mjs

echo 'PASS: isolated remote D1 concurrency proof via loopback-only Worker.'
echo "The nonproduction database remains for inspection: $CHUCK_PROBE_DB_NAME"
echo 'Run guarded cleanup promptly to delete this test database.'
