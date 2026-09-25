import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeContactEmail, isUsableContactEmail } from '../src/features/coe/data/contactIdentity.js';
import { applySharedEligibility } from '../src/features/coe/data/eligibility.js';
import { buildBridgeBatches } from '../src/features/coe/bridge-to-master/engine.js';
import { CHUCK_VERSION } from '../src/config.js';
assert.equal(CHUCK_VERSION,'3.9.99.5');
assert.equal(normalizeContactEmail(' A@Example.com '),'a@example.com');
assert.equal(isUsableContactEmail('not found'),false);
const snapshot={qboEmails:new Set(['qbo@x.com']),wrongEmailKeys:new Set(['wrong@x.com']),wrongPhoneKeys:new Set(),undeliveredByEmail:new Map([['bounce@x.com','replacement@x.com']])};
const out=applySharedEligibility({
 callHeaders:['First Name','Last Name','Email ID','Contact Phone'],
 callRows:[['Q','B','qbo@x.com','1111111111'],['W','N','wrong@x.com','2222222222'],['B','E','bounce@x.com','3333333333'],['G','D','good@x.com','4444444444']],
 emailHeaders:['First Name','Last Name','Email ID'],
 emailRows:[['Q','B','qbo@x.com'],['W','N','wrong@x.com'],['B','E','bounce@x.com'],['G','D','good@x.com']],snapshot
});
assert.deepEqual(out.callRows.map(r=>r[2]),['bounce@x.com','good@x.com']);
assert.deepEqual(out.emailRows.map(r=>r[2]),['wrong@x.com','replacement@x.com','good@x.com']);
assert.deepEqual([out.stats.qboRemoved,out.stats.wrongNumbersRemoved,out.stats.undeliveredEmailsRemoved],[1,1,1]);
assert.deepEqual(buildBridgeBatches(10000,1000),Array(10).fill(1000));
assert.deepEqual(buildBridgeBatches(2450,1000),[1000,1000,450]);
assert.throws(()=>buildBridgeBatches(10001,1000),/10,000|10000/);
const eligibility=await readFile(new URL('../src/features/coe/data/eligibility.js',import.meta.url),'utf8');
assert.match(eligibility,/prospect_email/);assert.doesNotMatch(eligibility,/qbo_records\.email/);
const notification=await readFile(new URL('../src/features/coe/cleaner/notification.js',import.meta.url),'utf8');
for(const key of ['QBOs Removed','Wrong Numbers Removed','Undelivered Emails Removed'])assert.match(notification,new RegExp(key));
console.log('3.9.99.5 focused acceptance PASS');
