import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const expectedFeatureOrder = [
  ['help',3000],
  ['meta-context-no-action',2995],
  ['self-diagnostics',2995],
  ['qfr-health',2990],
  ['meeting-status-check',2985],
  ['why-this-answer',2970],
  ['result-followup',2965],
  ['learning-registry',2960],
  ['mapping-admin',2960],
  ['admin-drive',2950],
  ['coe-cleaner-admin-control',2945],
  ['coe-cleaner',2940],
  ['response-id-lookup',2930],
  ['account-list',2925],
  ['person-directory',2924],
  ['db-upsert',2920],
  ['qbo-manual-post',2910],
  ['trusted-agent-contract',2500],
  ['account-team',2490],
  ['client-policy',2300],
  ['line-card-admin-help',2260],
  ['line-card',2250],
  ['document-search',2200],
  ['response-intelligence',2150],
  ['intelligence-core',2150],
  ['jarvis-business-analyst',2100],
  ['meeting-ops-context',2050],
  ['social-conversation',100],
  ['say-hi',90],
  ['conversation',-1000]
];

for (const dir of [
  '../src/features/coe',
  '../src/features/sdr',
  '../src/features/apm',
  '../src/features/management',
  '../src/features/admin',
  '../src/features/shared',
  '../src/conversation/state',
  '../src/conversation/context',
  '../src/conversation/routing',
  '../src/conversation/followups',
  '../src/conversation/understanding',
  '../src/conversation/presentation',
  '../src/data/qfr',
  '../src/data/db',
  '../src/data/truth',
  '../src/universal'
]) {
  await access(new URL(dir, import.meta.url));
}

const { FEATURES } = await import('../src/features/registry.js');
assert.deepEqual(FEATURES.map(f => [f.id, f.priority]), expectedFeatureOrder);

const { CHUCK_VERSION } = await import('../src/config.js');
assert.ok(['3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));

const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
assert.ok(['3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(packageJson.version));

console.log('3.9.99 architecture contract PASS');

const qboNew = await import('../src/data/db/qbo/operationalReader.js');
const qboOld = await import('../src/features/qbo-d1/operationalReader.js');
assert.equal(qboOld.loadD1AnalysisSnapshot, qboNew.loadD1AnalysisSnapshot);
assert.equal(qboOld.compileSqlScope, qboNew.compileSqlScope);

const orgNew = await import('../src/data/db/organization/store.js');
const orgOld = await import('../src/features/mapping-admin/store.js');
assert.equal(orgOld.getOrgPerson, orgNew.getOrgPerson);
assert.equal(orgOld.applyOrganizationMutation, orgNew.applyOrganizationMutation);

const syncNew = await import('../src/data/qfr/sync/d1Sync.js');
const syncOld = await import('../src/features/qfr-record/d1Sync.js');
assert.equal(syncOld.syncQfrSnapshotToD1, syncNew.syncQfrSnapshotToD1);

const legacyQboSource = await readFile(new URL('../src/features/qbo-d1/operationalReader.js', import.meta.url), 'utf8');
assert.match(legacyQboSource, /^export \* from /m);
assert.doesNotMatch(legacyQboSource, /SELECT\s+/i);

const ownershipNew = await import('../src/universal/identity/ownership.js');
const ownershipOld = await import('../src/identity/ownership.js');
assert.equal(ownershipOld.resolveCanonicalAccountOwnership, ownershipNew.resolveCanonicalAccountOwnership);

const dateNew = await import('../src/universal/time/dateTime.js');
const dateOld = await import('../src/core/dateTime.js');
assert.equal(dateOld.formatMinutes, dateNew.formatMinutes);

const orgRulesNew = await import('../src/universal/organization/roles.js');
const orgRulesOld = await import('../src/features/mapping-admin/organization.js');
assert.equal(orgRulesOld.normalizeOrgRole, orgRulesNew.normalizeOrgRole);

const cleanerNew = await import('../src/features/coe/coeCleaner.js');
const cleanerOld = await import('../src/features/coeCleaner.js');
assert.equal(cleanerOld.default, cleanerNew.default);
assert.equal(cleanerNew.default.id, 'coe-cleaner');

const mappingNew = await import('../src/features/admin/mappingAdmin.js');
const mappingOld = await import('../src/features/mappingAdmin.js');
assert.equal(mappingOld.default, mappingNew.default);
assert.equal(mappingNew.default.id, 'mapping-admin');

const { SDR_FEATURES } = await import('../src/features/sdr/index.js');
const { APM_FEATURES } = await import('../src/features/apm/index.js');
const { MANAGEMENT_FEATURES } = await import('../src/features/management/index.js');
assert.deepEqual(SDR_FEATURES, []);
assert.deepEqual(APM_FEATURES, []);
assert.deepEqual(MANAGEMENT_FEATURES, []);

const { SHARED_FEATURES } = await import('../src/features/shared/index.js');
assert.ok(SHARED_FEATURES.some(f => f.id === 'response-id-lookup'));
assert.ok(SHARED_FEATURES.some(f => f.id === 'account-team'));
assert.ok(SHARED_FEATURES.some(f => f.id === 'conversation'));

const ids = FEATURES.map(f => f.id);
assert.equal(new Set(ids).size, ids.length);
const { FEATURE_ORDER } = await import('../src/features/featureOrder.js');
assert.deepEqual(FEATURE_ORDER, expectedFeatureOrder.map(([id]) => id));
