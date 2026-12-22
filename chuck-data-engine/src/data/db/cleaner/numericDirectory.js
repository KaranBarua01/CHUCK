// CHUCK Stage 3: verified numeric directory joins for COE operations.
// CHUCK_DATA_DB (injcoedb) owns the truth; COE_CLEANER_DB stores immutable
// cross-database observations, with NO invented client identities.
// Never use numeric identities as a replacement for existing authorization.
const clean = value => String(value ?? "").trim();
const positive = value => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
export function coeNumericDirectoryEnabled(env = {}) {
  return String(env.CHUCK_NUMERIC_ID_CLEANER_ENABLED || "").toLowerCase() === "true";
}
function dataDb(env) {
  const db = env?.CHUCK_DATA_DB;
  if (!db || typeof db.prepare !== "function") throw new Error("Canonical CHUCK directory D1 binding unavailable.");
  return db;
}
function coeDb(env) {
  const db = env?.COE_CLEANER_DB;
  if (!db || typeof db.prepare !== "function") throw new Error("COE Cleaner D1 binding unavailable.");
  return db;
}

/** Called by Data Engine before converting a single Cleaner RAW workbook.
 *  All checks are against CURRENT active COE ownership; legacy sessions with
 *  no numeric IDs may proceed only when their Slack/account assignment is
 *  independently and exactly verified by the directory.
 */
/** The two approved LYNX Super Admins (same identities as LYNX superadmin-policy.ts). */
export const SUPER_ADMIN_SLACK_IDS = Object.freeze(["U0AVDCE4CNB", "U0BGWJ4LFBM"]);
const COE_CLIENT_SQL = canonical => canonical
  ? "EXISTS(SELECT 1 FROM v_canonical_coe_scope_current s WHERE s.client_id=cr.client_id)"
  : "EXISTS(SELECT 1 FROM account_team_mapping a WHERE a.active=1 AND a.account=cr.account_key AND trim(coalesce(a.coe_member_id,''))<>'')";

/** LYNX-only: a verified Super Admin (approved Slack ID, active identity and org
 * row, unrevoked lynx.admin and full-admin grants) may run the Cleaner for any
 * active client that has a COE. The Super Admin stays the recorded actor. */
export async function verifySuperAdminCleanerIdentity(env, { requesterSlackMemberId = "", clientAccount = "" } = {}) {
  const memberId = clean(requesterSlackMemberId), account = clean(clientAccount);
  if (!SUPER_ADMIN_SLACK_IDS.includes(memberId) || !account) return null;
  const canonical = String(env.CHUCK_CANONICAL_COE_SCOPE_ENABLED || "").toLowerCase() === "true" ||
    String(env.CHUCK_CANONICAL_OPS_READS_ENABLED || "").toLowerCase() === "true";
  const row = await dataDb(env).prepare(
    "SELECT u.user_id AS requester_user_id, cr.client_id FROM lynx_otp_identities i " +
    "JOIN lynx_admin_full_grants g ON g.public_id=i.public_id AND g.revoked_at_utc IS NULL " +
    "JOIN lynx_otp_access_grants ag ON ag.public_id=i.public_id AND ag.permission='lynx.admin' AND ag.revoked_at_utc IS NULL " +
    "JOIN org_people p ON p.member_id=i.slack_member_id AND p.active=1 " +
    "JOIN user_registry u ON u.slack_member_id=i.slack_member_id AND u.operational_active=1 " +
    "JOIN client_registry cr ON cr.account_key=? AND cr.operational_active=1 " +
    "WHERE i.slack_member_id=? AND i.active=1 AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0 " +
    "AND i.role<>'management' AND " + COE_CLIENT_SQL(canonical) + " LIMIT 1"
  ).bind(account, memberId).first();
  if (!row || !positive(row.requester_user_id) || !positive(row.client_id)) return null;
  return { requesterUserId: Number(row.requester_user_id), clientId: Number(row.client_id), requesterSlackMemberId: memberId, clientAccount: account, superAdmin: true };
}

