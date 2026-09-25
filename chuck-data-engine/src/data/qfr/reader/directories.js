// ======================================================
// CHUCK 3.9.11 - DYNAMIC TRUTH DIRECTORIES
// ======================================================

import { normalizeName } from "../../truth/canonical/mapping.js";
import { canonicalText } from "../../truth/normalization/normalization.js";
import { getCurrentTeamLead } from "../../../organization/current.js";

export function buildTruthDirectories({ meetings = [], nonMeetingQbos = [], mappings = null, organization = null } = {}) {
  const facts = [...(meetings || []), ...(nonMeetingQbos || [])];
  const mappedAccounts = [
    ...[...(mappings?.coeByAccount?.values?.() || [])].map(item => item.account),
    ...[...(mappings?.apmByAccount?.values?.() || [])].map(item => item.account)
  ];
  const accountDirectory = uniqueCanonical([
    ...facts.map(record => record.account),
    ...mappedAccounts
  ]);

  const people = mappings?.people || [];
  const sdrDirectory = uniqueCanonical([
    ...people.map(person => person.sdrName),
    ...facts.map(record => record.sdrName)
  ]);
  const coeDirectory = uniqueCanonical(organization?.roleMembers?.COE || []);
  const apmDirectory = uniqueCanonical(organization?.roleMembers?.APM || []);
  const atlDirectory = uniqueCanonical(organization?.roleMembers?.ATL || []);
  const currentTl = getCurrentTeamLead(organization || {});
  const tlDirectory = currentTl?.name ? [currentTl.name] : [];

  const accountDetails = accountDirectory.map(account => {
    const key = normalizeName(account);
    const rows = facts.filter(record => normalizeName(record.account) === key);
    const ownership = organization?.accountOwnership?.[key] || {};
    const dates = rows.flatMap(record => [record.bookedDate, record.actualDate]).filter(Boolean).sort();
    return {
      account,
      observedInMeetingFacts: rows.some(record => record.kind === "Meeting" || record.qboType === "Meeting"),
      observedInNonMeetingFacts: rows.some(record => record.kind === "NonMeetingQBO" || ["NDA", "RFQ"].includes(record.qboType)),
      hasCurrentCOEMapping: Boolean(ownership?.coe?.owner),
      hasCurrentAPMMapping: Boolean(ownership?.apm?.owner),
      firstSeen: dates[0] || "",
      lastSeen: dates[dates.length - 1] || "",
      mappingStatus: ownership?.coe?.owner || ownership?.apm?.owner ? "currently_mapped" : rows.length ? "observed_unmapped" : "known_mapping_only"
    };
  });

  return {
    SDR_DIRECTORY: sdrDirectory,
    ACCOUNT_DIRECTORY: accountDirectory,
    COE_DIRECTORY: coeDirectory,
    APM_DIRECTORY: apmDirectory,
    TL_DIRECTORY: tlDirectory,
    ATL_DIRECTORY: atlDirectory,
    accountDetails
  };
}

export function uniqueCanonical(values = []) {
  const map = new Map();
  for (const value of values || []) {
    const clean = canonicalText(value);
    const key = normalizeName(clean);
    if (!clean || !key) continue;
    if (!map.has(key)) map.set(key, clean);
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}
