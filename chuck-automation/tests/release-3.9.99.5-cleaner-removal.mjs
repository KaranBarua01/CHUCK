import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const {applyCleanerRemovalGate}=await import('../src/features/coe/cleaner/removalGate.js');
const {buildCleanerReviewBlocks}=await import('../src/features/coe/cleaner/review.js');
const {renderApprovedNewSheetNotification}=await import('../src/features/coe/cleaner/notification.js');
const base={
 callHeaders:['First Name','Last Name','Email ID','Contact Phone','Extension','Tags'],
 callRows:[['Q','One','q@example.com','111','','T'],['Wrong','One','w@example.com','222','','T'],['Bounce','One','b@example.com','333','','T'],['Good','One','g@example.com','444','','T']],
 emailHeaders:['First Name','Last Name','Email ID','Job Title'],
 emailRows:[['Q','One','q@example.com','Buyer'],['Wrong','One','w@example.com','Buyer'],['Bounce','One','b@example.com','Buyer'],['Good','One','g@example.com','Buyer']],
 stats:{callRows:4,emailRows:4},fileTag:'Test_Tag',settings:{client:'Bremer',runDateText:'9/24/2026'}
};
const snapshot={qboEmails:new Set(['q@example.com']),wrongEmailKeys:new Set(['w@example.com']),wrongPhoneKeys:new Set(),undeliveredByEmail:new Map([['b@example.com','b2@example.com']])};
const result=await applyCleanerRemovalGate({},base,{loadSnapshot:async()=>snapshot,serialize:result=>({...result,workbookBytes:new Uint8Array([1]),csvBytes:new Uint8Array([2]),workbookFileName:'x.xlsx',csvFileName:'x.csv'})});
assert.equal(result.callRows.length,2);
assert.equal(result.emailRows.length,3);
assert.equal(result.emailRows.some(r=>r[2]==='b2@example.com'),true);
assert.deepEqual(result.eligibilityStats,{qboRemoved:1,wrongNumbersRemoved:1,undeliveredEmailsRemoved:1,callRowsBefore:4,emailRowsBefore:4,callRowsAfter:2,emailRowsAfter:3});
const summary={callRows:2,emailRows:3,qboRemoved:1,wrongNumbersRemoved:1,undeliveredEmailsRemoved:1};
assert.match(JSON.stringify(buildCleanerReviewBlocks(summary,'N1')),/QBOs Removed.*1/);
const notice=renderApprovedNewSheetNotification({client:'Bremer',campaign:'C',tag:'T',callRows:2,emailRows:3,qboRemoved:1,wrongNumbersRemoved:1,undeliveredEmailsRemoved:1,status:'Complete'});
assert.match(notice,/QBOs Removed: 1/); assert.match(notice,/Wrong Numbers Removed: 1/); assert.match(notice,/Undelivered Emails Removed: 1/);
console.log('3.9.99.5 cleaner removal PASS');
