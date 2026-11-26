import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePmAssignment,formatPmAssignmentDm} from '../src/features/qbo-intake/pmMeetingAssignment.js';

const base={id:'261125-2',actor:'U0BFWF3T0H5',requestId:'eace1e7b-f932-45dc-87c7-91b073311419',
 expectedVersion:5,expectedUpdatedAt:'2026-11-26T12:00:00Z',assignedPmMemberId:'U0B07Q1JREX'};
test('only the exact assignment payload is accepted',()=>{
 assert.equal(validatePmAssignment(base),true);
 assert.equal(validatePmAssignment({...base,extra:true}),false);
 assert.equal(validatePmAssignment({...base,assignedPmMemberId:'not-a-member'}),false);
 assert.equal(validatePmAssignment({...base,expectedVersion:0}),false);
 assert.equal(validatePmAssignment({...base,id:'RFQ'}),false);
 assert.equal(validatePmAssignment({...base,requestId:'retry'}),false);
});
test('PM assignment DM includes only required client and prospect fields',()=>{
 const message=formatPmAssignmentDm({account:'Bremer',company:'Acme',prospect:'Alex',id:'261125-2'});
 assert.match(message,/Bremer/);
 assert.match(message,/Acme/);
 assert.match(message,/Alex/);
 assert.match(message,/261125-2/);
 assert.doesNotMatch(message,/email|phone|recording/i);
});
