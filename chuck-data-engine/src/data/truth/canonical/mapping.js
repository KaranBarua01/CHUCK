// ======================================================
// CHUCK 3.9.11 - WORKBOOK MAPPING TABLES
// ======================================================
// Named/current mapping tables are preferred when supplied. The historical
// Mapping-sheet rectangles remain a compatibility fallback for older exports.
// Mapping gaps are data quality conditions; they never erase source facts.
// ======================================================

import {
  canonicalText,
  dataQualityIssue,
  DATA_QUALITY_CATEGORY,
  DATA_QUALITY_SEVERITY,
  normalizeEmailValue,
  normalizeMappingIdentity,
  normalizeWorkbookHeader
} from "../normalization/normalization.js";
import { applyCurrentTeamLeadPolicy } from "../../../organization/current.js";

export function parseMappingSheet(rows = [], options = {}) {
  return parseMappingTables({}, rows, options);
}

export function parseMappingTables(namedTables = {}, fallbackRows = [], options = {}) {
  const teamRows = tableRows(namedTables.tbl_Team_Mapping) || readRectTable(fallbackRows, 0, 4, ["email", "sdr", "team lead", "atl"]);
  const slackRows = tableRows(namedTables.TL_ATL_EMAIL_TABLE) || readRectTable(fallbackRows, 8, 10, ["member id", "sdr name in slack", "sdr name", "responders email"]);
  const atlChannelRows = tableRows(namedTables.ATL_SLACK_CHANNEL_TABLE) || readRectTable(fallbackRows, 19, 4, ["atl name", "slack channel id", "slack channel name", "active"]);
  const coeRows = tableRows(namedTables.AO_Client) || readRectTable(fallbackRows, 24, 3, ["account", "account owner", "member id"]);
  const apmRows = tableRows(namedTables.APM_AO) || readRectTable(fallbackRows, 27, 3, ["account", "account owner", "member id"]);
  const organizationMemberRows = readRectTable(fallbackRows, 31, 2, ["member", "member id"]);
  const apmMemberRows = readRectTable(fallbackRows, 33, 2, ["apm member", "member id"]);
  const dataQualityIssues = [];

  const slackByEmail = new Map();
  const slackByName = new Map();
  const rawSlackPeople = [];

  for (const row of slackRows) {
    const member = normalizeMappingIdentity(row["member id"], { field: "SDR Slack Member ID" });
    const atlMember = normalizeMappingIdentity(row["atl slack id"], { field: "ATL Slack Member ID" });
    const tlMember = normalizeMappingIdentity(row["tl slack id"], { field: "TL Slack Member ID" });
    [member.warning, atlMember.warning, tlMember.warning].filter(Boolean).forEach(issue => dataQualityIssues.push(issue));

    const person = {
      memberId: member.clean,
      slackName: clean(row["sdr name in slack"]),
      sdrName: clean(row["sdr name"]),
      email: normalizeEmail(row["responders email"]),
      atlSlackId: atlMember.clean,
      atlName: clean(row["atl name"]),
      atlEmail: normalizeEmail(row["atl email"]),
      tlSlackId: tlMember.clean,
      tlName: clean(row["tl name"]),
      tlEmail: normalizeEmail(row["tl email"])
    };
    rawSlackPeople.push(person);

    if (person.email) slackByEmail.set(person.email, person);
    if (person.sdrName) slackByName.set(normalizeName(person.sdrName), person);
    if (person.slackName) slackByName.set(normalizeName(person.slackName), person);
  }

  const sdrByEmail = new Map();
  const rawPeople = [];

  for (const row of teamRows) {
    const email = normalizeEmail(row.email);
    const slack = slackByEmail.get(email) || null;
    const rawTeamLead = clean(row["team lead"]) || slack?.tlName || "";
    const person = {
      email,
      sdrName: clean(row.sdr) || slack?.sdrName || "",
      teamLead: rawTeamLead,
      recordedTeamLead: rawTeamLead,
      atl: clean(row.atl) || slack?.atlName || "",
      memberId: slack?.memberId || "",
      slackName: slack?.slackName || "",
      atlSlackId: slack?.atlSlackId || "",
      tlSlackId: slack?.tlSlackId || "",
      recordedTlSlackId: slack?.tlSlackId || ""
    };

    if (email) sdrByEmail.set(email, person);
    if (person.sdrName) rawPeople.push(person);
  }

  // The Slack table can contain a person missing from tbl_Team_Mapping.
  for (const slack of rawSlackPeople) {
    const email = normalizeEmail(slack.email);
    if (!email || sdrByEmail.has(email)) continue;
    const person = {
      email,
      sdrName: clean(slack.sdrName),
      teamLead: clean(slack.tlName),
      recordedTeamLead: clean(slack.tlName),
      atl: clean(slack.atlName),
      memberId: clean(slack.memberId),
      slackName: clean(slack.slackName),
      atlSlackId: clean(slack.atlSlackId),
      tlSlackId: clean(slack.tlSlackId),
      recordedTlSlackId: clean(slack.tlSlackId)
    };
    sdrByEmail.set(email, person);
    if (person.sdrName) rawPeople.push(person);
  }

  const rawDedupedPeople = dedupePeople(rawPeople);
  const currentPolicy = applyCurrentTeamLeadPolicy(rawDedupedPeople, rawSlackPeople, options);
  const dedupedPeople = currentPolicy.people;

  // Replace the email lookup with the current-policy person objects.
  sdrByEmail.clear();
  for (const person of dedupedPeople) {
    if (person.email) sdrByEmail.set(normalizeEmail(person.email), person);
  }

  const coe = ownerMap(coeRows, "COE");
  const apm = ownerMap(apmRows, "APM");
  dataQualityIssues.push(...coe.issues, ...apm.issues);

  const organization = buildOrganizationModel({
    people: dedupedPeople,
    coeByAccount: coe.map,
    apmByAccount: apm.map,
    organizationMemberRows,
    apmMemberRows,
    currentTeamLead: currentPolicy.currentTeamLead,
    legacyTeamLeads: currentPolicy.legacyTeamLeads,
    legacyIdentityMappings: currentPolicy.legacyIdentityMappings
  });

  return {
    sdrByEmail,
    slackByName,
    people: dedupedPeople,
    coeByAccount: coe.map,
    apmByAccount: apm.map,
    organization,
    currentTeamLead: currentPolicy.currentTeamLead,
    legacyTeamLeads: currentPolicy.legacyTeamLeads,
    legacyIdentityMappings: currentPolicy.legacyIdentityMappings,
    dataQualityIssues,
    atlChannels: atlChannelRows.map(row => ({
      atlName: clean(row["atl name"]),
      channelId: normalizeMappingIdentity(row["slack channel id"], { field: "ATL Slack Channel ID" }).clean,
      channelName: clean(row["slack channel name"]),
      active: /^yes$/i.test(clean(row.active))
    })).filter(row => row.atlName)
  };
}

