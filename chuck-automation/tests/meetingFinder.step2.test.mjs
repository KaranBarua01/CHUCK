import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFinderView, FINDER_CLIENT, FINDER_PROSPECT, FINDER_RECORD} from '../src/features/shared/meetingFinderView.js';
const rows=[
 {id:'889',account:'Focal Point',company_name:'Kelvin',prospect_name:'Alex',meeting_datetime_ct:'2026-11-07T09:00:00'},
 {id:'890',account:'Focal Point',company_name:'Kelvin',prospect_name:'Sam',meeting_datetime_ct:'2026-11-07T10:00:00'},
 {id:'891',account:'Focal Point',company_name:'Cotta',prospect_name:'Dee'},
 {id:'892',account:'Corey',company_name:'Nieco',prospect_name:'Kay'}
];
const element=(view,id)=>view.blocks.find(x=>x.block_id===id)?.element;
test('modal starts with only date-scoped clients',()=>{const v=buildFinderView(rows,'token');assert.deepEqual(element(v,FINDER_CLIENT).options.map(o=>o.value),['Corey','Focal Point']);assert.equal(element(v,FINDER_PROSPECT),undefined);});
test('prospects depend on selected client',()=>{const v=buildFinderView(rows,'token','Focal Point');assert.deepEqual(element(v,FINDER_PROSPECT).options.map(o=>o.value),['Cotta','Kelvin']);assert.equal(element(v,FINDER_RECORD),undefined);});
test('same company meetings require explicit ID selection',()=>{const v=buildFinderView(rows,'token','Focal Point','Kelvin');assert.deepEqual(element(v,FINDER_RECORD).options.map(o=>o.value),['889','890']);assert.match(element(v,FINDER_RECORD).options[0].text.text,/Alex/);});
test('cannot preserve stale cross-client prospect selection',()=>{const v=buildFinderView(rows,'token','Corey','Kelvin');assert.equal(element(v,FINDER_RECORD),undefined);});
test('empty date yields no invented options',()=>{const v=buildFinderView([],'token');assert.equal(element(v,FINDER_CLIENT),undefined);});