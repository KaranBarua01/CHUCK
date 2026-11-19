import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isChuckSuperAdmin,effectiveChuckRole} from '../src/admin/permissions.js';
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
