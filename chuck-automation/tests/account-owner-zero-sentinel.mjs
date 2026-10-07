import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  applyOrganizationMutation,
  getAccountMapping,
  validateAccountOwnerRole
} from '../src/data/db/organization/store.js';

function d1(sqlite) {
  function wrap(stmt, params = []) {
    return {
      bind(...next) { return wrap(stmt, next); },
      async run() {
        const out = stmt.run(...params);
        return { success: true, meta: { changes: Number(out.changes || 0) } };
      },
      async all() {
        return { success: true, results: stmt.all(...params), meta: {} };
      },
      async first() {
        return stmt.get(...params) || null;
      }
    };
  }

  return {
    prepare(sql) { return wrap(sqlite.prepare(sql)); },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const statement of statements) out.push(await statement.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    }
  };
}

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(`
  CREATE TABLE org_people (
    member_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT,
    team TEXT NOT NULL,
    role TEXT NOT NULL,
    manager_member_id TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_by_member_id TEXT
  );

  CREATE TABLE account_team_mapping (
    account TEXT PRIMARY KEY NOT NULL,
    coe_member_id TEXT,
    sdr_member_id TEXT,
    apm_member_id TEXT,
    pm_member_id TEXT,
    updated_at TEXT,
    updated_by_member_id TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE sdr_reporting_mapping (
    sdr_member_id TEXT PRIMARY KEY NOT NULL,
    sdr_name TEXT,
    sdr_email TEXT,
    atl_member_id TEXT,
    atl_name TEXT,
    atl_email TEXT,
    tl_member_id TEXT,
    tl_name TEXT,
    tl_email TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT
  );

  CREATE TABLE mapping_audit_log (
    change_id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_key TEXT NOT NULL,
    action TEXT NOT NULL,
    field_name TEXT,
    old_value TEXT,
    new_value TEXT,
    changed_by_member_id TEXT NOT NULL,
    changed_at TEXT NOT NULL
  );

  INSERT INTO org_people(member_id,name,team,role,active) VALUES
    ('U_OLD','Old COE','COE','COE',1),
    ('U_NEW','New COE','COE','COE',1);

  INSERT INTO account_team_mapping(
    account,coe_member_id,sdr_member_id,apm_member_id,pm_member_id,active
  ) VALUES ('Sigma','U_OLD','', '0', '0', 1);
`);

const env = { CHUCK_DATA_DB: d1(sqlite) };

const before = await getAccountMapping(env, 'Sigma');
assert.equal(before.apm_member_id, '');
assert.equal(before.pm_member_id, '');

const legacyZeroValidation = await validateAccountOwnerRole(env, 'apm_member_id', '0');
assert.equal(legacyZeroValidation.ok, true, 'legacy zero sentinel must be treated as unassigned');

const result = await applyOrganizationMutation(env, {
  change_id: 'ZERO-SENTINEL-1',
  entity_type: 'account',
  entity_key: 'Sigma',
  action: 'owners-update',
  // Reproduce a pending mutation created before the hotfix, where legacy zero
  // sentinels were serialized into both before/after snapshots.
  before: {
    coe_member_id: 'U_OLD',
    sdr_member_id: '',
    apm_member_id: '0',
    pm_member_id: '0'
  },
  after: {
    coe_member_id: 'U_NEW',
    sdr_member_id: '',
    apm_member_id: '0',
    pm_member_id: '0'
  }
}, { changedByMemberId: 'U_ADMIN' });

assert.equal(result.status, 'updated');

const row = sqlite.prepare(
  'SELECT coe_member_id,sdr_member_id,apm_member_id,pm_member_id FROM account_team_mapping WHERE account=?'
).get('Sigma');

assert.equal(row.coe_member_id, 'U_NEW');
assert.equal(row.apm_member_id, null);
assert.equal(row.pm_member_id, null);

const after = await getAccountMapping(env, 'Sigma');
assert.equal(after.coe_member_id, 'U_NEW');
assert.equal(after.apm_member_id, '');
assert.equal(after.pm_member_id, '');

console.log('Account owner legacy zero sentinel PASS');
