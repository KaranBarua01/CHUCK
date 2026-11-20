// ======================================================
// CHUCK 3.9.97-ph1p0.5 - D1 MAPPING STORE
// ======================================================
// Small, deterministic read/write surface for Chuck's account/team mapping
// database. QFR Truth and Cleaner D1 are intentionally not dependencies here.
// ======================================================

import { normalizeOrgRole, teamForRole, accountFieldForRole, incompatibleAccountOwnerships, validateRoleTeam, validateManagerPair } from "../../../universal/organization/roles.js";
import { prepareCanonicalPersonStatements, prepareCanonicalClientStatements } from "./canonicalWriteStatements.js";

export function getMappingDb(env = {}) {
  const db = env?.CHUCK_DATA_DB;
  if (!db || typeof db.prepare !== "function") {
    throw new Error("CHUCK_DATA_DB D1 binding is not configured.");
  }
  return db;
}


// Controlled CAN Stage 2 read cutover. Static identifiers only: never
// construct SQL table names from user input. Source mappings remain writable
// during the compatibility window; D1 triggers keep canonical records synced.
export const canonicalOperationsReadsEnabled = env =>
  String(env?.CHUCK_CANONICAL_OPS_READS_ENABLED || "").toLowerCase() === "true";
function orgSource(env) {
  return canonicalOperationsReadsEnabled(env) ? "v_canonical_org_people_current" : "org_people";
}
function accountSource(env) {
  return canonicalOperationsReadsEnabled(env) ? "v_canonical_account_team_current" : "account_team_mapping";
}
function sdrSource(env) {
  return canonicalOperationsReadsEnabled(env) ? "v_canonical_sdr_reporting_current" : "sdr_reporting_mapping";
}

export async function getOrgPerson(env, memberId) {
  const db = getMappingDb(env);
  const id = clean(memberId);
  if (!id) return null;
  const row = await db.prepare(`
    SELECT member_id, name, email, team, role, manager_member_id, active,
           created_at, updated_at, updated_by_member_id
    FROM ${orgSource(env)}
    WHERE member_id = ?
    LIMIT 1
  `).bind(id).first();
  return row ? normalizeOrgPerson(row) : null;
}

export async function listOrgPeople(env, { team = "", role = "", activeOnly = false } = {}) {
  const db = getMappingDb(env);
  const clauses = [];
  const values = [];
  const normalizedTeam = clean(team).toUpperCase();
  const normalizedRole = normalizeOrgRole(role);
  if (normalizedTeam) { clauses.push("team = ?"); values.push(normalizedTeam); }
  if (clean(role)) {
    if (!normalizedRole) return [];
    clauses.push("role = ?"); values.push(normalizedRole);
  }
  if (activeOnly) clauses.push("active = 1");
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const statement = db.prepare(`
    SELECT member_id, name, email, team, role, manager_member_id, active,
           created_at, updated_at, updated_by_member_id
    FROM ${orgSource(env)}
    ${where}
    ORDER BY team ASC, role ASC, name COLLATE NOCASE ASC, member_id ASC
  `);
  const result = values.length ? await statement.bind(...values).all() : await statement.all();
  return rowsFrom(result).map(normalizeOrgPerson);
}

export async function getOrgHierarchy(env, memberId) {
  const person = await getOrgPerson(env, memberId);
  if (!person) return { person: null, manager: null, subordinates: [] };
  const db = getMappingDb(env);
  const manager = person.manager_member_id ? await getOrgPerson(env, person.manager_member_id) : null;
  const result = await db.prepare(`
    SELECT member_id, name, email, team, role, manager_member_id, active,
           created_at, updated_at, updated_by_member_id
    FROM ${orgSource(env)}
    WHERE manager_member_id = ? AND active = 1
    ORDER BY name COLLATE NOCASE ASC, member_id ASC
  `).bind(person.member_id).all();
  return { person, manager, subordinates: rowsFrom(result).map(normalizeOrgPerson) };
}

export async function resolveOrgMember(env, memberId, expectedRole = "") {
  const id = clean(memberId);
  const person = await getOrgPerson(env, id);
  if (!person) return { ok: false, reason: `Organization member not found: ${id || "blank member"}.`, person: null };
  if (Number(person.active) !== 1) return { ok: false, reason: `${person.name || id} is inactive.`, person };
  const role = normalizeOrgRole(expectedRole);
  if (clean(expectedRole) && (!role || person.role !== role)) {
    return { ok: false, reason: `${person.name || id} must have role ${role || clean(expectedRole)}.`, person };
  }
  return { ok: true, reason: "", person };
}

export async function validateManagerAssignment(env, { memberId = "", role = "", managerMemberId = "" } = {}) {
  const normalizedRole = normalizeOrgRole(role);
  const existing = await getOrgPerson(env, memberId);
  const person = existing || { member_id: clean(memberId), role: normalizedRole, team: teamForRole(normalizedRole), active: 1 };
  person.role = normalizedRole || person.role;
  person.team = teamForRole(person.role) || person.team;
  const manager = clean(managerMemberId) ? await getOrgPerson(env, managerMemberId) : null;
  const basic = validateManagerPair(person, manager);
  if (!basic.ok) return { ...basic, manager };
  if (!manager) return { ok: true, reason: "", manager: null };

  const visited = new Set([clean(person.member_id)]);
  let cursor = manager;
  while (cursor) {
    const id = clean(cursor.member_id);
    if (!id) break;
    if (visited.has(id)) return { ok: false, reason: "Manager assignment would create an organization cycle.", manager };
    visited.add(id);
    cursor = clean(cursor.manager_member_id) ? await getOrgPerson(env, cursor.manager_member_id) : null;
  }
  return { ok: true, reason: "", manager };
}

