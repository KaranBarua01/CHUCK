// ======================================================
// CHUCK 3.9.98.5 - ORGANIZATION DOMAIN RULES
// ======================================================

const ROLE_DEFINITIONS = Object.freeze({
  SDR: { team: "SDR", managerRole: "ATL", accountField: "sdr_member_id" },
  ATL: { team: "SDR", managerRole: "TL", accountField: "" },
  TL: { team: "SDR", managerRole: "", accountField: "" },
  COE: { team: "COE", managerRole: "COE_ATL", accountField: "coe_member_id" },
  COE_ATL: { team: "COE", managerRole: "COE_TL", accountField: "coe_member_id" },
  COE_TL: { team: "COE", managerRole: "", accountField: "" },
  APM: { team: "APM", managerRole: "PM", accountField: "apm_member_id" },
  PM: { team: "APM", managerRole: "", accountField: "pm_member_id" }
});

export function normalizeOrgRole(value) {
  const normalized = String(value || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  return ROLE_DEFINITIONS[normalized] ? normalized : "";
}

export function teamForRole(role) {
  return ROLE_DEFINITIONS[normalizeOrgRole(role)]?.team || "";
}

export function requiredManagerRole(role) {
  return ROLE_DEFINITIONS[normalizeOrgRole(role)]?.managerRole || "";
}

export function accountFieldForRole(role) {
  return ROLE_DEFINITIONS[normalizeOrgRole(role)]?.accountField || "";
}

// Direct account ownership is independent of team-lead responsibility.
// Only a role that maps to the SAME existing owner field may retain it.
// No new account-owner columns or role permissions are introduced.
const DIRECT_ACCOUNT_OWNER_FIELDS = Object.freeze([
  "coe_member_id", "sdr_member_id", "apm_member_id", "pm_member_id"
]);

export function incompatibleAccountOwnerships(accounts, memberId, targetRole) {
  const member = String(memberId || "").trim();
  if (!member) return [];
  const compatibleField = accountFieldForRole(targetRole);
  return (Array.isArray(accounts) ? accounts : []).filter(account =>
    DIRECT_ACCOUNT_OWNER_FIELDS.some(field =>
      String(account?.[field] || "").trim() === member && field !== compatibleField
    )
  );
}

export function validateRoleTeam(team, role) {
  return teamForRole(role) === String(team || "").trim().toUpperCase();
}

export function validateManagerPair(person, manager) {
  const required = requiredManagerRole(person?.role);
  if (!required) {
    return manager?.member_id
      ? { ok: false, reason: `${person?.role || "This role"} must not have a manager.` }
      : { ok: true, reason: "" };
  }
  if (!manager) return { ok: false, reason: `${person?.role || "This role"} requires an active ${required}.` };
  if (String(person?.member_id || "") === String(manager?.member_id || "")) return { ok: false, reason: "A person cannot manage itself." };
  if (Number(manager?.active) !== 1) return { ok: false, reason: `The selected ${required} is inactive.` };
  if (normalizeOrgRole(manager?.role) !== required) return { ok: false, reason: `The selected manager must have role ${required}.` };
  if (teamForRole(manager?.role) !== teamForRole(person?.role)) return { ok: false, reason: "Manager and subordinate must be in the same team family." };
  return { ok: true, reason: "" };
}

export { ROLE_DEFINITIONS };
