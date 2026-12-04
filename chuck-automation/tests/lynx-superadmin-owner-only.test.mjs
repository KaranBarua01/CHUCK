import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isChuckSuperAdmin,effectiveChuckRole,isLynxSuperAdminIdentity,LYNX_APPROVED_SUPERADMINS} from '../src/admin/permissions.js';
test('Super Admin is strictly the verified single owner and operational COE_ATL remains distinct',()=>{
 const only={CHUCK_SUPERADMIN_USER_IDS:'U0AVDCE4CNB,U0BGWJ4LFBM'};
 assert.equal(isChuckSuperAdmin(only,'U0AVDCE4CNB'),true);
 assert.equal(isChuckSuperAdmin(only,'U0BGWJ4LFBM'),false);
 assert.equal(isChuckSuperAdmin(only,'U0B0000000X'),false);
 assert.equal(effectiveChuckRole(only,'U0AVDCE4CNB',{role:'COE_ATL'}),'CHUCK_ADMIN');
 assert.equal(effectiveChuckRole({},'U0AVDCE4CNB',{role:'COE_ATL'}),'COE_ATL');
});
test('owner-only migration replaces both dual-identity triggers',()=>{
 const sql=readFileSync(new URL('../migrations/lynx-superadmin-owner-only-20261119.sql',import.meta.url),'utf8');
 assert.match(sql,/DROP TRIGGER IF EXISTS trg_lynx_superadmin_two_person_insert/);
 assert.match(sql,/DROP TRIGGER IF EXISTS trg_lynx_superadmin_two_person_update/);
 assert.match(sql,/i.slack_member_id='U0AVDCE4CNB'/);
 assert.doesNotMatch(sql,/U0BGWJ4LFBM/);
});

test('LYNX verified pair does not elevate signed Slack-wide CHUCK privilege',()=>{
 const env={CHUCK_SUPERADMIN_USER_IDS:'U0AVDCE4CNB'};
 assert.deepEqual([...LYNX_APPROVED_SUPERADMINS],['U0AVDCE4CNB','U0BGWJ4LFBM']);
 assert.equal(isLynxSuperAdminIdentity(env,'U0BGWJ4LFBM'),true);
 assert.equal(isLynxSuperAdminIdentity(env,'U0B0000000X'),false);
 assert.equal(isLynxSuperAdminIdentity({},'U0BGWJ4LFBM'),false);
 assert.equal(isChuckSuperAdmin(env,'U0BGWJ4LFBM'),false);
 const sql=readFileSync(new URL('../migrations/lynx-superadmin-verified-pair-20261204.sql',import.meta.url),'utf8');
 assert.match(sql,/i.slack_member_id IN \('U0AVDCE4CNB','U0BGWJ4LFBM'\)/);
 assert.match(sql,/i.verified_at_utc IS NOT NULL/);
 assert.doesNotMatch(sql,/INSERT INTO lynx_admin_full_grants/);
 assert.ok(sql.indexOf('CREATE TRIGGER')<sql.indexOf('DROP TRIGGER'));
});