export async function getPersonDependencies(env, memberId) {
  const db = getMappingDb(env);
  const id = clean(memberId);
  if (!id) return { accounts: [], subordinates: [] };
  const accountResult = await db.prepare(`
    SELECT account, coe_member_id, sdr_member_id, apm_member_id, pm_member_id, active
    FROM ${accountSource(env)}
    WHERE active = 1
      AND (coe_member_id = ? OR sdr_member_id = ? OR apm_member_id = ? OR pm_member_id = ?)
    ORDER BY account COLLATE NOCASE ASC
  `).bind(id, id, id, id).all();
  const subordinateResult = await db.prepare(`
    SELECT member_id, name, email, team, role, manager_member_id, active,
           created_at, updated_at, updated_by_member_id
    FROM ${orgSource(env)}
    WHERE manager_member_id = ? AND active = 1
    ORDER BY name COLLATE NOCASE ASC, member_id ASC
  `).bind(id).all();
  return {
    accounts: rowsFrom(accountResult).map(normalizeAccountRow),
    subordinates: rowsFrom(subordinateResult).map(normalizeOrgPerson)
  };
}

const ACCOUNT_OWNER_ROLE_BY_FIELD = Object.freeze({
  sdr_member_id: "SDR",
  coe_member_id: "COE",
  apm_member_id: "APM",
  pm_member_id: "PM"
});

export async function validateAccountOwnerRole(env, field, memberId) {
  const normalizedField = clean(field);
  const expectedRole = ACCOUNT_OWNER_ROLE_BY_FIELD[normalizedField];
  if (!expectedRole) return { ok: false, reason: `Unsupported account owner field: ${normalizedField || "blank"}.`, person: null };
  const id = normalizeOwnerMemberId(memberId);
  if (!id) return { ok: true, reason: "", person: null };
  const person = await getOrgPerson(env, id);
  if (!person) return { ok: false, reason: `${expectedRole} owner ${id} is not present in org_people.`, person: null };
  if (Number(person.active) !== 1) return { ok: false, reason: `${person.name || id} is inactive and cannot be assigned as ${expectedRole}.`, person };
  if (accountFieldForRole(person.role) !== normalizedField) return { ok: false, reason: `${person.name || id} must have role ${normalizedField === "coe_member_id" ? "COE or COE_ATL" : expectedRole} for ${normalizedField}.`, person };
  return { ok: true, reason: "", person };
}

export async function listPersonMappingHistory(env, memberId, { limit = 20 } = {}) {
  const db = getMappingDb(env);
  const id = clean(memberId);
  if (!id) return [];
  const safeLimit = Math.min(100, Math.max(1, Number(limit || 20)));
  const result = await db.prepare(`
    SELECT change_id, entity_type, entity_key, action, field_name, old_value, new_value, changed_by_member_id, changed_at
    FROM mapping_audit_log
    WHERE entity_key = ? AND entity_type IN ('person','sdr')
    ORDER BY changed_at DESC
    LIMIT ${safeLimit}
  `).bind(id).all();
  return rowsFrom(result);
}

export async function findOrgConflicts(env) {
  const people = await listOrgPeople(env, { activeOnly: false });
  const activePeople = people.filter(person => Number(person.active) === 1);
  const byId = new Map(people.map(person => [person.member_id, person]));
  const conflicts = [];

  for (const person of activePeople) {
    if (!validateRoleTeam(person.team, person.role)) {
      conflicts.push({ code: "ORG_ROLE_TEAM", member_id: person.member_id, message: `${person.member_id} has invalid team/role combination ${person.team}/${person.role}.` });
      continue;
    }
    const manager = person.manager_member_id ? byId.get(person.manager_member_id) || null : null;
    const pair = validateManagerPair(person, manager);
    if (!pair.ok) conflicts.push({ code: "ORG_MANAGER_ROLE", member_id: person.member_id, message: pair.reason });

    const visited = new Set([person.member_id]);
    let cursor = manager;
    while (cursor) {
      if (visited.has(cursor.member_id)) {
        conflicts.push({ code: "ORG_MANAGER_CYCLE", member_id: person.member_id, message: `${person.member_id} is part of a manager cycle.` });
        break;
      }
      visited.add(cursor.member_id);
      cursor = cursor.manager_member_id ? byId.get(cursor.manager_member_id) || null : null;
    }
  }

  const accounts = await listAccountMappings(env, { activeOnly: true });
  for (const account of accounts) {
    for (const field of Object.keys(ACCOUNT_OWNER_ROLE_BY_FIELD)) {
      const memberId = clean(account[field]);
      if (!memberId) continue;
      const check = await validateAccountOwnerRole(env, field, memberId);
      if (!check.ok) conflicts.push({ code: "ACCOUNT_OWNER_ROLE", account: account.account, field, member_id: memberId, message: `${account.account} ${ACCOUNT_OWNER_ROLE_BY_FIELD[field]} owner is not an active ${ACCOUNT_OWNER_ROLE_BY_FIELD[field]}.` });
    }
  }

  const sdrPeople = activePeople.filter(person => person.role === "SDR");
  for (const sdr of sdrPeople) {
    const compat = await getSdrMapping(env, sdr.member_id);
    const atl = sdr.manager_member_id ? byId.get(sdr.manager_member_id) || null : null;
    const tl = atl?.manager_member_id ? byId.get(atl.manager_member_id) || null : null;
    const drift = !compat
      || clean(compat.sdr_name) !== clean(sdr.name)
      || clean(compat.sdr_email) !== clean(sdr.email)
      || clean(compat.atl_member_id) !== clean(atl?.member_id)
      || clean(compat.atl_name) !== clean(atl?.name)
      || clean(compat.atl_email) !== clean(atl?.email)
      || clean(compat.tl_member_id) !== clean(tl?.member_id)
      || clean(compat.tl_name) !== clean(tl?.name)
      || clean(compat.tl_email) !== clean(tl?.email)
      || Number(compat.active) !== Number(sdr.active);
    if (drift) conflicts.push({ code: "SDR_COMPATIBILITY_DRIFT", member_id: sdr.member_id, message: "SDR compatibility hierarchy differs from org_people hierarchy." });
  }

  return conflicts.sort((a, b) => {
    const left = `${a.code}|${a.account || ""}|${a.member_id || ""}|${a.field || ""}`;
    const right = `${b.code}|${b.account || ""}|${b.member_id || ""}|${b.field || ""}`;
    return left.localeCompare(right);
  });
}

