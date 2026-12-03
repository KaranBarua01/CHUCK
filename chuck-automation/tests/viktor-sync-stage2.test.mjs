import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeDiscrepancy} from '../src/features/qbo-intake/viktorDiscrepancyState.js';
import {formatDiscrepancyCard} from '../src/features/qbo-intake/viktorDiscrepancy.js';
import {canApplyCanonical,convertVerifiedNewSlot,applyVerifiedViktorCanonical} from '../src/features/qbo-intake/viktorCanonical.js';
const slot='2026-12-02T17:30:00.000Z',event={response_id:1038,event_id:'x',category:'MEETING',status:'CANCELLED',party:'PROSPECT',source:'CALENDAR',calendar_verified:true,calendar_event_id:'calendar-1',meeting_at_utc:slot,observed_at_utc:'2026-12-02T15:30:00.000Z'};
const row={id:1038,account:'First Metals',company_name:'Lift Products',actual_date:'2026-12-02',meeting_time:'11:30 AM',time_zone:'America/Chicago'};
const ev={data:{...event,event_type:'VIKTOR_MEETING_UPDATE',external_event_id:'x',schedule_key:slot,happened_at_utc:event.observed_at_utc}};
test('same discrepancy is idempotent; subsequent evidence closes the existing card',()=>{
 const d={key:'abc',status:'OPEN',sdr_status:'CONFIRMED',viktor_status:'DECLINED',schedule_key:slot};
 const s=mergeDiscrepancy(null,d,'time');
 const sent={...s,slack_ts:'123.45',delivery_status:'SENT'};
 assert.deepEqual(mergeDiscrepancy(sent,d),sent);
 assert.equal(mergeDiscrepancy(sent,null).status,'RESOLVED');
 assert.equal(mergeDiscrepancy(sent,{...d,key:'new'}).slack_ts,'123.45');
});
test('unassigned card tags both managers, assigned card only tags current PM',()=>{
 const d={status:'OPEN',sdr_status:'CONFIRMED',viktor_status:'DECLINED'};
 const a=formatDiscrepancyCard(row,d,'token',[{member_id:'U0BFWF3T0H5',name:'Baruch'}]);
 assert.ok(a.text.includes('<@U0BFWF3T0H5>'));assert.ok(a.text.includes('<@U0B07Q1JREX>'));
 assert.equal(a.blocks[1].elements[0].type,'static_select');
 const b=formatDiscrepancyCard({...row,assigned_pm_member_id:'U0C3ZASSW81'},d,'token');
 assert.ok(b.text.includes('<@U0C3ZASSW81>'));assert.ok(!b.text.includes('<@U0BFWF3T0H5>'));
 assert.equal(b.blocks[1].elements.length,3);
});
test('canonical mutation requires current verified calendar evidence, no PM outcome or contradiction',()=>{
 assert.equal(canApplyCanonical(row,event,[ev]),true);
 for(const v of [{...event,calendar_verified:false},{...event,source:'EMAIL'},{...event,category:'INVITATION',status:'DECLINED'},{...event,status:'RESCHEDULE_REQUESTED'},{...event,meeting_at_utc:'2026-12-03T17:30:00.000Z'}])assert.equal(canApplyCanonical(row,v,[ev]),false);
 assert.equal(canApplyCanonical({...row,pm_update_date_utc:'2026-12-02T18:00:00Z'},event,[ev]),false);
 const sdr={data:{event_type:'SDR_FOLLOWUP_UPDATE',event_id:'sdr',status:'CONFIRMED',schedule_key:slot,happened_at_utc:'2026-12-02T16:00:00.000Z'}};
 assert.equal(canApplyCanonical(row,event,[ev,sdr]),false);
});
test('new slot must roundtrip exactly using existing DST-safe conversion',()=>{
 assert.equal(convertVerifiedNewSlot('2026-12-08T17:00:00.000Z','America/Chicago').source_time,'11:00 AM');
 assert.equal(convertVerifiedNewSlot('2026-12-08T17:00:12.000Z','America/Chicago'),null);
 assert.equal(convertVerifiedNewSlot('2026-11-01T06:30:00.000Z','America/Chicago'),null);
});

test('same-event move reuses canonical trigger contract without enabling automatic cancellation',async()=>{
 const move={...event,event_id:'move-1',status:'RESCHEDULED',source_ref:'calendar-1',new_meeting_at_utc:'2026-12-23T15:00:00.000Z'};
 const journey=[{data:{...move,event_type:'VIKTOR_MEETING_UPDATE',external_event_id:move.event_id,schedule_key:slot,happened_at_utc:move.observed_at_utc}}];
 let master={...row,updated_at:'2026-12-02T12:00:00.000Z',version:3,journey_events_json:JSON.stringify(journey)},writes=[];
 const db={prepare(sql){return {bind(...args){return {first:async()=>master,run:async()=>{
  assert.match(sql,/^UPDATE qbo_records SET actual_date=/);assert.match(sql,/workflow_last_reschedule_json/);assert.match(sql,/a\.version=\?/);assert.match(sql,/qbo_admin_field_overrides/);
  writes.push({sql,args});const audit=JSON.parse(args[7]);assert.equal(audit.old_meeting_utc,slot);assert.equal(audit.new.date,'2026-12-23');assert.equal(audit.actor_member_id,'U0C0FJBDRGC');
  master={...master,actual_date:args[0],meeting_time:args[1],time_zone:args[2],journey_events_json:JSON.stringify([...journey,{data:audit}])};return {meta:{changes:1}};
 }}}}}};
 const runtime={CHUCK_DATA_DB:db,CHUCK_VIKTOR_SYNC_MODE:'live',CHUCK_VIKTOR_CANONICAL_WRITES_ENABLED:'false'};
 assert.equal((await applyVerifiedViktorCanonical(runtime,move)).applied,false);
 assert.equal((await applyVerifiedViktorCanonical(runtime,event,{sameEventMove:true})).applied,false);
 assert.equal((await applyVerifiedViktorCanonical(runtime,move,{sameEventMove:true})).applied,true);
 assert.equal(writes.length,1);assert.equal((await applyVerifiedViktorCanonical(runtime,move,{sameEventMove:true})).reason,'already-rescheduled');assert.equal(writes.length,1);
 master={...row,version:3,is_cancelled:1,journey_events_json:JSON.stringify(journey)};
 assert.equal((await applyVerifiedViktorCanonical(runtime,move,{sameEventMove:true})).reason,'human-cancellation-preserved');
 master={...row,version:3,pm_update_date_utc:'2026-12-02T18:00:00Z',journey_events_json:JSON.stringify(journey)};
 assert.equal((await applyVerifiedViktorCanonical(runtime,move,{sameEventMove:true})).applied,false);assert.equal(writes.length,1);
});