export async function verifyCleanerOperationIdentity(env, {
  requesterSlackMemberId = "", clientAccount = "", requesterUserId = null, clientId = null, allowSuperAdmin = false
} = {}) {
  if (!coeNumericDirectoryEnabled(env)) return null;
  const memberId = clean(requesterSlackMemberId), account = clean(clientAccount);
  if (!memberId || !account) throw new Error("Cleaner requires a verified employee and client.");
  const canonicalMode =
    String(env.CHUCK_CANONICAL_COE_SCOPE_ENABLED || "").toLowerCase() === "true" ||
    String(env.CHUCK_CANONICAL_OPS_READS_ENABLED || "").toLowerCase() === "true";
  const sql = canonicalMode
    ? `SELECT user_id AS requester_user_id,client_id
         FROM v_canonical_coe_scope_current
        WHERE slack_member_id=? AND account=? LIMIT 1`
    : `SELECT ur.user_id AS requester_user_id, cr.client_id
         FROM account_team_mapping AS a
         JOIN org_people p ON p.member_id=a.coe_member_id AND p.active=1
         JOIN user_registry ur ON ur.slack_member_id=p.member_id
         JOIN client_registry cr ON cr.account_key=a.account
        WHERE a.active=1 AND a.coe_member_id=? AND a.account=? LIMIT 1`;
  let row = await dataDb(env).prepare(sql).bind(memberId,account).first(), superAdmin = false;
  if ((!row || !positive(row.requester_user_id) || !positive(row.client_id)) && allowSuperAdmin === true) {
    const admin = await verifySuperAdminCleanerIdentity(env, { requesterSlackMemberId: memberId, clientAccount: account });
    if (admin) { row = { requester_user_id: admin.requesterUserId, client_id: admin.clientId }; superAdmin = true; }
  }
  if (!row || !positive(row.requester_user_id) || !positive(row.client_id)) {
    throw new Error("Cleaner rejected an unverified or revoked COE/client mapping.");
  }
  if (requesterUserId != null && positive(requesterUserId) !== Number(row.requester_user_id)) {
    throw new Error("Cleaner requester numeric identity changed; restart the session.");
  }
  if (clientId != null && positive(clientId) !== Number(row.client_id)) {
    throw new Error("Cleaner client numeric identity changed; restart the session.");
  }
  return { requesterUserId:Number(row.requester_user_id),clientId:Number(row.client_id),
    requesterSlackMemberId:memberId,clientAccount:account,...(superAdmin?{superAdmin:true}:{}) };
}

/** Exact registry identity only, independent from employee role. */
export async function resolveKnownUserId(env, requesterSlackMemberId) {
  const memberId = clean(requesterSlackMemberId);
  if (!memberId) return null;
  const row = await dataDb(env).prepare(
    "SELECT user_id FROM user_registry WHERE slack_member_id=? LIMIT 1"
  ).bind(memberId).first();
  return positive(row?.user_id);
}

/** Cross-DB immutable operation owner snapshot for ALL COE data commands. */
export async function recordCoeDataJobIdentity(env,{jobId,requesterSlackMemberId}={}) {
  if (!coeNumericDirectoryEnabled(env)) return {status:"disabled"};
  const id=clean(jobId),member=clean(requesterSlackMemberId);
  if (!id||!member) throw new Error("COE job identity requires job and source member IDs.");
  const userId=await resolveKnownUserId(env,member);
  await coeDb(env).prepare(`
    INSERT INTO coe_job_identity_links
      (job_id,requester_slack_member_id,requester_user_id,owner_resolution)
    VALUES (?,?,?,?) ON CONFLICT(job_id) DO NOTHING
  `).bind(id,member,userId,userId?"MATCHED_USER_ID":"UNRESOLVED_USER_ID").run();
  return {status:userId?"MATCHED_USER_ID":"UNRESOLVED_USER_ID",requesterUserId:userId};
}

function normalizeHeader(value) {return clean(value).toLowerCase().replace(/[^a-z0-9]/g,"");}
function uniqueClientValues(headers,rows) {
  const index=(headers||[]).findIndex(value=>normalizeHeader(value)==="client");
  if(index<0)return [];
  const clients=new Set();
  for(const row of rows||[]) {
    const client=clean(Array.isArray(row)?row[index]:"");
    if(client)clients.add(client);
    if(clients.size>1)break;
  }
  return [...clients];
}

