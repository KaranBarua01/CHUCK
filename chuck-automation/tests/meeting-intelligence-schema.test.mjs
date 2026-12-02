import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

test('MIS additive migration preserves old rows and explicit-column legacy writes; external evidence is absent by default', () => {
  const db=new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE qbo_activity(response_id INTEGER PRIMARY KEY,qbo_type TEXT NOT NULL,journey_events_json TEXT DEFAULT '[]',version INTEGER DEFAULT 1); INSERT INTO qbo_activity(response_id,qbo_type) VALUES(1038,'Meeting');");
    const sql=readFileSync(new URL('../migrations/qbo-activity-meeting-intelligence-20261202.sql',import.meta.url),'utf8');
    db.exec(sql);
    const keys=['invitation_state_json','calendar_state_json','communication_state_json','external_sync_at_utc'];
    const row=db.prepare('SELECT * FROM qbo_activity WHERE response_id=1038').get();
    for(const key of keys)assert.equal(row[key],null);
    assert.equal(row.version,1);assert.equal(row.journey_events_json,'[]');
    db.exec("INSERT INTO qbo_activity(response_id,qbo_type) VALUES(1039,'Meeting'); UPDATE qbo_activity SET version=2 WHERE response_id=1039;");
    for(const key of keys.slice(0,3)){
      const set=db.prepare('UPDATE qbo_activity SET '+key+'=? WHERE response_id=1038');
      for(const bad of ['not-json','[]','true','null'])assert.throws(()=>set.run(bad));
      set.run('{"schema_version":1}');set.run(null);
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM qbo_activity').get().n,2);
  }finally{db.close();}
});