export async function listAccountMappings(env, { activeOnly = false } = {}) {
  const db = getMappingDb(env);
  const where = activeOnly ? "WHERE active = 1" : "";
  const result = await db.prepare(`
    SELECT account, coe_member_id, sdr_member_id, apm_member_id, pm_member_id,
           updated_at, updated_by_member_id, active
    FROM ${accountSource(env)}
    ${where}
    ORDER BY account COLLATE NOCASE ASC
  `).all();
  return rowsFrom(result).map(normalizeAccountRow);
}

export async function getAccountMapping(env, account) {
  const db = getMappingDb(env);
  const value = clean(account);
  if (!value) return null;
  const row = await db.prepare(`
    SELECT account, coe_member_id, sdr_member_id, apm_member_id, pm_member_id,
           updated_at, updated_by_member_id, active
    FROM ${accountSource(env)}
    WHERE LOWER(TRIM(account)) = LOWER(TRIM(?))
    LIMIT 1
  `).bind(value).first();
  return row ? normalizeAccountRow(row) : null;
}

export async function listSdrMappings(env, { activeOnly = false } = {}) {
  const db = getMappingDb(env);
  const where = activeOnly ? "WHERE active = 1" : "";
  const result = await db.prepare(`
    SELECT sdr_member_id, sdr_name, sdr_email,
           atl_member_id, atl_name, atl_email,
           tl_member_id, tl_name, tl_email,
           active, updated_at
    FROM ${sdrSource(env)}
    ${where}
    ORDER BY sdr_name COLLATE NOCASE ASC, sdr_member_id ASC
  `).all();
  return rowsFrom(result).map(normalizeSdrRow);
}

export async function getSdrMapping(env, memberOrName) {
  const db = getMappingDb(env);
  const value = clean(memberOrName);
  if (!value) return null;
  const row = await db.prepare(`
    SELECT sdr_member_id, sdr_name, sdr_email,
           atl_member_id, atl_name, atl_email,
           tl_member_id, tl_name, tl_email,
           active, updated_at
    FROM ${sdrSource(env)}
    WHERE sdr_member_id = ? OR LOWER(TRIM(sdr_name)) = LOWER(TRIM(?))
    LIMIT 1
  `).bind(value, value).first();
  return row ? normalizeSdrRow(row) : null;
}

export async function resolveAccountTeamFromD1(env, account) {
  const db = getMappingDb(env);
  const value = clean(account);
  if (!value) return null;
  const row = await db.prepare(`
    SELECT
      a.account,
      a.coe_member_id,
      a.sdr_member_id,
      a.apm_member_id,
      a.pm_member_id,
      a.active,
      a.updated_at,
      a.updated_by_member_id,
      s.sdr_name,
      s.sdr_email,
      s.atl_member_id,
      s.atl_name,
      s.atl_email,
      s.tl_member_id,
      s.tl_name,
      s.tl_email,
      s.active AS sdr_active,
      coe.name AS coe_name,
      coe.email AS coe_email,
      apm.name AS apm_name,
      apm.email AS apm_email,
      pm.name AS pm_name,
      pm.email AS pm_email,
      CASE
        WHEN apm.active = 1 AND apm.role = 'APM' AND pm.active = 1 AND pm.role = 'PM'
        THEN pm.member_id
        ELSE NULL
      END AS derived_pm_member_id
    FROM ${accountSource(env)} a
    LEFT JOIN ${sdrSource(env)} s
      ON s.sdr_member_id = a.sdr_member_id
    LEFT JOIN ${orgSource(env)} coe
      ON coe.member_id = a.coe_member_id AND coe.active = 1
    LEFT JOIN ${orgSource(env)} apm
      ON apm.member_id = a.apm_member_id
    LEFT JOIN ${orgSource(env)} pm
      ON pm.member_id = apm.manager_member_id
    WHERE LOWER(TRIM(a.account)) = LOWER(TRIM(?))
    LIMIT 1
  `).bind(value).first();
  if (!row) return null;
  const accountRow = normalizeAccountRow(row);
  if (clean(row.derived_pm_member_id)) accountRow.pm_member_id = clean(row.derived_pm_member_id);
  return {
    ...accountRow,
    sdr_name: clean(row.sdr_name),
    sdr_email: clean(row.sdr_email),
    atl_member_id: clean(row.atl_member_id),
    atl_name: clean(row.atl_name),
    atl_email: clean(row.atl_email),
    tl_member_id: clean(row.tl_member_id),
    tl_name: clean(row.tl_name),
    tl_email: clean(row.tl_email),
    coe_name: clean(row.coe_name),
    coe_email: clean(row.coe_email),
    apm_name: clean(row.apm_name),
    apm_email: clean(row.apm_email),
    pm_name: clean(row.pm_name),
    pm_email: clean(row.pm_email),
    sdr_active: row.sdr_active == null ? null : toActive(row.sdr_active)
  };
}

