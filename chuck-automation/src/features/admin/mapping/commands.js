// ======================================================
// CHUCK 3.9.98.5 - MAPPING ADMIN COMMAND GRAMMAR
// ======================================================

import { normalizeOrgRole, teamForRole, requiredManagerRole } from "../../../universal/organization/roles.js";

export const MAPPING_ADMIN_AUTH_ACTION_ID = "mapping_admin_auth_apply";
export const MAPPING_ADMIN_AUTH_CALLBACK_ID = "mapping_admin_auth_modal";

const ROLE_PATTERN = "(?:COE(?:[_\\s]+(?:ATL|TL))|SDR|ATL|TL|COE|APM|PM)";

export function parseMappingAdminCommand(text) {
  const raw = clean(text);
  const normalized = normalize(raw);
  if (!normalized) return { kind: "" };

  if (["admin whoami", "admin access", "chuck admin status"].includes(normalized)) return { kind: "access-status" };
  if (["admin mapping help", "mapping admin help", "mapping help"].includes(normalized)) return { kind: "help" };
  if (["mapping health", "admin mapping health"].includes(normalized)) return { kind: "health" };
  if (normalized === "mapping conflicts") return { kind: "conflicts" };

  let match = raw.match(/^mapping\s+history\s+(.+)$/i);
  if (match) return { kind: "history", value: clean(match[1]) };

  match = raw.match(new RegExp(`^show\\s+(${ROLE_PATTERN})\\s+team$`, "i"));
  if (match) {
    const role = normalizeOrgRole(match[1]);
    if (role) return { kind: "team-show", role };
  }

  match = raw.match(/^show\s+(.+?)\s+mapping$/i);
  if (match && extractMentionMemberId(match[1])) return { kind: "person-show", value: clean(match[1]) };

  match = raw.match(/^show\s+account\s+mapping(?:\s+(.+))?$/i);
  if (match) return { kind: "account-show", value: clean(match[1]) };
  match = raw.match(/^show\s+sdr\s+reporting(?:\s+(.+))?$/i);
  if (match) return { kind: "sdr-show", value: clean(match[1]) };

  match = raw.match(/^show\s+(.+?)\s+mapping$/i);
  if (match) return { kind: "account-show", value: clean(match[1]) };
  match = raw.match(/^who\s+handles\s+(.+)$/i);
  if (match) return { kind: "account-show", value: clean(match[1]) };

  if (["update account mapping", "update account owner", "admin update account mapping", "admin update account owner"].includes(normalized)) return { kind: "account-update-start" };
  if (["update sdr reporting", "admin update sdr reporting"].includes(normalized)) return { kind: "sdr-update-start" };

  match = raw.match(/^add\s+account(?:\s+(.+))?$/i);
  if (match) return { kind: "account-add", value: clean(match[1]) };
  match = raw.match(/^(activate|deactivate)\s+account(?:\s+(.+))?$/i);
  if (match) return { kind: `account-${match[1].toLowerCase()}`, value: clean(match[2]) };

  // Preserve the legacy SDR flow kind because existing Phase-1 tests and state
  // transitions rely on it. The orchestration layer now writes org_people.
  match = raw.match(/^add\s+sdr(?:\s+(.+))?$/i);
  if (match) return { kind: "sdr-add", value: clean(match[1]) };
  match = raw.match(/^(activate|deactivate)\s+sdr(?:\s+(.+))?$/i);
  if (match) return { kind: `sdr-${match[1].toLowerCase()}`, value: clean(match[2]) };

  match = raw.match(new RegExp(`^add\\s+(${ROLE_PATTERN})\\s+(.+)$`, "i"));
  if (match) {
    const role = normalizeOrgRole(match[1]);
    if (role) return { kind: "person-add", role, value: clean(match[2]) };
  }
  match = raw.match(new RegExp(`^remove\\s+(${ROLE_PATTERN})\\s+(.+)$`, "i"));
  if (match) {
    const role = normalizeOrgRole(match[1]);
    if (role) return { kind: "person-remove", role, value: clean(match[2]) };
  }
  match = raw.match(new RegExp(`^(activate|deactivate)\\s+(${ROLE_PATTERN})\\s+(.+)$`, "i"));
  if (match) {
    const role = normalizeOrgRole(match[2]);
    if (role) return { kind: `person-${match[1].toLowerCase()}`, role, value: clean(match[3]) };
  }
  match = raw.match(new RegExp(`^promote\\s+(.+?)\\s+to\\s+(${ROLE_PATTERN})$`, "i"));
  if (match) {
    const role = normalizeOrgRole(match[2]);
    if (role) return { kind: "person-promote", role, value: clean(match[1]) };
  }

  match = raw.match(new RegExp(`^change\\s+(${ROLE_PATTERN})\\s+(<@[A-Z0-9]+(?:\\|[^>]+)?>)\\s+(ATL|TL|PM|COE[_\\s]+ATL|COE[_\\s]+TL)\\s+to\\s+(.+)$`, "i"));
  if (match) {
    const subjectRole = normalizeOrgRole(match[1]);
    const managerRole = normalizeHierarchyManagerRole(subjectRole, match[3]);
    if (subjectRole && managerRole) {
      return { kind: "hierarchy-change", subjectRole, managerRole, subject: clean(match[2]), value: clean(match[4]) };
    }
  }

  match = raw.match(/^(?:change|assign|reassign)\s+(?:account\s+)?owners?\s+(?:of|for)\s+(.+)$/i);
  if (match) return { kind: "account-owners-start", account: clean(match[1]) };

  match = raw.match(/^(?:change|assign|reassign)\s+(coe|sdr|apm|pm)\s+(?:of|for)\s+(.+)$/i);
  if (match) return { kind: "account-owner-role-start", account: clean(match[2]), role: match[1].toUpperCase() };

  match = raw.match(/^change\s+(.+?)\s+(coe|sdr|apm|pm)$/i);
  if (match) return { kind: "account-owner-role-start", account: clean(match[1]), role: match[2].toUpperCase() };

  match = raw.match(/^change\s+(.+?)\s+owners$/i);
  if (match) return { kind: "account-owners-start", account: clean(match[1]) };
  match = raw.match(/^change\s+(.+?)\s+(sdr|coe|apm|pm)\s+to\s+(.+)$/i);
  if (match) return { kind: "account-direct-change", account: clean(match[1]), role: match[2].toUpperCase(), value: clean(match[3]) };

  // Legacy selected-account and selected-SDR forms.
  match = raw.match(/^change\s+(coe|sdr|apm|pm)\s+to\s+(.+)$/i);
  if (match) return { kind: "account-field-change", role: match[1].toUpperCase(), value: clean(match[2]) };
  match = raw.match(/^change\s+(atl|tl)\s+to\s+(.+)$/i);
  if (match) return { kind: "sdr-reporting-change", role: match[1].toUpperCase(), value: clean(match[2]) };
  match = raw.match(/^change\s+sdr\s+email\s+to\s+(.+)$/i);
  if (match) return { kind: "sdr-email-change", value: clean(match[1]) };

  if (normalized === "done") return { kind: "flow-done" };
  if (["cancel", "never mind", "nevermind"].includes(normalized)) return { kind: "cancel" };
  if (/^\d+$/.test(normalized)) return { kind: "number", value: normalized };
  return { kind: "" };
}

