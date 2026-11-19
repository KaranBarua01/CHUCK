import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../migrations/chuck-canonical-operations-stage1-005.sql', import.meta.url), 'utf8');

test('CAN-102/103: identity registry profiles are additive', () => {
  for(const table of ['user_registry','client_registry']) {
    assert.match(sql,new RegExp('ALTER TABLE '+table+' ADD COLUMN'));
  }
  assert.match(sql,/profile_observed_at_utc/);
  assert.doesNotMatch(sql,/\b(?:DROP TABLE|DELETE FROM|TRUNCATE TABLE)\b/i);
});

test('CAN-104..106: numeric role, reporting, client assignment references', () => {
  for(const name of ['user_role_assignments','user_reporting_lines','client_team_assignments']) {
    assert.match(sql,new RegExp('CREATE TABLE IF NOT EXISTS '+name));
  }
  assert.match(sql,/REFERENCES user_registry\(user_id\) ON DELETE RESTRICT/);
  assert.match(sql,/REFERENCES client_registry\(client_id\) ON DELETE RESTRICT/);
  assert.match(sql,/CHECK\(user_id<>manager_user_id\)/);
  assert.match(sql,/ux_client_responsibility_active/);
});

test('CAN-107: no invented historical effective start dates, unresolved exceptions', () => {
  assert.match(sql,/effective_from_utc TEXT/);
  assert.match(sql,/CURRENT_SOURCE_ONLY/);
  assert.match(sql,/UNREGISTERED_CLIENT_OWNER/);
  assert.match(sql,/SDR_SELF_ATL_REFERENCE/);
  assert.match(sql,/MANAGER_WITHOUT_ORG_PROFILE/);
  assert.match(sql,/SDR_ORG_MANAGER_DRIFT/);
  assert.match(sql,/profile_source='verified_lynx_identity_only'/);
});

test('CAN-108: source mappings and SAGI permissions are preserved', () => {
  for (const name of ['org_people','sdr_reporting_mapping','account_team_mapping']) {
    assert.doesNotMatch(sql,new RegExp('(?:ALTER|DROP|DELETE FROM)\\s+(?:TABLE\\s+)?'+name+'\\b','i'));
  }
  assert.doesNotMatch(sql,/CREATE\s+(?:TABLE|TRIGGER|VIEW)[^\n]*sagi_/i);
  assert.doesNotMatch(sql,/CHUCK_CHAMPIONSHIP|SUPER_ADMIN|lynx_admin_full_grants/i);
  assert.match(sql,/v_canonical_stage1_coverage/);
  assert.match(sql,/v_canonical_stage1_exceptions/);
});

test('CAN-107: current only imported roles do not activate OTP-only viewers', () => {
  assert.match(sql,/FROM org_people p JOIN user_registry u/);
  assert.match(sql,/WHERE profile_source IS NULL AND EXISTS/);
});
