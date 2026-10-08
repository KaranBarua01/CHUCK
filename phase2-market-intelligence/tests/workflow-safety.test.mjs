import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const load=(url)=>readFileSync(new URL(url,import.meta.url),'utf8');
const deploy=load('../../.github/workflows/phase2-api-safety-v017.yml');
const acceptance=load('../../.github/workflows/phase2-acceptance-window.yml');
const operator=load('../scripts/run-live-acceptance.ps1');

test('activation workflow has a unique commit guard, timeout, TTL and unconditional rollback', () => {
  assert.match(acceptance,/head_commit\.message == 'test\(phase2-api\): open one-shot acceptance window'/);
  assert.match(acceptance,/PHASE2_INTEL_ENABLED='true'/);
  assert.match(acceptance,/PHASE2_ACCEPTANCE_MODE='true'/);
  assert.match(acceptance,/PHASE2_MAX_JOBS_DAILY='1'/);
  assert.match(acceptance,/now\+405/);
  assert.match(acceptance,/if: always\(\)/);
  assert.match(acceptance,/sleep 420/);
  assert.match(acceptance,/wrangler@4\.68\.0 deploy --config wrangler\.jsonc/);
  assert.match(acceptance,/name: 'chph2-mi-api'|c\.name==='chph2-mi-api'/);
  assert.doesNotMatch(acceptance,/working-directory: phase2-market-intelligence\/chph2-mi-(collector|analyst)/);
});

test('baseline deploy is intentionally non-triggerable by ordinary code commits', () => {
  assert.match(deploy,/head_commit\.message == 'deploy\(phase2-api\): guarded acceptance-safe baseline v0\.1\.7'/);
  assert.match(deploy,/PHASE2_INTEL_ENABLED==='false'/);
  assert.match(deploy,/PHASE2_ACCEPTANCE_MODE==='false'/);
  assert.match(deploy,/PHASE2_ACCEPTANCE_END_EPOCH==='0'/);
  assert.match(deploy,/keep_vars===true/);
  assert.doesNotMatch(deploy,/working-directory: phase2-market-intelligence\/chph2-mi-(collector|analyst)/);
});

test('operator script includes a hidden secret prompt and a mandatory cancel cleanup', () => {
  assert.match(operator,/Read-Host 'MI_API_TOKEN \(hidden\)' -AsSecureString/);
  assert.match(operator,/ZeroFreeBSTR/);
  assert.match(operator,/acceptance-status/);
  assert.match(operator,/idempotencyKey/);
  assert.match(operator,/audit/);
  assert.match(operator,/finally \{/);
  assert.match(operator,/\/cancel/);
  assert.doesNotMatch(operator,/sk-proj-|sk_live_|ghp_/);
});