export function parseSelectedNumber(text, optionCount) {
  const raw = clean(text);
  if (!/^\d+$/.test(raw)) return -1;
  const number = Number(raw);
  const count = Math.max(0, Number(optionCount || 0));
  return Number.isInteger(number) && number >= 1 && number <= count ? number - 1 : -1;
}

export function extractMentionMemberId(text) {
  const match = clean(text).match(/<@([A-Z0-9]+)(?:\|[^>]+)?>/i);
  return match ? String(match[1] || "").trim() : "";
}

export function buildMappingAuthBlocks(pendingId) {
  return [{
    type: "actions",
    elements: [{
      type: "button",
      action_id: MAPPING_ADMIN_AUTH_ACTION_ID,
      text: { type: "plain_text", text: "Authenticate & Apply" },
      style: "primary",
      value: clean(pendingId)
    }]
  }];
}

export function mappingAdminHelpText() {
  return [
    "*Chuck Mapping Admin*",
    "Access: `admin whoami` shows your CHUCK admin privilege without changing your operational role.",
    "Read: `mapping health` · `mapping conflicts` · `show <account> mapping` · `show @member mapping` · `show SDR/ATL/TL/COE/COE ATL/COE TL/APM/PM team`",
    "History: `mapping history <account>` · `mapping history @member`",
    "Add: `add SDR @member` · `add ATL @member` · `add TL @member` · `add COE @member` · `add COE ATL @member` · `add COE TL @member` · `add APM @member` · `add PM @member`",
    "People: `remove <role> @member` · `activate <role> @member` · `deactivate <role> @member` · `promote @member to <role>`",
    "Hierarchy: `change SDR @member ATL to @member` · `change ATL @member TL to @member` · `change COE @member ATL to @member` · `change COE ATL @member TL to @member` · `change APM @member PM to @member`",
    "Accounts: `update account mapping` · `add account` · `change <account> SDR/COE/APM/PM to @member` · `change <account> owners`",
    "Legacy selected flows remain supported: `change COE/SDR/APM/PM to @member`, `change ATL/TL to @member`, `change SDR email to name@company.com`.",
    "`change <account> owners` accepts multiple edits; send `done` to review one Before → After change.",
    "Every write requires the admin password in a secure Slack modal. `cancel` / `never mind` clears the current Mapping Admin flow."
  ].join("\n");
}

function normalizeHierarchyManagerRole(subjectRole, rawManagerRole) {
  const subjectTeam = teamForRole(subjectRole);
  const raw = normalizeOrgRole(rawManagerRole);
  if (subjectTeam === "COE") {
    if (/^ATL$/i.test(clean(rawManagerRole))) return "COE_ATL";
    if (/^TL$/i.test(clean(rawManagerRole))) return "COE_TL";
  }
  const required = requiredManagerRole(subjectRole);
  return raw === required ? raw : (required && clean(rawManagerRole).toUpperCase() === required ? required : raw);
}

function normalize(value) {
  return clean(value).toLowerCase().replace(/\s+/g, " ");
}
function clean(value) { return String(value ?? "").trim(); }