export async function applyMappingMutation(env, mutation = {}, { changedByMemberId = "" } = {}) {
  const db = getMappingDb(env);
  const entityType = clean(mutation.entity_type);
  const entityKey = clean(mutation.entity_key);
  const action = clean(mutation.action);
  const changeId = clean(mutation.change_id);
  const actor = clean(changedByMemberId || mutation.requested_by_member_id);
  if (!changeId || !entityType || !entityKey || !action || !actor) {
    throw new Error("Mapping mutation is missing required identity fields.");
  }
  const changedAt = new Date().toISOString();

  if (entityType === "person" || (entityType === "account" && action === "owners-update")) {
    return applyOrganizationMutation(env, mutation, { changedByMemberId: actor });
  }

  if (entityType === "account") {
    if (action === "insert") return applyAccountInsert(db, mutation, actor, changedAt);
    if (action === "update") return applyAccountUpdate(db, mutation, actor, changedAt);
  }
  if (entityType === "sdr") {
    if (action === "insert") return applySdrInsert(db, mutation, actor, changedAt);
    if (action === "update") return applySdrUpdate(db, mutation, actor, changedAt);
  }
  throw new Error(`Unsupported mapping mutation: ${entityType}/${action}.`);
}

export async function listMappingHistory(env, { limit = 20, entityType = "", entityKey = "" } = {}) {
  const db = getMappingDb(env);
  const clauses = [];
  const values = [];
  if (clean(entityType)) { clauses.push("entity_type = ?"); values.push(clean(entityType)); }
  if (clean(entityKey)) { clauses.push("entity_key = ?"); values.push(clean(entityKey)); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const safeLimit = Math.min(100, Math.max(1, Number(limit || 20)));
  const statement = db.prepare(`
    SELECT change_id, entity_type, entity_key, action, field_name, old_value, new_value, changed_by_member_id, changed_at
    FROM mapping_audit_log
    ${where}
    ORDER BY changed_at DESC
    LIMIT ${safeLimit}
  `);
  const result = values.length ? await statement.bind(...values).all() : await statement.all();
  return rowsFrom(result);
}

export async function getMappingHealth(env) {
  const db = getMappingDb(env);
  const account = await db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN active = 0 THEN 1 ELSE 0 END) AS inactive,
      SUM(CASE WHEN TRIM(COALESCE(coe_member_id,'')) = '' THEN 1 ELSE 0 END) AS missing_coe,
      SUM(CASE WHEN TRIM(COALESCE(sdr_member_id,'')) = '' THEN 1 ELSE 0 END) AS missing_sdr,
      SUM(CASE WHEN TRIM(COALESCE(apm_member_id,'')) = '' THEN 1 ELSE 0 END) AS missing_apm,
      SUM(CASE WHEN TRIM(COALESCE(pm_member_id,'')) = '' THEN 1 ELSE 0 END) AS missing_pm
    FROM ${accountSource(env)}
  `).first();
  const sdr = await db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN active = 0 THEN 1 ELSE 0 END) AS inactive,
      SUM(CASE WHEN TRIM(COALESCE(sdr_email,'')) = '' THEN 1 ELSE 0 END) AS missing_sdr_email,
      SUM(CASE WHEN TRIM(COALESCE(atl_member_id,'')) = '' THEN 1 ELSE 0 END) AS missing_atl,
      SUM(CASE WHEN TRIM(COALESCE(atl_email,'')) = '' THEN 1 ELSE 0 END) AS missing_atl_email,
      SUM(CASE WHEN TRIM(COALESCE(tl_member_id,'')) = '' THEN 1 ELSE 0 END) AS missing_tl,
      SUM(CASE WHEN TRIM(COALESCE(tl_email,'')) = '' THEN 1 ELSE 0 END) AS missing_tl_email
    FROM ${sdrSource(env)}
  `).first();
  return {
    accounts: numericObject(account, ["total", "active", "inactive", "missing_coe", "missing_sdr", "missing_apm", "missing_pm"]),
    sdrs: numericObject(sdr, ["total", "active", "inactive", "missing_sdr_email", "missing_atl", "missing_atl_email", "missing_tl", "missing_tl_email"])
  };
}


export async function applyOrganizationMutation(env, mutation = {}, { changedByMemberId = "" } = {}) {
  const db = getMappingDb(env);
  if (typeof db.batch !== "function") throw new Error("CHUCK_DATA_DB D1 batch() is required for organization mutations.");
  const changeId = clean(mutation.change_id);
  const entityType = clean(mutation.entity_type);
  const entityKey = clean(mutation.entity_key);
  const action = clean(mutation.action);
  const actor = clean(changedByMemberId || mutation.requested_by_member_id);
  if (!changeId || !entityType || !entityKey || !action || !actor) throw new Error("Organization mutation is missing required identity fields.");

  const existingAudit = await db.prepare("SELECT change_id FROM mapping_audit_log WHERE change_id = ? LIMIT 1").bind(changeId).first();
  if (existingAudit) return { status: "idempotent", entity_type: entityType, entity_key: entityKey, action, change_id: changeId };

  if (entityType === "account" && action === "owners-update") {
    return applyAccountOwnersMutation(env, mutation, actor);
  }
  if (entityType !== "person") throw new Error(`Unsupported organization mutation: ${entityType}/${action}.`);
  return applyPersonOrganizationMutation(env, mutation, actor);
}

