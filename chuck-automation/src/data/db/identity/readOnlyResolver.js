// Stage 1 canonical identity resolution: read-only, deterministic and internal-only.
// Not an authorization service. Never grant access based on numeric ID membership.
// Source keys remain intact; no fuzzy name matching or historical reattribution.

import { getMappingDb } from "../organization/store.js";

function nonempty(value) {
  return String(value ?? "").trim();
}

function positiveId(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const raw = String(value);
  if (!/^[1-9][0-9]*$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

async function first(db, sql, params = []) {
  return (await db.prepare(sql).bind(...params).first()) ?? null;
}

async function all(db, sql, params = []) {
  const rows = (await db.prepare(sql).bind(...params).all())?.results;
  return Array.isArray(rows) ? rows : [];
}

/** Resolve a verified Slack identity. Does NOT authorize the actor. */
export async function findUserBySlackMemberId(env, slackMemberId) {
  const id = nonempty(slackMemberId);
  if (!id) return null;
  return first(getMappingDb(env), `
    SELECT user_id, slack_member_id, display_name, identity_class,
           operational_team, operational_role, operational_active
      FROM v_identity_users_current WHERE slack_member_id = ? LIMIT 1
  `, [id]);
}

/** Resolve an internal numeric identity. Never use this for permissions. */
export async function findUserByNumericId(env, userId) {
  const id = positiveId(userId);
  if (id === null) return null;
  return first(getMappingDb(env), `
    SELECT user_id, slack_member_id, display_name, identity_class,
           operational_team, operational_role, operational_active
      FROM v_identity_users_current WHERE user_id = ? LIMIT 1
  `, [id]);
}

/** Exact account key, with a second explicitly ambiguity-checked normalized pass. */
export async function resolveClientByAccountKey(env, accountKey) {
  const key = nonempty(accountKey);
  if (!key) return { resolution: "MISSING_ACCOUNT", client: null };
  const db = getMappingDb(env);
  const exact = await first(db, `
    SELECT client_id, account_name, account_active, identity_class
      FROM v_identity_clients_current WHERE account_name = ? LIMIT 1
  `, [key]);
  if (exact) return { resolution: "MATCHED_ACCOUNT_KEY", client: exact };
  const options = await all(db, `
    SELECT client_id, account_name, account_active, identity_class
      FROM v_identity_clients_current
     WHERE lower(trim(account_name)) = lower(trim(?))
     ORDER BY client_id LIMIT 2
  `, [key]);
  if (!options.length) return { resolution: "UNMAPPED_ACCOUNT", client: null };
  if (options.length > 1) return { resolution: "AMBIGUOUS_ACCOUNT", client: null };
  return { resolution: "MATCHED_NORMALIZED_ACCOUNT_KEY", client: options[0] };
}

/** Shows names for humans and numeric IDs for backend joins. Current state only. */
export async function getCurrentEmployeeHierarchy(env, slackMemberId) {
  const key = nonempty(slackMemberId);
  if (!key) return null;
  return first(getMappingDb(env), `
    SELECT user_id, slack_member_id, display_name, role, team, active,
           manager_member_id, manager_user_id, manager_name, manager_resolution
      FROM v_identity_org_hierarchy_current
     WHERE slack_member_id = ? LIMIT 1
  `, [key]);
}

export async function getCurrentSdrReporting(env, slackMemberId) {
  const key = nonempty(slackMemberId);
  if (!key) return null;
  return first(getMappingDb(env), `
    SELECT sdr_member_id, sdr_user_id, sdr_name,
           atl_member_id, atl_user_id, atl_name,
           tl_member_id, tl_user_id, tl_name,
           active, resolution, updated_at
      FROM v_identity_sdr_hierarchy_current
     WHERE sdr_member_id = ? LIMIT 1
  `, [key]);
}

export async function listCurrentAccountAssignments(env, clientId) {
  const key = positiveId(clientId);
  if (key === null) return [];
  return all(getMappingDb(env), `
    SELECT client_id, account_name, assignment_role,
           slack_member_id, user_id, employee_name, resolution
      FROM v_identity_client_assignments_current
     WHERE client_id = ?
     ORDER BY assignment_role
  `, [key]);
}

/** Output is limited to counts: it must not expose personally identifiable details. */
export async function getIdentityStage1Coverage(env) {
  const db = getMappingDb(env);
  const categories = [
    ["users", "v_identity_users_current", "identity_class"],
    ["clients", "v_identity_clients_current", "identity_class"],
    ["manager", "v_identity_org_hierarchy_current", "manager_resolution"],
    ["sdr_hierarchy", "v_identity_sdr_hierarchy_current", "resolution"],
    ["account_assignments", "v_identity_client_assignments_current", "resolution"],
    ["qbo", "v_identity_qbo_client_current", "resolution"],
    ["qbo_intake_client", "v_identity_qbo_intake_current", "client_resolution"],
    ["qbo_intake_sdr", "v_identity_qbo_intake_current", "sdr_resolution"],
    ["sagi_workspaces", "v_identity_sagi_workspaces_current", "resolution"]
  ];
  const result = {};
  // Table and column names are intentionally hard-coded, never caller-derived.
  for (const [name, view, column] of categories) {
    result[name] = await all(db,
      `SELECT ${column} AS status, COUNT(*) AS records FROM ${view} GROUP BY ${column} ORDER BY ${column}`
    );
  }
  return result;
}
