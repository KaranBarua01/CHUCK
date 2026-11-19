import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reportDateCt, buildQboPilotMessage, buildMeetingPilotMessage, meetingOutcomeForDay
} from '../src/scheduling/parallelReports.js';

function meeting(id, booked_date, actual_date, fields={}) {
  return {
    id, qbo:'Meeting', booked_date, actual_date, account:'Client '+id,
    company_name:'Prospect '+id, source:'QFR', sdr_name:'SDR One',
    sdr_member_id:'U0B0T2WAKDF', coe_name:'COE One', coe_member_id:'',
    meeting_datetime_ct:actual_date+'T10:00:00',
    meeting_datetime_ist:actual_date+'T21:30:00',
    verdict:null, event:null, canonical_status:'Needs Verdict Update',
    is_approved:1, is_show:0, is_no_show:0, is_cancelled:0, is_rescheduled:0,
    ...fields
  };
}
function fakeDb(data) {
  const snapshots=new Map();
  const queries=[];
  const db={
    data,snapshots,queries,
    prepare(sql) {
      const stmt={
        sql,values:[],
        bind(...v) {this.values=v;return this;},
        async all() {
          queries.push({sql:this.sql,values:this.values});
          if(this.sql.includes('q.booked_date BETWEEN ? AND ?')) {
            const [a,b]=this.values;
            const unique=new Map(data.filter(m=>['Meeting','NDA','RFQ'].includes(m.qbo)&&m.booked_date>=a&&m.booked_date<=b)
              .map(m=>[m.id,m]));
            return {results:[...unique.values()]};
          }
          if(this.sql.includes("WHERE q.qbo='Meeting' AND q.actual_date=?"))
            return {results:data.filter(m=>m.qbo==='Meeting'&&m.actual_date===this.values[0])};
          if(this.sql.includes('FROM chuck_report_sod_meetings snap')) {
            const result=[...snapshots.values()].filter(s=>s.business_date===this.values[0])
              .map(s=>{
                const current=data.find(m=>m.id===s.id);
                return current?{...s,...current}:{...s,actual_date:null};
              });
            return {results:result};
          }
          throw Error('Unexpected SQL read: '+this.sql.slice(0,140));
        }
      };
      return stmt;
    },
    async batch(commands) {
      for(const stmt of commands) {
        assert.match(stmt.sql,/INSERT OR IGNORE INTO chuck_report_sod_meetings/);
        const [business_date,id,account,company_name,meeting_datetime_ct,meeting_datetime_ist,sdr_name]=stmt.values;
        const key=business_date+'|'+id;
        if(!snapshots.has(key))snapshots.set(key,{
          business_date,id,account,company_name,meeting_datetime_ct,meeting_datetime_ist,sdr_name
        });
      }
      return commands.map(()=>({success:true,meta:{changes:1}}));
    }
  };
  return db;
}

test('all three reports use today in America/Chicago, not IST or UTC',()=>{
  assert.equal(reportDateCt(new Date('2026-11-19T00:30:00Z')),'2026-11-18');
  assert.equal(reportDateCt(new Date('2026-11-19T14:00:00Z')),'2026-11-19');
  assert.equal(reportDateCt(new Date('2026-07-14T04:30:00Z')),'2026-07-13');
  assert.equal(reportDateCt(new Date('2026-07-14T05:30:00Z')),'2026-07-14');
});

test('Management EOD counts Meeting + NDA + RFQ by booked_date, not actual_date',async()=>{
  const d=fakeDb([
    meeting('A1','2026-11-19','2026-11-25'),
    meeting('A2','2026-11-19','2026-11-19',{is_approved:0}),
    meeting('A3','2026-11-18','2026-11-19'),
    {...meeting('NDA1','2026-11-19','2026-12-01'),qbo:'NDA',is_approved:0},
    {...meeting('RFQ1','2026-11-19','2026-12-09'),qbo:'RFQ',is_approved:0},
    {...meeting('NDA2','2026-11-18','2026-11-19'),qbo:'NDA',is_approved:0},
    {...meeting('OTHER','2026-11-19','2026-11-19'),qbo:'Other'}
  ]);
  const msg=await buildQboPilotMessage(d,'2026-11-19');
  assert.match(msg,/MANAGEMENT EOD/);
  assert.match(msg,/Total QBOs generated today: 4/);
  assert.match(msg,/Meetings: 2 \| NDAs: 1 \| RFQs: 1/);
  assert.match(msg,/Meeting approvals: 1 approved \| 1 not approved/);
  for(const id of ['A1','A2','NDA1','RFQ1']) assert.match(msg,new RegExp('\\['+id+'\\]'));
  assert.match(msg,/NDA for Client NDA1/);
  assert.match(msg,/RFQ for Client RFQ1/);
  assert.doesNotMatch(msg,/\[A3\]|\[NDA2\]|\[OTHER\]/);
  const sql=d.queries[0].sql;
  assert.match(sql,/q\.booked_date BETWEEN \? AND \?/);
  assert.match(sql,/q\.qbo IN \('Meeting','NDA','RFQ'\)/);
  assert.doesNotMatch(sql,/achievement_date/);
  assert.doesNotMatch(sql,/q\.actual_date\s*(?:=|BETWEEN)/);
});