/** Snapshots a completed/parsed workbook's single-client identity if verified.
 *  A multi-client/blank workbook retains its original source labels with no
 *  invented client_id, never reassigns contact rows.
 */
export async function recordCoeWorkbookIdentity(env, {
  workbookId, requesterSlackMemberId,headers=[],rows=[],selectedClient=undefined
}={}) {
  if (!coeNumericDirectoryEnabled(env)) return {status:"disabled"};
  const id=clean(workbookId),member=clean(requesterSlackMemberId);
  if(!id||!member) throw new Error("COE workbook identity requires source workbook and owner.");
  // A Cleaner-generated workbook already has a directory-authorized client.
  // The output's Client column is only a consistency check, never the identity source.
  if(selectedClient!==undefined) {
    const selected=await verifyCleanerOperationIdentity(env,{
      requesterSlackMemberId:member,
      clientAccount:selectedClient?.clientAccount,
      requesterUserId:selectedClient?.requesterUserId,
      clientId:selectedClient?.clientId,
      allowSuperAdmin:selectedClient?.superAdmin===true
    });
    const indices=(headers||[]).map((h,i)=>normalizeHeader(h)==="client"?i:-1).filter(i=>i>=0);
    if((rows||[]).length && (indices.length!==1 || rows.some(row=>
      !Array.isArray(row) || clean(row[indices[0]]).toLowerCase()!==selected.clientAccount.toLowerCase()))) {
      throw new Error("Cleaner output Client column does not match the selected client. Clean again before importing.");
    }
    const db=coeDb(env);
    await db.prepare(`
      INSERT OR IGNORE INTO coe_workbook_identity_links
        (workbook_id,requester_slack_member_id,requester_user_id,client_account_key,
         client_id,owner_resolution,client_resolution,identity_version)
      VALUES (?,?,?,?,?,'MATCHED_USER_ID','MATCHED_ACCOUNT_KEY','numeric-id-v2-selected-client')
    `).bind(id,member,selected.requesterUserId,selected.clientAccount,selected.clientId).run();
    const saved=await db.prepare(`
      SELECT requester_slack_member_id,requester_user_id,client_id,client_resolution
      FROM coe_workbook_identity_links WHERE workbook_id=?
    `).bind(id).first();
    if(!saved || saved.requester_slack_member_id!==member ||
      Number(saved.requester_user_id)!==selected.requesterUserId ||
      Number(saved.client_id)!==selected.clientId || saved.client_resolution!=="MATCHED_ACCOUNT_KEY") {
      throw new Error("Cleaner workbook already has a conflicting immutable client identity.");
    }
    return {status:"MATCHED_ACCOUNT_KEY",requesterUserId:selected.requesterUserId,clientId:selected.clientId};
  }
  // Legacy DB_Upsert and already-queued imports retain their original exact
  // content-based resolver. Never infer a selected identity for those files.
  const userId=await resolveKnownUserId(env,member);
  const clients=uniqueClientValues(headers,rows);
  let clientId=null,clientResolution="",key=null;
  if(clients.length>1)clientResolution="MULTIPLE_CLIENTS";
  else if(!clients.length)clientResolution="MISSING_CLIENT";
  else {
    key=clients[0];
    const found=await dataDb(env).prepare(`
      SELECT client_id, source FROM v_identity_account_key_evidence
      WHERE normalized_key=lower(trim(?)) LIMIT 1
    `).bind(key).first();
    clientId=positive(found?.client_id);
    clientResolution=clientId?"MATCHED_ACCOUNT_KEY":"UNRESOLVED_CLIENT";
  }
  await coeDb(env).prepare(`
    INSERT OR IGNORE INTO coe_workbook_identity_links
      (workbook_id,requester_slack_member_id,requester_user_id,
       client_account_key,client_id,owner_resolution,client_resolution)
    VALUES (?,?,?,?,?,?,?)
  `).bind(id,member,userId,key,clientId,
    userId?"MATCHED_USER_ID":"UNRESOLVED_USER_ID",clientResolution).run();
  return {status:clientResolution,requesterUserId:userId,clientId};
}
