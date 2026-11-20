import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
const sql=readFileSync(new URL('../../backups/private/2026-11-20/account_team_mapping_atl_backup_20261111.sql',import.meta.url),'utf8');
const columns='account,coe_member_id,sdr_member_id,apm_member_id,pm_member_id,updated_at,updated_by_member_id,active';
test('Stage 3 preserves the private 52-row ATL historical backup with a verified restore',()=>{
 assert.match(sql,/CREATE TABLE account_team_mapping_atl_backup_20261111/);
 assert.doesNotMatch(sql,/\b(?:DROP TABLE|DELETE FROM|UPDATE|ALTER TABLE)\b/i);
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(sql);
  const rows=db.prepare('SELECT '+columns+' FROM account_team_mapping_atl_backup_20261111 ORDER BY account COLLATE BINARY,coe_member_id COLLATE BINARY,sdr_member_id COLLATE BINARY').all();
  assert.equal(rows.length,52);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM account_team_mapping_atl_backup_20261111').get().n,52);
  const computed=createHash('sha256').update(JSON.stringify(rows),'utf8').digest('hex');
  assert.equal(computed,'2a7621d2191671402da8f7ada3fd2f27390595c76ddc71a00c1e1b6496a1f06e');
  assert.throws(()=>db.exec(sql),/already exists/i);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM account_team_mapping_atl_backup_20261111').get().n,52);
 }finally{db.close();}
});
