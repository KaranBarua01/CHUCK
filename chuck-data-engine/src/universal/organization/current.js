// ======================================================
// CHUCK 3.9.11 - CURRENT ORGANIZATION POLICY
// ======================================================
// Historical workbook ownership stays historical. Current organization truth
// is resolved once here so stale TL rows cannot create duplicate active TLs.
// ======================================================

import {
  canonicalText,
  normalizeEmailValue,
  normalizeMappingIdentity
} from "../../brains/truth/normalization.js";

export const DEFAULT_CURRENT_TEAM_LEAD_NAME = "Pranil P";

export function applyCurrentTeamLeadPolicy(people = [], slackRows = [], options = {}) {
  const requestedName = canonicalText(options.currentTeamLeadName || DEFAULT_CURRENT_TEAM_LEAD_NAME) || DEFAULT_CURRENT_TEAM_LEAD_NAME;
  const current = resolveCurrentTeamLeadIdentity(requestedName, people, slackRows);
  const legacyTeamLeads = new Set();
  const legacyIdentityMappings = [];

  const normalizedPeople = (people || []).map(person => {
    const recordedTeamLead = canonicalText(person.recordedTeamLead || person.teamLead);
    const recordedTlSlackId = normalizeMappingIdentity(person.recordedTlSlackId || person.tlSlackId, { field: "Recorded TL Slack ID" }).clean;
    if (recordedTeamLead && normalizeKey(recordedTeamLead) !== normalizeKey(current.name)) {
      legacyTeamLeads.add(recordedTeamLead);
      legacyIdentityMappings.push({
        classification: "legacy_stale_mapping",
        sdrName: canonicalText(person.sdrName),
        recordedTeamLead,
        recordedTlSlackId,
        currentTeamLead: current.name,
        currentTlSlackId: current.memberId
      });
    }

    return {
      ...person,
      recordedTeamLead,
      recordedTlSlackId,
      currentTeamLead: current.name,
      currentTlSlackId: current.memberId,
      teamLead: current.name,
      tlSlackId: current.memberId
    };
  });

  return {
    people: normalizedPeople,
    currentTeamLead: current,
    activeTeamLeads: [current.name],
    legacyTeamLeads: [...legacyTeamLeads].sort((a, b) => a.localeCompare(b)),
    legacyIdentityMappings
  };
}

export function resolveCurrentTeamLeadIdentity(name, people = [], slackRows = []) {
  const requestedName = canonicalText(name || DEFAULT_CURRENT_TEAM_LEAD_NAME) || DEFAULT_CURRENT_TEAM_LEAD_NAME;
  const candidates = [];

  for (const row of slackRows || []) {
    const rowName = canonicalText(row?.tlName || row?.["tl name"] || row?.teamLead || row?.["team lead"]);
    if (normalizeKey(rowName) !== normalizeKey(requestedName)) continue;
    const memberId = normalizeMappingIdentity(row?.tlSlackId || row?.["tl slack id"] || row?.memberId || row?.["member id"], { field: "Current TL Slack ID" }).clean;
    const email = normalizeEmailValue(row?.tlEmail || row?.["tl email"] || row?.email).clean;
    candidates.push({ name: requestedName, memberId, email, source: "current TL mapping" });
  }

  for (const person of people || []) {
    const rowName = canonicalText(person?.teamLead || person?.recordedTeamLead);
    if (normalizeKey(rowName) !== normalizeKey(requestedName)) continue;
    const memberId = normalizeMappingIdentity(person?.tlSlackId || person?.recordedTlSlackId, { field: "Current TL Slack ID" }).clean;
    candidates.push({ name: requestedName, memberId, email: "", source: "team mapping" });
  }

  const withId = candidates.find(item => item.memberId);
  const best = withId || candidates[0] || { name: requestedName, memberId: "", email: "", source: "central current TL configuration" };
  return {
    name: requestedName,
    memberId: best.memberId || "",
    slack_id: best.memberId || "",
    email: best.email || "",
    source: best.source || "central current TL configuration"
  };
}

export function getCurrentTeamLead(snapshotOrOrganization = {}, _actor = null) {
  const organization = snapshotOrOrganization?.organization || snapshotOrOrganization || {};
  const configured = organization.currentTeamLead || organization.organizationConfig?.currentTeamLead || null;
  if (configured?.name) return configured;
  const activeName = organization.activeTeamLeads?.[0] || organization.roleMembers?.TL?.[0] || DEFAULT_CURRENT_TEAM_LEAD_NAME;
  const actor = (organization.actors || []).find(item =>
    (item.roles || []).includes("TL") && normalizeKey(item.roleNames?.TL?.[0] || item.name) === normalizeKey(activeName)
  );
  return {
    name: activeName,
    memberId: actor?.memberId || "",
    slack_id: actor?.memberId || "",
    email: actor?.email || "",
    source: actor ? "organization graph" : "central current TL configuration"
  };
}

function normalizeKey(value) {
  return canonicalText(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}
