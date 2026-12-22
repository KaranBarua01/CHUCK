import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanerRowAccounting } from '../src/features/coe/cleaner/lynxSource.js';

test('LYNX Cleaner row accounting explains every dropped row from the Cleaner audit', () => {
  const row = (call, email, retained) => ({ callDisposition: call, emailDisposition: email, retained });
  const result = { rowAudit: [
    row('retained/mapped', 'removed/emailSkippedMissingOrZeroScore', true),
    row('retained/mapped', 'retained/mapped', true),
    row('removed/no_usable_phone', 'retained/mapped', true),
    row('removed/no_usable_phone', 'removed/emailSkippedMissingOrZeroScore', false),
    row('removed/no_usable_phone', 'removed/emailSkippedMissingOrZeroScore', false),
    row('removed/invalid_phone', 'removed/emailSkippedMissingOrZeroScore', false),
    row('removed/approved_dedupe', 'removed/approved_dedupe', false),
    row('removed/no_usable_phone', 'removed/emailSkippedBelowThreshold', false)
  ] };
  const a = cleanerRowAccounting(result, { callRows: 2, emailRows: 2, qboRemoved: 1, wrongNumbersRemoved: 0, undeliveredEmailsRemoved: 0 });
  assert.deepEqual([a.inputRows, a.keptRows, a.droppedRows], [8, 3, 5]);
  assert.deepEqual(a.dropped, [
    { reason: 'no phone and email has no Seamless score', count: 2 },
    { reason: 'duplicate call row and duplicate email', count: 1 },
    { reason: 'no phone and email score below the email %', count: 1 },
    { reason: 'phone not valid and email has no Seamless score', count: 1 }
  ]);
  assert.equal(a.dropped.reduce((n, d) => n + d.count, 0), a.droppedRows, 'every dropped row has a reason');
  assert.deepEqual(a.emailNotUsed[0], { reason: 'email has no Seamless score', count: 4 });
  assert.deepEqual(a.removedAfter, { qbo: 1, wrongNumbers: 0, undeliveredEmails: 0 });
  assert.deepEqual(cleanerRowAccounting({}, null), { inputRows: 0, keptRows: 0, droppedRows: 0, dropped: [], emailNotUsed: [], removedAfter: { qbo: 0, wrongNumbers: 0, undeliveredEmails: 0 }, callRows: 0, emailRows: 0 });
});
