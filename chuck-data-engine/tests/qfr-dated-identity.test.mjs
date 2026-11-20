import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeQfrSnapshotRows} from '../src/data/qfr/sync/d1Sync.js';

test('QFR never publishes Slack A-series or YYMMDD-n meeting identities',()=>{
 for(const responseId of ['A1','A6','261120-1','261120-999']){
  assert.throws(()=>normalizeQfrSnapshotRows({meetings:[{responseId}]}),/CHUCK-owned ID/);
  assert.throws(()=>normalizeQfrSnapshotRows({nonMeetingQbos:[{responseId,qboType:'NDA'}]}),/CHUCK-owned ID/);
 }
 const numeric=normalizeQfrSnapshotRows({meetings:[{responseId:'1103'}]});
 assert.equal(numeric[0].id,'1103');
});