test('OPS SOD counts Meeting actual_date even when booked earlier; saves lineup IDs',async()=>{
  const d=fakeDb([
    meeting('A1','2026-11-17','2026-11-19'),
    meeting('A2','2026-11-18','2026-11-19',{is_approved:0}),
    meeting('A3','2026-11-19','2026-11-20'),
    {...meeting('NDA1','2026-11-18','2026-11-19'),qbo:'NDA'}
  ]);
  const msg=await buildMeetingPilotMessage(d,'2026-11-19','meetings');
  assert.match(msg,/OPS SOD/);
  assert.match(msg,/Total meetings aligned today: 2/);
  assert.match(msg,/Approved: 1 \| Not approved: 1/);
  assert.match(msg,/\[A1\]/);
  assert.match(msg,/\[A2\]/);
  assert.doesNotMatch(msg,/\[A3\]|\[NDA1\]/);
  assert.equal(d.snapshots.size,2);
  assert.match(d.queries[0].sql,/q\.actual_date=\?/);
  assert.doesNotMatch(d.queries[0].sql,/booked_date/);
});

test('OPS EOD includes moved SOD meetings and later same-date additions with exact outcome counts',async()=>{
  const d=fakeDb([
    meeting('SHOW','2026-11-16','2026-11-19',{verdict:'Show',is_show:1}),
    meeting('NOSHOW','2026-11-18','2026-11-19',{verdict:'No Show',is_no_show:1}),
    meeting('MOVE','2026-11-18','2026-11-19'),
    meeting('CANCEL','2026-11-18','2026-11-19',{verdict:'Cancelled',is_cancelled:1}),
    meeting('TOMORROW','2026-11-19','2026-11-20')
  ]);
  await buildMeetingPilotMessage(d,'2026-11-19','meetings');
  assert.equal(d.snapshots.size,4);
  d.data.find(m=>m.id==='MOVE').actual_date='2026-11-23';
  d.data.push(meeting('LATE','2026-11-19','2026-11-19',{is_approved:0}));
  const msg=await buildMeetingPilotMessage(d,'2026-11-19','outcomes');
  assert.match(msg,/OPS EOD/);
  assert.match(msg,/Total meetings aligned \/ due for outcome: 5/);
  assert.match(msg,/Show: 1 \| No Show: 1/);
  assert.match(msg,/Rescheduled: 1 \| Cancelled: 1 \| Outcome pending: 1/);
  assert.match(msg,/\[MOVE\].*Rescheduled.*New date: 2026-11-23/);
  assert.match(msg,/\[LATE\].*Pending/);
  assert.match(msg,/Morning lineup: 4 \| Added later today: 1/);
  assert.doesNotMatch(msg,/\[TOMORROW\]/);
});

test('cancellation beats legacy no-show label; completed rescheduled meeting is Show',()=>{
  assert.equal(meetingOutcomeForDay({verdict:'Cancelled',is_no_show:1},'2026-11-19'),'Cancelled');
  assert.equal(meetingOutcomeForDay({verdict:'Show',is_rescheduled:1},'2026-11-19'),'Show');
  assert.equal(meetingOutcomeForDay({verdict:null,is_rescheduled:0,actual_date:'2026-11-20'},'2026-11-19'),'Rescheduled');
  assert.equal(meetingOutcomeForDay({verdict:null,is_no_show:0},'2026-11-19'),'Pending');
});
