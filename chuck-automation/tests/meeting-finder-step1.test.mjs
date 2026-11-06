import test from "node:test";
import assert from "node:assert/strict";
import { isMeetingLookupShape, parseMeetingDate, resolveMeetingLookup, requestedMeetingDetail, meetingOptionLine, meetingTimeLabel } from "../src/features/shared/meetingFinderCore.js";
import { readMeetingsForDate, readKnownClientNames } from "../src/data/db/qbo/meetingFinder.js";
const rows=[
 {id:"889",account:"Focal Point",company_name:"Kelvin Manufacturing",prospect_name:"Kelvin Ross",actual_date:"2026-11-06",meeting_datetime_ct:"2026-11-06T14:30:00",canonical_status:"Scheduled"},
 {id:"900",account:"Focal Point",company_name:"Kelvin Manufacturing",prospect_name:"Kelvin Ross",actual_date:"2026-11-06",meeting_datetime_ct:"2026-11-06T16:30:00"},
 {id:"901",account:"Corey",company_name:"Acme",prospect_name:"Jane Doe",actual_date:"2026-11-06"},
 {id:"902",account:"Corey Associates",company_name:"Acme",prospect_name:"Sam Doe",actual_date:"2026-11-06"}
];
const now=Date.parse("2026-11-06T12:00:00Z");
test("today uses Central Time, not server UTC",()=>{
 assert.equal(parseMeetingDate("Focal Point Kelvin",Date.parse("2026-11-06T03:00:00Z")).date,"2026-11-05");
 assert.equal(parseMeetingDate("Focal Point Kelvin",now).date,"2026-11-06");
 assert.equal(parseMeetingDate("yesterday",now).date,"2026-11-05");
 assert.equal(parseMeetingDate("tomorrow",now).date,"2026-11-07");
});
test("specific dates and weekdays are deterministic and invalid dates fail closed",()=>{
 assert.equal(parseMeetingDate("on 2026-11-04",now).date,"2026-11-04");
 assert.equal(parseMeetingDate("on 11/04/2026",now).date,"2026-11-04");
 assert.equal(parseMeetingDate("Nov 4, 2026",now).date,"2026-11-04");
 assert.equal(parseMeetingDate("last Friday",now).date,"2026-10-30");
 assert.equal(parseMeetingDate("next Friday",now).date,"2026-11-13");
 assert.equal(parseMeetingDate("2026-02-30",now).understood,false);
 assert.equal(parseMeetingDate("some time last month",now).understood,false);
});
test("duplicate meetings never produce a guessed identity",()=>{
 const result=resolveMeetingLookup("Focal Point Kelvin",rows);
 assert.deepEqual(result.accountNames,["Focal Point"]);
 assert.equal(result.prospectQuery,"kelvin");
 assert.deepEqual(result.matches.map(r=>r.id),["889","900"]);
});
test("company and contact matches support scoped lookup",()=>{
 assert.deepEqual(resolveMeetingLookup("Corey Jane",rows).matches.map(r=>r.id),["901"]);
 assert.deepEqual(resolveMeetingLookup("Corey Associates Acme",rows).matches.map(r=>r.id),["902"]);
 assert.deepEqual(resolveMeetingLookup("Corey Acme",rows).accountNames,["Corey"]);
});
test("known client without today meetings does not return historical ID",()=>{
 const result=resolveMeetingLookup("Focal Point Kelvin",[],["Focal Point"]);
 assert.deepEqual(result.accountNames,["Focal Point"]);assert.equal(result.matches.length,0);
});
test("explicit prospect lookup works; generic requests do not claim route",()=>{
 assert.deepEqual(resolveMeetingLookup("find meeting with Jane",rows).matches.map(r=>r.id),["901"]);
 assert.equal(isMeetingLookupShape("find meeting with Jane"),true);
 assert.equal(isMeetingLookupShape("Focal Point Kelvin yesterday"),true);
 assert.equal(isMeetingLookupShape("Good morning Pedro"),false);
 assert.equal(isMeetingLookupShape("How many meetings for Focal Point this month?"),false);
 assert.equal(isMeetingLookupShape("meeting status check Focal Point"),false);
});
test("date-qualified possessive phrase can match prospect",()=>{
 assert.deepEqual(resolveMeetingLookup("Kelvin's meeting for Focal Point today",rows).matches.map(r=>r.id),["889","900"]);
});
test("summary/full card options and CT labeling",()=>{
 assert.equal(requestedMeetingDetail("call summary for Focal Point Kelvin"),"summary");
 assert.equal(requestedMeetingDetail("recording for Focal Point Kelvin"),"recording");
 assert.equal(requestedMeetingDetail("full card for Focal Point Kelvin"),"full");
 assert.match(meetingOptionLine(rows[0]),/\[889\]/);
 assert.equal(meetingTimeLabel(rows[0]),"2:30 PM CT");
});
test("D1 query scopes date and Meeting type and applies bound limit",async()=>{
 let sql="",params=[];
 const env={CHUCK_DATA_DB:{prepare(query){sql=query;return {bind(...values){params=values;return this;},async all(){return {results:rows.slice(0,2)};}};}}};
 const got=await readMeetingsForDate(env,"2026-11-06");
 assert.equal(got.length,2);
 assert.match(sql,/record_type\s*=\s*'Meeting'\s+AND\s+actual_date\s*=\s*\?/);
 assert.deepEqual(params,["2026-11-06",501]);
 await assert.rejects(readMeetingsForDate(env,"2026-11-6"),/Invalid meeting date/);
 await assert.rejects(readMeetingsForDate({},"2026-11-06"),/binding/);
});
test("client directory uses D1 only",async()=>{
 let sql="";
 const env={CHUCK_DATA_DB:{prepare(query){sql=query;return {async all(){return {results:[{account:"Focal Point"},{account:"Corey"}]};}};}}};
 assert.deepEqual(await readKnownClientNames(env),["Focal Point","Corey"]);
 assert.match(sql,/SELECT DISTINCT account/);
});
