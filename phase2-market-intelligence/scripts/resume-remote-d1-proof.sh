#!/usr/bin/env bash
# Build 06B.3D: resume ONLY a previously migrated isolated REMOTE D1 proof.
# Operator-only. NOT called by GitHub Actions or any production Worker.
# NO d1 create, NO schema migrations, NO Worker deploys, NO publisher fetch.
set -euo pipefail
cd "$(dirname "$0")/.."

need() {
  [ -n "$(printenv "$1" 2>/dev/null || true)" ] ||
    { echo "STOP: missing exported environment $1" >&2; exit 2; }
}
for var in CLOUDFLARE_ACCOUNT_ID CHUCK_EXPECTED_CLOUDFLARE_ACCOUNT_ID \
  CHUCK_PROBE_DB_NAME CHUCK_PROBE_DB_ID CHUCK_REMOTE_TEST_CONFIRM
do
  need "$var"
done
# Wrangler OAuth is fine; do not export an invalid CLOUDFLARE_API_TOKEN.
# Preview-only mode verifies the already-migrated remote D1 using latest
# Wrangler, but MUST stop before any fictional fixture writes.
# Do not accept misspelled/unknown values that could silently run the test.
preview_only="${CHUCK_PREVIEW_ONLY:-0}"
if [ "$preview_only" != '0' ] && [ "$preview_only" != '1' ]; then
  echo 'STOP: CHUCK_PREVIEW_ONLY must be 0 or 1.' >&2
  exit 2
fi


cfg='tests/fixtures/wrangler.remote-d1-generated.jsonc'
if [ -e "$cfg" ]; then
  echo 'STOP: an old remote config exists; inspect it before continuing.' >&2
  exit 2
fi

# Inert local file only; fail closed against production bindings.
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

# Wrangler debug/file logging emits human-readable banners on stdout even
# for --json commands. Isolate the THREE read-only JSON calls from those
# settings, while preserving debug logging for the later Worker preview.
# Keep all authentication and selected-account variables untouched.
wrangler_json() {
  (
    unset WRANGLER_LOG WRANGLER_LOG_PATH WRANGLER_LOG_SANITIZE
    npx --yes wrangler@4.68.0 "$@"
  )
}

# Confirm exact name AND UUID in the explicitly selected account.
wrangler_json d1 list --json > "$scratch/list.json"
node --input-type=module - "$scratch/list.json" <<'NODE'
import fs from 'node:fs';
const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const rows=Array.isArray(data)?data:Array.isArray(data.result)?data.result:
  Array.isArray(data.databases)?data.databases:[];
const found=rows.filter(x=>x.name===process.env.CHUCK_PROBE_DB_NAME &&
  (x.uuid===process.env.CHUCK_PROBE_DB_ID||x.id===process.env.CHUCK_PROBE_DB_ID));
if(found.length!==1)throw Error('STOP: remote account database name and UUID mismatch');
if(rows.some(x=>x.name==='chph2-mi-db' &&
  (x.uuid===process.env.CHUCK_PROBE_DB_ID||x.id===process.env.CHUCK_PROBE_DB_ID)))
  throw Error('STOP: production database identity detected');
console.log('PASS: isolated remote D1 identity verified.');
NODE

# Read-only schema test. All 14 expected tables must ALREADY exist.
wrangler_json d1 execute "$CHUCK_PROBE_DB_NAME" \
  --config "$cfg" --remote \
  --command "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'chmi_%' ORDER BY name;" \
  --json > "$scratch/schema.json"

# Generate a READ-ONLY 14-table zero-row query from hardcoded identifiers.
node --input-type=module > "$scratch/counts.sql" <<'NODE'
import {EXPECTED_PROBE_TABLES} from './shared/remoteD1ResumeGate.js';
console.log('SELECT '+EXPECTED_PROBE_TABLES.map(t=>
  '(SELECT COUNT(*) FROM '+t+') AS '+t).join(', ')+';');
NODE
wrangler_json d1 execute "$CHUCK_PROBE_DB_NAME" \
  --config "$cfg" --remote \
  --command "$(cat "$scratch/counts.sql")" \
  --json > "$scratch/counts.json"

node scripts/verify-remote-d1-resume.mjs "$scratch/schema.json" "$scratch/counts.json"
echo 'PASS: migrated remote D1 has exact expected 14 tables and zero test rows.'
echo 'No migrations, database creation, or deletion were performed.'

# This may fail if the ACCOUNT preview proxy is blocked. It does NOT
# require any migration or reset; diagnose the Cloudflare preview issue.
# Latest Wrangler is ONLY used for a no-write connectivity diagnostic.
# Normal, write-enabled quota proof remains pinned to 4.68.0.
if [ "$preview_only" = '1' ]; then
  echo 'Preview-only mode: checking latest Wrangler against existing isolated D1.'
  npx --yes wrangler@latest --version
  npx --yes wrangler@latest dev --config "$cfg" \
    --ip 127.0.0.1 --port 8789 \
    --show-interactive-dev-session=false > "$scratch/worker.log" 2>&1 &
else
  npx --yes wrangler@4.68.0 dev --config "$cfg" \
    --ip 127.0.0.1 --port 8789 \
    --show-interactive-dev-session=false > "$scratch/worker.log" 2>&1 &
fi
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
  echo 'STOP: preview-backed local Worker could not start. NO test records were seeded.' >&2
  node scripts/remote-preview-diagnose.mjs "$scratch/worker.log" >&2 || true
  echo 'Do not rerun the original migration script; this resume script preserves them.' >&2
  exit 1
fi

# /fixture/health does NOT query D1. Require read-only SQL through the actual
# Worker binding before ANY synthetic insert/reservation attempt.
if ! curl --silent --fail --max-time 15 \
  http://127.0.0.1:8789/fixture/status > "$scratch/worker-d1-status.json"
then
  echo 'STOP: Worker D1 binding did not answer a read-only status query. NO test records were seeded.' >&2
  node scripts/remote-preview-diagnose.mjs "$scratch/worker.log" >&2 || true
  exit 1
fi
if ! node scripts/verify-remote-d1-worker.mjs "$scratch/worker-d1-status.json"
then
  echo 'STOP: Worker D1 status invalid/nonempty. NO test records were seeded.' >&2
  node scripts/remote-preview-diagnose.mjs "$scratch/worker.log" >&2 || true
  exit 1
fi

# A preview-only check MUST terminate after successful READ-ONLY D1 SQL,
# before calling any seed/reservation/revocation fixture endpoint.
if [ "$preview_only" = '1' ]; then
  echo 'PASS: latest Wrangler preview and read-only remote D1 binding succeeded.'
  echo 'NO fictional records were seeded; concurrency remains UNTESTED.'
  exit 0
fi

# The ONLY synthetic test writes are made by the fixed local driver below.
node tests/local-d1-worker-proof.mjs
echo 'PASS: isolated remote D1 quota concurrency test completed.'
echo 'Inspect and delete ONLY the confirmed nonproduction DB via guarded cleanup.'
