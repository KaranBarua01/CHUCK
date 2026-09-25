// ======================================================
// CHUCK 3.3.0-alpha.2.5 - ORGANIZATION LOOKUP
// ======================================================
// Deterministic WHO/ownership questions from Mapping/Organization Graph.
// ======================================================

import {
  resolveAccountTeam
} from "../identity/ownership.js";

import {
  normalizeName
} from "../../brains/truth/mapping.js";

export function runOrganizationLookup(snapshot, plan) {
  const lower = normalize(plan.question || "");
  const facts = [];
  const rows = [];

  for (const account of plan.accounts || []) {
    const ownership = resolveAccountTeam(snapshot, account);
    const wantsCoe = /\bcoe\b/.test(lower);
    const wantsApm = /\bapm\b/.test(lower);

    if (!wantsApm) facts.push(`${account} — COE owner: ${roleLabel(ownership.coe)}`);
    if (!wantsCoe) facts.push(`${account} — APM owner: ${roleLabel(ownership.apm)}`);
    rows.push({
      type: "ownership",
      account,
      coeOwner: ownership.coe?.status === "RESOLVED" ? ownership.coe.owner?.owner || "" : "",
      apmOwner: ownership.apm?.status === "RESOLVED" ? ownership.apm.owner?.owner || "" : "",
      ownershipStatus: { coe: ownership.coe?.status || "UNAVAILABLE", apm: ownership.apm?.status || "UNAVAILABLE" },
      conflicts: ownership.conflicts || []
    });
  }

  for (const person of plan.people || []) {
    const row = (snapshot.people || []).find(item => normalizeName(item.sdrName) === normalizeName(person));
    if (!row) continue;
    facts.push(`${person} — TL: ${row.teamLead || "Not mapped"}; ATL: ${row.atl || "Not mapped"}`);
    rows.push({ type: "reporting-line", person, teamLead: row.teamLead || "", atl: row.atl || "" });
  }

  if (!facts.length) {
    const message = "I need an account or SDR to answer that organization/ownership question.";
    return clarification(message);
  }

  const summary = facts.join(" | ");
  return {
    kind: "organization-lookup",
    title: "Organization / ownership",
    basis: { source: "QFR Mapping / Organization Graph" },
    facts,
    calculations: [],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows,
    recordIds: [],
    summary,
    memorySummary: summary,
    metadata: {
      accounts: plan.accounts || [],
      people: plan.people || []
    }
  };
}

function roleLabel(role = {}) {
  if (role.status === "RESOLVED") {
    const owner = String(role.owner?.owner || "").trim();
    const memberId = String(role.owner?.memberId || role.owner?.slack_id || "").trim();
    const looksLikeSlackId = /^U[A-Z0-9]+$/i.test(owner);
    const display = memberId && (!owner || looksLikeSlackId || owner === memberId)
      ? `<@${memberId}>`
      : owner || (memberId ? `<@${memberId}>` : "Not mapped");
    return `${display}${role.source ? ` (${role.source})` : ""}`;
  }
  if (role.status === "CONFLICT") return `OWNERSHIP CONFLICT: ${(role.candidates || []).map(item => {
    const owner = String(item?.owner || item?.name || "").trim();
    const memberId = String(item?.memberId || item?.slack_id || "").trim();
    return memberId && (!owner || /^U[A-Z0-9]+$/i.test(owner) || owner === memberId) ? `<@${memberId}>` : owner || "NA";
  }).join(" vs ")}`;
  return "Not mapped / unavailable";
}

function clarification(message) {
  return {
    kind: "clarification",
    title: "Need one detail",
    basis: { source: "QFR Mapping / Organization Graph" },
    facts: [message],
    calculations: [],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows: [],
    recordIds: [],
    summary: message,
    memorySummary: message,
    pendingField: "organizationEntity",
    metadata: {}
  };
}

function normalize(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
