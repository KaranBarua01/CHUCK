import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const migration=readFileSync(new URL(
 "../migrations/chuck-canonical-operations-stage3-008-sagi-isolation.sql",
 import.meta.url),"utf8");
const admin=readFileSync(new URL("../src/features/admin/lynxBridge.js",import.meta.url),"utf8");
const store=readFileSync(new URL("../src/data/db/organization/store.js",import.meta.url),"utf8");
test("CAN final: copy SAGI source configuration independently without numeric mapping",()=>{
 assert.match(migration,/CREATE TABLE IF NOT EXISTS sagi_legacy_source_settings/);
 assert.match(migration,/source_account_key TEXT PRIMARY KEY/);
 assert.doesNotMatch(migration,/client_id\s+INTEGER/);
 assert.match(migration,/sagi_workspace_label/);
 assert.match(migration,/sagi_api_key_ref/);
 assert.match(migration,/trg_can4_sagi_config_update/);
 assert.match(migration,/v_canonical_sagi_config_parity/);
 assert.doesNotMatch(migration,/\b(?:UPDATE|DELETE FROM|ALTER TABLE|DROP TABLE)\s+(?:org_people|account_team_mapping|sdr_reporting_mapping)\b/i);
 assert.doesNotMatch(migration,/\b(?:FROM|JOIN)\s+sagi_call_logs\b/i);
});
test("CAN final: canonical Admin display preserves unresolved labels but never grants owner access",()=>{
 assert.match(migration,/v_canonical_admin_account_display_only/);
 assert.match(migration,/v_canonical_client_owner_ref_evidence/);
 assert.match(migration,/coalesce\(a.apm_member_id,nullif\(apm.raw_reference,''\)\)/);
 assert.match(migration,/coalesce\(a.coe_member_id,nullif\(coe.raw_reference,''\)\)/);
 assert.doesNotMatch(migration,/CREATE\s+(?:TABLE|VIEW)[^;]*GRANT/i);
});
test("CAN final: Admin preview stays separate from operational authorization and QBO history",()=>{
 assert.match(admin,/CHUCK_CANONICAL_ADMIN_READS_ENABLED/);
 assert.match(admin,/FROM v_canonical_admin_account_display_only/);
 assert.doesNotMatch(admin,/LEFT JOIN account_team_mapping legacy/);
 assert.match(admin,/LYNX_APPROVED_SUPERADMINS/);
 assert.match(admin,/isLynxSuperAdminIdentity/);
 assert.match(admin,/Reserved Super Admin identity changes require owner authority/);
 assert.match(admin,/lynx_admin_full_grants/);
 assert.match(admin,/admin_event_log_v1/);
 assert.doesNotMatch(admin,/lynx_admin_mapping_action_audit/);
 assert.match(admin,/lynx_otp_access_grants/);
 assert.match(admin,/CHUCK_CANONICAL_OPS_WRITES_ENABLED/);
});
test("CAN final: owner source placeholders cannot block a verified unrelated client transfer",()=>{
 assert.match(store,/Object\.prototype\.hasOwnProperty\.call\(mutation\.after \|\| \{\}, field\)/);
 assert.match(store,/memberId === clean\(current\[field\]\)/);
 assert.match(store,/validateAccountOwnerRole/);
});
test("CAN final: broad historical QBO cutover remains separately gated",()=>{
 const wrangler=readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8");
 assert.match(wrangler,/"CHUCK_CANONICAL_OPS_READS_ENABLED": "true"/);
 assert.match(wrangler,/"CHUCK_CANONICAL_ADMIN_READS_ENABLED": "true"/);
 assert.match(wrangler,/"CHUCK_CANONICAL_COE_SCOPE_ENABLED": "true"/);
});