export function buildOrganizationModel({
  people = [],
  coeByAccount = new Map(),
  apmByAccount = new Map(),
  organizationMemberRows = [],
  apmMemberRows = [],
  currentTeamLead = null,
  legacyTeamLeads = [],
  legacyIdentityMappings = []
} = {}) {
  const actors = new Map();

  const ensureActor = (memberId, name = "", source = "") => {
    const identity = normalizeMappingIdentity(memberId, { field: "Organization Member ID" });
    const id = identity.clean;
    if (!id) return null;
    if (!actors.has(id)) {
      actors.set(id, {
        memberId: id,
        name: clean(name),
        roles: [],
        roleNames: { SDR: [], COE: [], APM: [], TL: [], ATL: [] },
        observedIdentities: [],
        identityConflict: false,
        sdrName: "",
        email: "",
        coeAccounts: [],
        apmAccounts: [],
        tlSdrs: [],
        atlSdrs: []
      });
    }
    const actor = actors.get(id);
    const observedName = clean(name);
    if (observedName) {
      const normalized = normalizeName(observedName);
      if (!actor.observedIdentities.some(item => normalizeName(item.name) === normalized && clean(item.source) === clean(source))) {
        actor.observedIdentities.push({ name: observedName, source: clean(source) || "unspecified" });
      }
      const distinctNames = [...new Set(actor.observedIdentities.map(item => normalizeName(item.name)).filter(Boolean))];
      actor.identityConflict = distinctNames.some((left, index) =>
        distinctNames.slice(index + 1).some(right => !identityNamesCompatible(left, right))
      );
    }
    if (!actor.name && observedName) actor.name = observedName;
    return actor;
  };

  const addRole = (actor, role) => {
    if (actor && role && !actor.roles.includes(role)) actor.roles.push(role);
  };
  const addRoleName = (actor, role, value) => {
    if (!actor || !role || !actor.roleNames?.[role]) return;
    const cleaned = clean(value);
    if (cleaned && !actor.roleNames[role].includes(cleaned)) actor.roleNames[role].push(cleaned);
  };
  const addUnique = (array, value) => {
    const cleaned = clean(value);
    if (cleaned && !array.includes(cleaned)) array.push(cleaned);
  };

  for (const person of people) {
    const sdr = ensureActor(person.memberId, person.sdrName || person.slackName, "SDR mapping");
    if (sdr) {
      addRole(sdr, "SDR");
      addRoleName(sdr, "SDR", person.sdrName || person.slackName);
      sdr.sdrName = person.sdrName || sdr.sdrName;
      sdr.email = person.email || sdr.email;
    }

    // Current organization truth only. recordedTeamLead remains on the person
    // and record lineage but must not create a second active TL actor.
    const tl = ensureActor(person.tlSlackId, person.teamLead, "current TL mapping");
    if (tl) {
      addRole(tl, "TL");
      addRoleName(tl, "TL", person.teamLead);
      addUnique(tl.tlSdrs, person.sdrName);
    }

    const atl = ensureActor(person.atlSlackId, person.atl, "ATL mapping");
    if (atl) {
      addRole(atl, "ATL");
      addRoleName(atl, "ATL", person.atl);
      addUnique(atl.atlSdrs, person.sdrName);
    }
  }

  for (const owner of coeByAccount.values()) {
    const actor = ensureActor(owner.memberId, owner.owner, "COE account mapping");
    if (!actor) continue;
    addRole(actor, "COE");
    addRoleName(actor, "COE", owner.owner);
    addUnique(actor.coeAccounts, owner.account);
  }

  for (const owner of apmByAccount.values()) {
    const actor = ensureActor(owner.memberId, owner.owner, "APM account mapping");
    if (!actor) continue;
    addRole(actor, "APM");
    addRoleName(actor, "APM", owner.owner);
    addUnique(actor.apmAccounts, owner.account);
  }

  for (const row of organizationMemberRows) {
    const actor = ensureActor(row["member id"], row.member, "COE roster");
    if (actor) {
      addRole(actor, "COE");
      addRoleName(actor, "COE", row.member);
    }
  }

  for (const row of apmMemberRows) {
    const actor = ensureActor(row["member id"], row["apm member"], "APM roster");
    if (actor) {
      addRole(actor, "APM");
      addRoleName(actor, "APM", row["apm member"]);
    }
  }

  const list = [...actors.values()]
    .map(actor => ({
      ...actor,
      roles: [...actor.roles].sort(),
      roleNames: Object.fromEntries(Object.entries(actor.roleNames || {}).map(([role, names]) => [role, uniqueSorted(names)])),
      coeAccounts: [...actor.coeAccounts].sort(),
      apmAccounts: [...actor.apmAccounts].sort(),
      tlSdrs: [...actor.tlSdrs].sort(),
      atlSdrs: [...actor.atlSdrs].sort(),
      observedIdentities: [...(actor.observedIdentities || [])],
      identityConflict: Boolean(actor.identityConflict)
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.memberId.localeCompare(b.memberId));

  const accountOwnership = {};
  const accountNames = new Set([
    ...[...coeByAccount.values()].map(item => item.account),
    ...[...apmByAccount.values()].map(item => item.account)
  ]);
  for (const account of accountNames) {
    const key = normalizeName(account);
    accountOwnership[key] = {
      account,
      coe: coeByAccount.get(key) || null,
      apm: apmByAccount.get(key) || null
    };
  }

  const roleMembers = Object.fromEntries(
    ["SDR", "COE", "APM", "TL", "ATL"].map(role => [
      role,
      uniqueSorted(list.flatMap(actor => actor.roles.includes(role) ? actor.roleNames?.[role] || [actor.name] : []))
    ])
  );
  if (currentTeamLead?.name) roleMembers.TL = [currentTeamLead.name];

  const roleAliases = Object.fromEntries(
    ["SDR", "COE", "APM", "TL", "ATL"].map(role => {
      const aliases = {};
      const roleActors = list.filter(item => item.roles.includes(role));
      const firstNameCandidates = new Map();

      for (const actor of roleActors) {
        const canonical = role === "TL" && currentTeamLead?.name
          ? currentTeamLead.name
          : actor.roleNames?.[role]?.[0] || actor.name;
        const actorAliases = uniqueSorted([
          actor.name,
          actor.sdrName,
          ...(actor.roleNames?.[role] || [])
        ]);

        for (const alias of actorAliases) {
          if (!alias) continue;
          aliases[normalizeName(alias)] = canonical;
          const first = normalizeName(alias).split(" ")[0];
          if (!first || first.length < 3) continue;
          if (!firstNameCandidates.has(first)) firstNameCandidates.set(first, new Set());
          firstNameCandidates.get(first).add(actor.memberId);
        }
      }

      for (const [first, memberIds] of firstNameCandidates.entries()) {
        if (memberIds.size !== 1) continue;
        const memberId = [...memberIds][0];
        const actor = roleActors.find(item => item.memberId === memberId);
        if (!actor) continue;
        aliases[first] = role === "TL" && currentTeamLead?.name
          ? currentTeamLead.name
          : actor.roleNames?.[role]?.[0] || actor.name;
      }

      if (role === "TL" && currentTeamLead?.name) {
        aliases[normalizeName(currentTeamLead.name)] = currentTeamLead.name;
        const first = normalizeName(currentTeamLead.name).split(" ")[0];
        if (first) aliases[first] = currentTeamLead.name;
      }
      return [role, aliases];
    })
  );

  const identityConflicts = list
    .filter(actor => actor.identityConflict)
    .map(actor => ({
      code: "IDENTITY_MAPPING_CONFLICT",
      memberId: actor.memberId,
      names: uniqueSorted((actor.observedIdentities || []).map(item => item.name)),
      sources: uniqueSorted((actor.observedIdentities || []).map(item => item.source)),
      roles: [...actor.roles],
      affectedResponseIds: []
    }));

  return {
    actors: list,
    byMemberId: Object.fromEntries(list.map(actor => [actor.memberId, actor])),
    accountOwnership,
    roleMembers,
    roleAliases,
    identityConflicts,
    identityIntegrity: { ok: identityConflicts.length === 0, conflictCount: identityConflicts.length },
    currentTeamLead: currentTeamLead || null,
    activeTeamLeads: currentTeamLead?.name ? [currentTeamLead.name] : roleMembers.TL,
    legacyTeamLeads: uniqueSorted(legacyTeamLeads),
    legacyIdentityMappings: [...(legacyIdentityMappings || [])],
    organizationConfig: {
      currentTeamLeadName: currentTeamLead?.name || "",
      currentTeamLeadMemberId: currentTeamLead?.memberId || ""
    }
  };
}

export function resolveSdrIdentity(mapping, { email = "", typedName = "", atl = "", teamLead = "" } = {}) {
  const normalizedEmail = normalizeEmail(email);
  const mapped = mapping?.sdrByEmail?.get(normalizedEmail);
  const memberId = mapped?.memberId || "";
  const actor = memberId ? mapping?.organization?.byMemberId?.[memberId] : null;
  const recordedHistoricalTeamLead = clean(teamLead) || mapped?.recordedTeamLead || "";
  const currentTeamLead = mapping?.currentTeamLead || mapping?.organization?.currentTeamLead || null;

  return {
    email: normalizedEmail || clean(email),
    sdrName: mapped?.sdrName || clean(typedName),
    memberId,
    slackName: mapped?.slackName || "",
    atl: mapped?.atl || clean(atl),
    atlSlackId: mapped?.atlSlackId || "",
    teamLead: currentTeamLead?.name || mapped?.teamLead || clean(teamLead),
    currentTeamLead: currentTeamLead?.name || mapped?.teamLead || clean(teamLead),
    tlSlackId: currentTeamLead?.memberId || mapped?.tlSlackId || "",
    recordedHistoricalTeamLead,
    recordedTeamLead: recordedHistoricalTeamLead,
    recordedTlSlackId: mapped?.recordedTlSlackId || mapped?.tlSlackId || "",
    mapped: Boolean(mapped),
    identityConflict: Boolean(actor?.identityConflict),
    identityConflictDetail: actor?.identityConflict ? {
      code: "IDENTITY_MAPPING_CONFLICT",
      memberId,
      observedIdentities: actor.observedIdentities || [],
      roles: actor.roles || []
    } : null
  };
}

export function canonicalAccountName(mapping, value) {
  const cleaned = clean(value);
  const key = normalizeName(cleaned);
  if (!key) return "";
  return mapping?.coeByAccount?.get(key)?.account ||
    mapping?.apmByAccount?.get(key)?.account ||
    cleaned;
}

export function getAccountOwnership(mapping, account) {
  const key = normalizeName(account);
  return {
    coe: mapping?.coeByAccount?.get(key) || null,
    apm: mapping?.apmByAccount?.get(key) || null
  };
}

function ownerMap(rows, role) {
  const map = new Map();
  const issues = [];
  for (const row of rows || []) {
    const account = clean(row.account);
    if (!account) continue;
    const owner = clean(row["account owner"]);
    const member = normalizeMappingIdentity(row["member id"], { field: `${role} Member ID` });
    if (member.warning) issues.push({ ...member.warning, role, account, owner });
    if (!owner || !member.clean) {
      issues.push(dataQualityIssue({
        severity: DATA_QUALITY_SEVERITY.WARN,
        category: DATA_QUALITY_CATEGORY.MAPPING_GAP,
        code: `MISSING_${role}_MAPPING`,
        message: `${account} has no complete ${role} ownership mapping. Facts for the account remain valid.`,
        account,
        role,
        owner: owner || "",
        memberId: member.clean || ""
      }));
    }
    map.set(normalizeName(account), {
      account,
      owner,
      memberId: member.clean
    });
  }
  return { map, issues };
}

function tableRows(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  if (!Array.isArray(value[0])) {
    return value.map(row => Object.fromEntries(Object.entries(row || {}).map(([key, cell]) => [normalizeHeader(key), cell])));
  }
  const headers = (value[0] || []).map(normalizeHeader);
  return value.slice(1).filter(row => Array.isArray(row) && row.some(cell => clean(cell) !== "")).map(row => {
    const item = {};
    headers.forEach((header, index) => { if (header) item[header] = row[index]; });
    return item;
  });
}

function readRectTable(rows, startCol, width, requiredHeaders) {
  const limit = Math.min(rows.length, 20);
  let headerRow = -1;
  let headers = [];

  for (let r = 0; r < limit; r += 1) {
    const candidate = rows[r]?.slice(startCol, startCol + width).map(normalizeHeader) || [];
    const score = requiredHeaders.filter(header => candidate.includes(normalizeHeader(header))).length;
    if (score >= Math.min(2, requiredHeaders.length)) {
      headerRow = r;
      headers = candidate;
      break;
    }
  }

  if (headerRow < 0) return [];

  const result = [];
  let consecutiveBlank = 0;

  for (let r = headerRow + 1; r < rows.length; r += 1) {
    const cells = (rows[r] || []).slice(startCol, startCol + width);
    if (cells.every(value => clean(value) === "")) {
      consecutiveBlank += 1;
      if (consecutiveBlank >= 3) break;
      continue;
    }
    consecutiveBlank = 0;
    const item = {};
    headers.forEach((header, index) => {
      if (header) item[header] = cells[index];
    });
    result.push(item);
  }

  return result;
}

function identityNamesCompatible(left, right) {
  const a = normalizeName(left);
  const b = normalizeName(right);
  if (!a || !b || a === b) return true;
  const aa = a.split(" ").filter(Boolean);
  const bb = b.split(" ").filter(Boolean);
  if (!aa.length || !bb.length || aa[0] !== bb[0]) return false;
  if (aa.length === 1 || bb.length === 1) return true;
  if (aa.length !== bb.length) return false;
  return aa.every((token, index) => {
    const other = bb[index];
    return token === other ||
      (token.length === 1 && other.startsWith(token)) ||
      (other.length === 1 && token.startsWith(other));
  });
}

function dedupePeople(people) {
  const seen = new Set();
  const result = [];
  for (const person of people) {
    const key = normalizeEmail(person.email) || normalizeName(person.sdrName);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(person);
  }
  return result.sort((a, b) => a.sdrName.localeCompare(b.sdrName));
}

export function normalizeName(value) {
  return canonicalText(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]s\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeEmail(value) {
  return normalizeEmailValue(value).clean;
}

function uniqueSorted(values) {
  return [...new Set((values || []).map(value => clean(value)).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
}

function normalizeHeader(value) {
  return normalizeWorkbookHeader(value);
}

function clean(value) {
  return canonicalText(value);
}