export async function syncSdrCompatibilityProjection(env, affectedMemberIds = []) {
  const db = getMappingDb(env);
  if (typeof db.batch !== "function") throw new Error("CHUCK_DATA_DB D1 batch() is required for SDR projection sync.");
  const changedAt = new Date().toISOString();
  const ids = await expandAffectedSdrIds(env, affectedMemberIds);
  const statements = await buildSdrProjectionStatements(env, ids, new Map(), changedAt);
  if (!statements.length) return { status: "idempotent", affected: 0 };
  await db.batch(statements);
  return { status: "updated", affected: statements.length };
}

async function applyPersonOrganizationMutation(env, mutation, actor) {
  const db = getMappingDb(env);
  const id = clean(mutation.entity_key || mutation.after?.member_id);
  const action = clean(mutation.action);
  const current = await getOrgPerson(env, id);
  const allowed = new Set(["add", "deactivate", "activate", "promote", "transfer", "manager-change", "update"]);
  if (!allowed.has(action)) throw new Error(`Unsupported person organization action: ${action}.`);
  if (action === "add" && current) throw new Error(`Organization member already exists: ${id}.`);
  if (action !== "add" && !current) throw new Error(`Organization member not found: ${id}.`);
  if (current && mutation.before && typeof mutation.before === "object" && Object.keys(mutation.before).length) {
    const currentSnapshot = personAuditSnapshot(current);
    const expectedSnapshot = personAuditSnapshot({ ...current, ...mutation.before, member_id: id });
    if (JSON.stringify(currentSnapshot) !== JSON.stringify(expectedSnapshot)) {
      throw new Error(`Organization mapping changed before authentication for ${id}; start the command again.`);
    }
  }

  const supplied = mutation.after && typeof mutation.after === "object" ? mutation.after : {};
  const after = normalizePersonMutationSnapshot({
    ...(current || {}),
    ...supplied,
    member_id: id,
    active: action === "deactivate" ? 0 : action === "activate" || action === "add" ? 1 : (supplied.active ?? current?.active ?? 1)
  });
  if (!after.name) throw new Error("Organization member name is required.");
  if (!after.role || !after.team || !validateRoleTeam(after.team, after.role)) throw new Error(`Invalid organization team/role combination: ${after.team || "blank"}/${after.role || "blank"}.`);
  if ((action === "add" || (!current?.email && after.role === "SDR" && current?.role !== "SDR")) && after.role === "SDR" && !after.email) {
    throw new Error("A new SDR requires an email address.");
  }

  if (Number(after.active) === 1) {
    const managerCheck = await validateManagerAssignment(env, { memberId: id, role: after.role, managerMemberId: after.manager_member_id });
    if (!managerCheck.ok) throw new Error(managerCheck.reason);
  }

  const changingRole = !!current && (current.role !== after.role || current.team !== after.team);
  const deactivating = !!current && Number(current.active) === 1 && Number(after.active) === 0;
  if (current && (deactivating || changingRole)) {
    const deps = await getPersonDependencies(env, id);
    // Compatible direct ownership survives a promotion (COE -> COE_ATL).
    // A deactivated employee or an incompatible target role cannot own accounts.
    const incompatibleOwners = incompatibleAccountOwnerships(deps.accounts, id,
      deactivating ? null : after.role);
    if (incompatibleOwners.length) throw new Error(`${current.name || id} still owns ${incompatibleOwners.length} incompatible active account mapping(s); reassign only those account owner dependencies first.`);
    if (deps.subordinates.length) throw new Error(`${current.name || id} still manages ${deps.subordinates.length} active subordinate(s); reassign subordinate dependencies first.`);
  }
  const changedAt = new Date().toISOString();
  // CAN: canonical + legacy projection + existing mapping audit are committed
  // atomically. Legacy triggers provide an independent compatibility backstop.
  const statements = env?.CHUCK_CANONICAL_OPS_WRITES_ENABLED === "true"
    ? prepareCanonicalPersonStatements(db,{after,actor,at:changedAt}) : [];
  if (!current) {
    statements.push(db.prepare(`
      INSERT INTO org_people
        (member_id, name, email, team, role, manager_member_id, active, created_at, updated_at, updated_by_member_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(id, after.name, nullable(after.email), after.team, after.role, nullable(after.manager_member_id), Number(after.active), changedAt, changedAt, actor));
  } else {
    statements.push(db.prepare(`
      UPDATE org_people
      SET name = ?, email = ?, team = ?, role = ?, manager_member_id = ?, active = ?, updated_at = ?, updated_by_member_id = ?
      WHERE member_id = ?
    `).bind(after.name, nullable(after.email), after.team, after.role, nullable(after.manager_member_id), Number(after.active), changedAt, actor, id));
  }

  const affectedIds = new Set([id]);
  if (current?.role === "ATL" || after.role === "ATL") {
    const hierarchy = current ? await getOrgHierarchy(env, id) : { subordinates: [] };
    for (const subordinate of hierarchy.subordinates) if (subordinate.role === "SDR") affectedIds.add(subordinate.member_id);
  }
  const overrides = new Map([[id, after]]);
  const compatStatements = await buildSdrProjectionStatements(env, [...affectedIds], overrides, changedAt);
  statements.push(...compatStatements);

  const beforeSnapshot = current ? personAuditSnapshot(current) : {};
  const afterSnapshot = personAuditSnapshot(after);
  statements.push(prepareAuditStatement(db, mutation, actor, changedAt, JSON.stringify(beforeSnapshot), JSON.stringify(afterSnapshot)));
  await db.batch(statements);

  const changed = !current || JSON.stringify(beforeSnapshot) !== JSON.stringify(afterSnapshot);
  return {
    status: !current ? "inserted" : changed ? "updated" : "idempotent",
    entity_type: "person",
    entity_key: id,
    action,
    old_value: JSON.stringify(beforeSnapshot),
    new_value: JSON.stringify(afterSnapshot),
    change_id: clean(mutation.change_id)
  };
}

async function applyAccountOwnersMutation(env, mutation, actor) {
  const db = getMappingDb(env);
  const account = clean(mutation.entity_key);
  const current = await getAccountMapping(env, account);
  if (!current) throw new Error(`Account mapping not found: ${account}.`);
  const ownerFields = ["coe_member_id", "sdr_member_id", "apm_member_id", "pm_member_id"];
  const expected = mutation.before && typeof mutation.before === "object" ? mutation.before : {};
  for (const field of ownerFields) {
    if (
      Object.prototype.hasOwnProperty.call(expected, field)
      && normalizeOwnerMemberId(expected[field]) !== normalizeOwnerMemberId(current[field])
    ) {
      throw new Error(`Mapping changed before authentication for ${account}.${field}; start the command again.`);
    }
  }
  const after = { ...current };
  for (const field of ownerFields) {
    if (Object.prototype.hasOwnProperty.call(mutation.after || {}, field)) {
      after[field] = normalizeOwnerMemberId(mutation.after[field]);
    }
  }
  // Unchanged legacy placeholders and unverified source references remain
  // inert evidence. Validate EVERY explicitly changed ownership field, but do
  // not block an unrelated verified transfer because another field is legacy.
  for (const field of ownerFields) {
    const memberId = clean(after[field]);
    if (!Object.prototype.hasOwnProperty.call(mutation.after || {}, field) ||
        memberId === clean(current[field]) || !memberId) continue;
    const check = await validateAccountOwnerRole(env, field, memberId);
    if (!check.ok) throw new Error(check.reason);
  }
  const beforeSnapshot = Object.fromEntries(ownerFields.map(field => [field, normalizeOwnerMemberId(current[field])]));
  const afterSnapshot = Object.fromEntries(ownerFields.map(field => [field, normalizeOwnerMemberId(after[field])]));
  const changedAt = new Date().toISOString();
  const statements = [
    ...(env?.CHUCK_CANONICAL_OPS_WRITES_ENABLED === "true"
      ? prepareCanonicalClientStatements(db,{account,after,actor,at:changedAt}) : []),
    db.prepare(`
      UPDATE account_team_mapping
      SET coe_member_id = ?, sdr_member_id = ?, apm_member_id = ?, pm_member_id = ?, updated_at = ?, updated_by_member_id = ?
      WHERE account = ?
    `).bind(nullable(afterSnapshot.coe_member_id), nullable(afterSnapshot.sdr_member_id), nullable(afterSnapshot.apm_member_id), nullable(afterSnapshot.pm_member_id), changedAt, actor, account),
    prepareAuditStatement(db, mutation, actor, changedAt, JSON.stringify(beforeSnapshot), JSON.stringify(afterSnapshot))
  ];
  await db.batch(statements);
  const changed = JSON.stringify(beforeSnapshot) !== JSON.stringify(afterSnapshot);
  return {
    status: changed ? "updated" : "idempotent",
    entity_type: "account",
    entity_key: account,
    action: "owners-update",
    old_value: JSON.stringify(beforeSnapshot),
    new_value: JSON.stringify(afterSnapshot),
    change_id: clean(mutation.change_id)
  };
}

async function expandAffectedSdrIds(env, memberIds) {
  const ids = new Set((Array.isArray(memberIds) ? memberIds : [memberIds]).map(clean).filter(Boolean));
  for (const id of [...ids]) {
    const person = await getOrgPerson(env, id);
    if (person?.role === "ATL") {
      const hierarchy = await getOrgHierarchy(env, id);
      for (const subordinate of hierarchy.subordinates) if (subordinate.role === "SDR") ids.add(subordinate.member_id);
    }
  }
  return [...ids];
}

async function buildSdrProjectionStatements(env, memberIds, overrides = new Map(), changedAt = new Date().toISOString()) {
  const db = getMappingDb(env);
  const statements = [];
  for (const idValue of [...new Set(memberIds.map(clean).filter(Boolean))]) {
    const authoritative = overrides.get(idValue) || await getOrgPerson(env, idValue);
    if (!authoritative || authoritative.role !== "SDR" || Number(authoritative.active) !== 1) {
      statements.push(db.prepare("UPDATE sdr_reporting_mapping SET active = 0, updated_at = ? WHERE sdr_member_id = ?").bind(changedAt, idValue));
      continue;
    }
    const atl = overrides.get(authoritative.manager_member_id) || await getOrgPerson(env, authoritative.manager_member_id);
    if (!atl || atl.role !== "ATL" || Number(atl.active) !== 1) throw new Error(`${authoritative.name || idValue} requires an active ATL before SDR compatibility can be synchronized.`);
    const tl = overrides.get(atl.manager_member_id) || await getOrgPerson(env, atl.manager_member_id);
    if (!tl || tl.role !== "TL" || Number(tl.active) !== 1) throw new Error(`${atl.name || atl.member_id} requires an active TL before SDR compatibility can be synchronized.`);
    statements.push(db.prepare(`
      INSERT INTO sdr_reporting_mapping
        (sdr_member_id, sdr_name, sdr_email, atl_member_id, atl_name, atl_email, tl_member_id, tl_name, tl_email, active, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(sdr_member_id) DO UPDATE SET
        sdr_name=excluded.sdr_name,
        sdr_email=excluded.sdr_email,
        atl_member_id=excluded.atl_member_id,
        atl_name=excluded.atl_name,
        atl_email=excluded.atl_email,
        tl_member_id=excluded.tl_member_id,
        tl_name=excluded.tl_name,
        tl_email=excluded.tl_email,
        active=1,
        updated_at=excluded.updated_at
    `).bind(authoritative.member_id, authoritative.name, nullable(authoritative.email), atl.member_id, atl.name, nullable(atl.email), tl.member_id, tl.name, nullable(tl.email), changedAt));
  }
  return statements;
}

function prepareAuditStatement(db, mutation, actor, changedAt, oldValue, newValue) {
  return db.prepare(`
    INSERT OR IGNORE INTO mapping_audit_log
      (change_id, entity_type, entity_key, action, field_name, old_value, new_value, changed_by_member_id, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(clean(mutation.change_id), clean(mutation.entity_type), clean(mutation.entity_key), clean(mutation.action), clean(mutation.field_name), String(oldValue ?? ""), String(newValue ?? ""), actor, changedAt);
}

function normalizePersonMutationSnapshot(value = {}) {
  return {
    member_id: clean(value.member_id),
    name: clean(value.name),
    email: clean(value.email),
    team: clean(value.team).toUpperCase(),
    role: normalizeOrgRole(value.role),
    manager_member_id: clean(value.manager_member_id),
    active: Number(value.active) === 1 ? 1 : 0,
    created_at: clean(value.created_at),
    updated_at: clean(value.updated_at),
    updated_by_member_id: clean(value.updated_by_member_id)
  };
}

function personAuditSnapshot(value = {}) {
  return {
    member_id: clean(value.member_id),
    name: clean(value.name),
    email: clean(value.email),
    team: clean(value.team).toUpperCase(),
    role: normalizeOrgRole(value.role),
    manager_member_id: clean(value.manager_member_id),
    active: Number(value.active) === 1 ? 1 : 0
  };
}

const ACCOUNT_UPDATE_FIELDS = new Set(["coe_member_id", "sdr_member_id", "apm_member_id", "pm_member_id", "active"]);
const SDR_PATCH_FIELDS = new Set(["sdr_email", "atl_member_id", "atl_name", "atl_email", "tl_member_id", "tl_name", "tl_email", "active"]);

async function applyAccountInsert(db, mutation, actor, changedAt) {
  const existing = await db.prepare("SELECT account FROM account_team_mapping WHERE account = ? LIMIT 1").bind(clean(mutation.entity_key)).first();
  if (!existing) {
    await db.prepare(`
      INSERT INTO account_team_mapping
        (account, coe_member_id, sdr_member_id, apm_member_id, pm_member_id, updated_at, updated_by_member_id, active)
      VALUES (?, NULL, NULL, NULL, NULL, ?, ?, 1)
    `).bind(clean(mutation.entity_key), changedAt, actor).run();
  }
  await insertMappingAudit(db, mutation, actor, changedAt, "", "1");
  return { status: existing ? "idempotent" : "inserted", entity_type: "account", entity_key: clean(mutation.entity_key), change_id: clean(mutation.change_id) };
}

async function applyAccountUpdate(db, mutation, actor, changedAt) {
  const field = clean(mutation.field_name);
  if (!ACCOUNT_UPDATE_FIELDS.has(field)) throw new Error(`Unsupported account mapping field: ${field || "blank"}.`);
  const key = clean(mutation.entity_key);
  const current = await db.prepare(`SELECT ${field} AS value FROM account_team_mapping WHERE account = ? LIMIT 1`).bind(key).first();
  if (!current) throw new Error(`Account mapping not found: ${key}.`);
  const currentValue = normalizeFieldValue(field, current.value);
  const expectedOld = normalizeFieldValue(field, mutation.old_value);
  const newValue = normalizeFieldValue(field, mutation.new_value);
  if (currentValue !== newValue && expectedOld !== "" && currentValue !== expectedOld) {
    throw new Error(`Mapping changed before authentication for ${key}.${field}; start the command again.`);
  }
  if (currentValue !== newValue) {
    await db.prepare(`UPDATE account_team_mapping SET ${field} = ?, updated_at = ?, updated_by_member_id = ? WHERE account = ?`)
      .bind(field === "active" ? Number(newValue) : nullable(newValue), changedAt, actor, key).run();
  }
  await insertMappingAudit(db, mutation, actor, changedAt, currentValue, newValue);
  return { status: currentValue === newValue ? "idempotent" : "updated", entity_type: "account", entity_key: key, field_name: field, old_value: currentValue, new_value: newValue, change_id: clean(mutation.change_id) };
}

async function applySdrInsert(db, mutation, actor, changedAt) {
  const record = mutation.record || {};
  const key = clean(record.sdr_member_id || mutation.entity_key);
  const required = ["sdr_name", "sdr_email", "atl_member_id", "atl_name", "atl_email", "tl_member_id", "tl_name", "tl_email"];
  if (!key || required.some(field => !clean(record[field]))) throw new Error("New SDR mapping is incomplete.");
  const existing = await db.prepare("SELECT sdr_member_id FROM sdr_reporting_mapping WHERE sdr_member_id = ? LIMIT 1").bind(key).first();
  if (!existing) {
    await db.prepare(`
      INSERT INTO sdr_reporting_mapping
        (sdr_member_id, sdr_name, sdr_email, atl_member_id, atl_name, atl_email, tl_member_id, tl_name, tl_email, active, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).bind(key, clean(record.sdr_name), clean(record.sdr_email), clean(record.atl_member_id), clean(record.atl_name), clean(record.atl_email), clean(record.tl_member_id), clean(record.tl_name), clean(record.tl_email), changedAt).run();
  }
  await insertMappingAudit(db, mutation, actor, changedAt, "", JSON.stringify({ ...record, active: 1 }));
  return { status: existing ? "idempotent" : "inserted", entity_type: "sdr", entity_key: key, change_id: clean(mutation.change_id) };
}

async function applySdrUpdate(db, mutation, actor, changedAt) {
  const key = clean(mutation.entity_key);
  const patch = mutation.patch && typeof mutation.patch === "object"
    ? Object.fromEntries(Object.entries(mutation.patch).filter(([field]) => SDR_PATCH_FIELDS.has(field)))
    : (SDR_PATCH_FIELDS.has(clean(mutation.field_name)) ? { [clean(mutation.field_name)]: mutation.new_value } : {});
  const fields = Object.keys(patch);
  if (!fields.length) throw new Error("SDR mapping update has no supported fields.");
  const current = await db.prepare(`SELECT ${fields.join(", ")} FROM sdr_reporting_mapping WHERE sdr_member_id = ? LIMIT 1`).bind(key).first();
  if (!current) throw new Error(`SDR mapping not found: ${key}.`);
  const assignments = [];
  const values = [];
  const oldObject = {};
  const newObject = {};
  for (const field of fields) {
    oldObject[field] = normalizeFieldValue(field, current[field]);
    newObject[field] = normalizeFieldValue(field, patch[field]);
    assignments.push(`${field} = ?`);
    values.push(field === "active" ? Number(newObject[field]) : nullable(newObject[field]));
  }
  const changed = fields.some(field => oldObject[field] !== newObject[field]);
  if (changed) {
    assignments.push("updated_at = ?");
    values.push(changedAt, key);
    await db.prepare(`UPDATE sdr_reporting_mapping SET ${assignments.join(", ")} WHERE sdr_member_id = ?`).bind(...values).run();
  }
  await insertMappingAudit(db, mutation, actor, changedAt, JSON.stringify(oldObject), JSON.stringify(newObject));
  return { status: changed ? "updated" : "idempotent", entity_type: "sdr", entity_key: key, field_name: fields.join(","), old_value: JSON.stringify(oldObject), new_value: JSON.stringify(newObject), change_id: clean(mutation.change_id) };
}

async function insertMappingAudit(db, mutation, actor, changedAt, oldValue, newValue) {
  await db.prepare(`
    INSERT OR IGNORE INTO mapping_audit_log
      (change_id, entity_type, entity_key, action, field_name, old_value, new_value, changed_by_member_id, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    clean(mutation.change_id), clean(mutation.entity_type), clean(mutation.entity_key), clean(mutation.action), clean(mutation.field_name),
    String(oldValue ?? ""), String(newValue ?? ""), actor, changedAt
  ).run();
}

function normalizeFieldValue(field, value) {
  if (field === "active") return Number(value) === 1 || String(value) === "1" ? "1" : "0";
  return clean(value);
}
function nullable(value) { return clean(value) ? clean(value) : null; }

function rowsFrom(result) {
  return Array.isArray(result?.results) ? result.results : [];
}

function normalizeAccountRow(row = {}) {
  return {
    account: clean(row.account),
    coe_member_id: normalizeOwnerMemberId(row.coe_member_id),
    sdr_member_id: normalizeOwnerMemberId(row.sdr_member_id),
    apm_member_id: normalizeOwnerMemberId(row.apm_member_id),
    pm_member_id: normalizeOwnerMemberId(row.pm_member_id),
    updated_at: clean(row.updated_at),
    updated_by_member_id: clean(row.updated_by_member_id),
    active: toActive(row.active)
  };
}

function normalizeSdrRow(row = {}) {
  return {
    sdr_member_id: clean(row.sdr_member_id),
    sdr_name: clean(row.sdr_name),
    sdr_email: clean(row.sdr_email),
    atl_member_id: clean(row.atl_member_id),
    atl_name: clean(row.atl_name),
    atl_email: clean(row.atl_email),
    tl_member_id: clean(row.tl_member_id),
    tl_name: clean(row.tl_name),
    tl_email: clean(row.tl_email),
    active: toActive(row.active),
    updated_at: clean(row.updated_at)
  };
}

function normalizeOrgPerson(row = {}) {
  return {
    member_id: clean(row.member_id),
    name: clean(row.name),
    email: clean(row.email),
    team: clean(row.team).toUpperCase(),
    role: normalizeOrgRole(row.role),
    manager_member_id: clean(row.manager_member_id),
    active: toActive(row.active),
    created_at: clean(row.created_at),
    updated_at: clean(row.updated_at),
    updated_by_member_id: clean(row.updated_by_member_id)
  };
}

function numericObject(row, keys) {
  const out = {};
  for (const key of keys) out[key] = Number(row?.[key] || 0);
  return out;
}

function toActive(value) {
  return Number(value) === 1 ? 1 : 0;
}

function normalizeOwnerMemberId(value) {
  const id = clean(value);
  return id === "0" ? "" : id;
}

function clean(value) {
  return String(value ?? "").trim();
}
