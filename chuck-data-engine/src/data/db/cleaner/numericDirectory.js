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
export async function verifyCleanerOperationIdentity(env, {
  requesterSlackMemberId = "", clientAccount = "", requesterUserId = null, clientId = null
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
  const row = await dataDb(env).prepare(sql).bind(memberId,account).first();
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
    requesterSlackMemberId:memberId,clientAccount:account };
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
  workbookId, requesterSlackMemberId,headers=[],rows=[]
}={}) {
  if (!coeNumericDirectoryEnabled(env)) return {status:"disabled"};
  const id=clean(workbookId),member=clean(requesterSlackMemberId);
  if(!id||!member) throw new Error("COE workbook identity requires source workbook and owner.");
  // Existing snapshots are immutable. Never reinterpret an older workbook using
  // today's client ownership, including retries of pre-cutover Cleaner jobs.
  const prior=await coeDb(env).prepare(
    "SELECT client_id,client_resolution,requester_user_id FROM coe_workbook_identity_links WHERE workbook_id=?"
  ).bind(id).first();
  if(prior)return {status:prior.client_resolution,requesterUserId:prior.requester_user_id,clientId:prior.client_id};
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
  // Store the assigned COE at first verification, separately from the actual
  // workbook creator. The current owner may change later; this record cannot.
  // No owner is inferred from names or from the current owner of an old file.
  let assignedUserId=null;
  if(clientId&&clientResolution==="MATCHED_ACCOUNT_KEY"){
    const owner=await dataDb(env).prepare(
      "SELECT user_id FROM client_team_assignments WHERE client_id=? AND responsibility='COE' AND effective_to_utc IS NULL LIMIT 2"
    ).bind(clientId).all();
    if(owner.results?.length===1)assignedUserId=positive(owner.results[0].user_id);
  }
  const statements=[
    coeDb(env).prepare(`
      INSERT INTO coe_workbook_identity_links
        (workbook_id,requester_slack_member_id,requester_user_id,
         client_account_key,client_id,owner_resolution,client_resolution)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(workbook_id) DO NOTHING
    `).bind(id,member,userId,key,clientId,
      userId?"MATCHED_USER_ID":"UNRESOLVED_USER_ID",clientResolution),
    coeDb(env).prepare(`
      INSERT INTO coe_workbook_assignment_snapshots
        (workbook_id,client_id,assigned_coe_user_id,assignment_resolution)
      VALUES (?,?,?,?) ON CONFLICT(workbook_id) DO NOTHING
    `).bind(id,clientId,assignedUserId,
      assignedUserId?"VERIFIED_AT_CREATION":"UNVERIFIED_AT_CREATION")
  ];
  // D1 batch is transactional: never leave the identity link without its
  // first-observation owner snapshot if the second write fails.
  await coeDb(env).batch(statements);
  return {status:clientResolution,requesterUserId:userId,clientId};
}
