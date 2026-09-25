// ======================================================
// CHUCK 3.9.11 / PHASE 1 - WORKBOOK-NATIVE TRUTH MODEL
// ======================================================
// Table-first where OOXML metadata is available; header-based sheet fallback
// remains compatible with older exports. Lower-authority operational snapshots
// are retained for diagnostics and can never overwrite primary QBO facts.
// ======================================================

import { read, utils } from "xlsx";
import { parseMappingSheet, parseMappingTables, normalizeName } from "../../truth/canonical/mapping.js";
import { parseMeetingRows, parseNonMeetingRows } from "../parser/parser.js";
import { buildTruthDirectories } from "./directories.js";
import { canonicalText, dataQualityIssue, DATA_QUALITY_CATEGORY, DATA_QUALITY_SEVERITY, normalizeWorkbookHeader } from "../../truth/normalization/normalization.js";

export const WORKBOOK_AUTHORITY_MAP = Object.freeze({
  level1_primary_facts: ["QBO Form / tbl_QBO_Form_Results", "Non_meeting_QBO / Non_meeting_QBO"],
  level2_canonical_truth: ["normalized Response ID", "canonical account", "canonical SDR", "QBO eligibility", "Booked Date", "Actual Date", "normalized meeting datetime", "canonical outcome", "signals", "ratings", "ownership mappings"],
  level3_current_dimensions: ["tbl_Team_Mapping", "TL_ATL_EMAIL_TABLE", "AO_Client", "APM_AO", "Slack mapping tables"],
  level4_operational_snapshots: ["APM_team_Tracker", "Future_not_accepted_qbos"],
  level5_automation_control: ["Automation_Control", "ChuckOPSmeet", "Slack-channel mappings"]
});

export function parseTruthWorkbook(arrayBuffer, config = {}) {
  const workbook = read(arrayBuffer, { type: "array", cellDates: false, cellNF: false, cellText: false, bookFiles: true });
  const tableIndex = extractOoxmlTableIndex(workbook);
  const qboRows = getNamedTableRows(workbook, tableIndex, "tbl_QBO_Form_Results") || getSheetRows(workbook, ["QBO Form", "QBO Form Results", "QFR"]);
  const nonMeetingRows = getNamedTableRows(workbook, tableIndex, "Non_meeting_QBO") || getSheetRows(workbook, ["Non_meeting_QBO", "Non meeting QBO", "Non-meeting QBO"]);
  const mappingRows = getSheetRows(workbook, ["Mapping"]);
  if (!qboRows) throw new Error("QFR workbook is missing the 'QBO Form' sheet/table.");
  if (!nonMeetingRows) throw new Error("QFR workbook is missing the 'Non_meeting_QBO' sheet/table.");
  if (!mappingRows) throw new Error("QFR workbook is missing the 'Mapping' sheet.");

  const namedMappingTables = Object.fromEntries(["tbl_Team_Mapping", "TL_ATL_EMAIL_TABLE", "ATL_SLACK_CHANNEL_TABLE", "AO_Client", "APM_AO"].map(name => [name, getNamedTableRows(workbook, tableIndex, name)?.rows || null]).filter(([, rows]) => rows));
  const operationalTables = Object.fromEntries(["APM_team_Tracker", "Future_not_accepted_qbos"].map(name => [name, getNamedTableRows(workbook, tableIndex, name)?.rows || null]).filter(([, rows]) => rows));
  const apmSheet = getSheetRows(workbook, ["APM Team"]);

  return parseTruthWorkbookRows({
    meetingRows: qboRows.rows,
    nonMeetingRows: nonMeetingRows.rows,
    mappingRows: mappingRows.rows,
    namedMappingTables,
    operationalSnapshotRows: apmSheet?.rows || [],
    operationalSnapshotTables: operationalTables,
    sourceWorkbookSheets: workbook.SheetNames,
    sourceSheetNames: { meetings: qboRows.name, nonMeetingQbos: nonMeetingRows.name, mappings: mappingRows.name, apmTeam: apmSheet?.name || "" },
    tableSources: tableIndex
  }, config);
}

export function parseTruthWorkbookRows(input = {}, config = {}) {
  const effectiveConfig = { timezone: "America/Chicago", slotMinutes: 30, currentTeamLeadName: "Pranil P", ...config, validateSchema: true };
  const mappingRows = input.mappingRows || [];
  const mappings = Object.keys(input.namedMappingTables || {}).length
    ? parseMappingTables(input.namedMappingTables, mappingRows, effectiveConfig)
    : parseMappingSheet(mappingRows, effectiveConfig);

  const meetings = parseMeetingRows(input.meetingRows || [], mappings, effectiveConfig);
  const nonMeetingQbos = parseNonMeetingRows(input.nonMeetingRows || [], mappings, effectiveConfig);
  const eligibleMeetingQbos = meetings.filter(record => record.qboEligible);
  const eligibleNonMeetingQbos = nonMeetingQbos.filter(record => record.qboEligible && ["NDA", "RFQ"].includes(record.qboType));
  const qbos = [...eligibleMeetingQbos, ...eligibleNonMeetingQbos];
  const allRecords = [...meetings, ...nonMeetingQbos];

  attachIdentityConflictLineage(mappings.organization, allRecords);
  validateResponseIdLineage(allRecords);

  const accounts = canonicalAccountUniverse(meetings, nonMeetingQbos, mappings);
  ensureFactOnlyAccountOwnership(mappings.organization, accounts);
  const people = uniquePeople([
    ...mappings.people,
    ...allRecords.map(record => ({ email: record.email, sdrName: record.sdrName, memberId: record.memberId, slackName: record.slackName, atl: record.atl, teamLead: record.teamLead, recordedTeamLead: record.recordedTeamLead }))
  ]);
  const directories = buildTruthDirectories({ meetings, nonMeetingQbos, mappings, organization: mappings.organization });
  const canonicalAccounts = directories.ACCOUNT_DIRECTORY.length ? directories.ACCOUNT_DIRECTORY : accounts;
  const accountAliases = buildAccountAliases(canonicalAccounts);
  const personAliases = buildPersonAliases(people);
  const indexes = buildIndexes({ meetings, qbos, people, accounts: canonicalAccounts });

  const snapshotIssues = [...(mappings.dataQualityIssues || [])];
  const operationalSnapshots = reconcileOperationalSnapshots(input.operationalSnapshotTables, input.operationalSnapshotRows, allRecords);
  snapshotIssues.push(...operationalSnapshots.issues);

  return {
    truthVersion: 7,
    sourceWorkbookSheets: input.sourceWorkbookSheets || [],
    sourceTables: {
      meetings: "QBO Form / tbl_QBO_Form_Results (PRIMARY)",
      nonMeetingQbos: "Non_meeting_QBO / Non_meeting_QBO (PRIMARY)",
      mappings: "Mapping named/current tables (DIMENSION)",
      apmTeam: "APM Team / APM_team_Tracker + Future_not_accepted_qbos (AUDIT ONLY; cannot override canonical facts)"
    },
    sourceAuthority: WORKBOOK_AUTHORITY_MAP,
    tableSources: input.tableSources || {},
    meetings,
    nonMeetingQbos,
    qbos,
    allRecords,
    mappings: serializeMappings(mappings),
    organization: mappings.organization,
    accounts: canonicalAccounts,
    directories,
    accountAliases,
    personAliases,
    people,
    indexes,
    operationalSnapshots,
    dataQualityIssues: snapshotIssues,
    counts: {
      meetingRows: meetings.length,
      approvedMeetingQbos: eligibleMeetingQbos.length,
      nonMeetingRows: nonMeetingQbos.length,
      nonMeetingQbos: eligibleNonMeetingQbos.length,
      ndaQbos: eligibleNonMeetingQbos.filter(row => row.qboType === "NDA").length,
      rfqQbos: eligibleNonMeetingQbos.filter(row => row.qboType === "RFQ").length,
      totalEligibleQbos: qbos.length,
      callSummaries: meetings.filter(row => row.callSummary).length,
      responseIds: allRecords.length,
      canonicalAccounts: canonicalAccounts.length,
      canonicalSdrs: directories.SDR_DIRECTORY.length
    }
  };
}

export function extractOoxmlTableIndex(workbook = {}) {
  const files = workbook?.files || {};
  if (!files || typeof files !== "object") return {};
  try {
    const workbookXml = fileText(files, "xl/workbook.xml");
    const workbookRels = fileText(files, "xl/_rels/workbook.xml.rels");
    if (!workbookXml || !workbookRels) return {};
    const relTargets = relationshipTargets(workbookRels);
    const sheetByPath = {};
    for (const match of workbookXml.matchAll(/<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"[^>]*\/?\s*>/g)) {
      const target = relTargets[match[2]];
      if (!target) continue;
      sheetByPath[normalizeZipPath(`xl/${target.replace(/^\//, "")}`)] = decodeXml(match[1]);
    }
    const result = {};
    for (const [sheetPath, sheetName] of Object.entries(sheetByPath)) {
      const relPath = worksheetRelPath(sheetPath);
      const relXml = fileText(files, relPath);
      const sheetXml = fileText(files, sheetPath);
      if (!relXml || !sheetXml) continue;
      const targets = relationshipTargets(relXml);
      for (const part of sheetXml.matchAll(/<tablePart\b[^>]*r:id="([^"]+)"[^>]*\/?\s*>/g)) {
        const target = targets[part[1]];
        if (!target) continue;
        const tablePath = resolveZipRelative(sheetPath, target);
        const tableXml = fileText(files, tablePath);
        const m = tableXml.match(/<table\b[^>]*(?:name|displayName)="([^"]+)"[^>]*ref="([^"]+)"/i) || tableXml.match(/<table\b[^>]*ref="([^"]+)"[^>]*(?:name|displayName)="([^"]+)"/i);
        if (!m) continue;
        const reversed = /^[A-Z]+\d+:/i.test(m[1]);
        const name = decodeXml(reversed ? m[2] : m[1]);
        const ref = reversed ? m[1] : m[2];
        result[name] = { name, sheetName, ref, tablePath };
      }
    }
    return result;
  } catch {
    return {};
  }
}

function getNamedTableRows(workbook, tableIndex, name) {
  const match = Object.entries(tableIndex || {}).find(([tableName]) => normalizeName(tableName) === normalizeName(name));
  if (!match) return null;
  const [, meta] = match;
  const ws = workbook.Sheets?.[meta.sheetName];
  if (!ws) return null;
  return { name: meta.sheetName, tableName: meta.name, rows: utils.sheet_to_json(ws, { header: 1, raw: true, defval: "", blankrows: false, range: meta.ref }) };
}

function getSheetRows(workbook, candidates) {
  const name = workbook.SheetNames.find(sheetName => candidates.some(candidate => normalizeName(sheetName) === normalizeName(candidate)));
  if (!name) return null;
  return { name, rows: utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: true, defval: "", blankrows: false }) };
}

function canonicalAccountUniverse(meetings, nonMeetingQbos, mappings) {
  const values = [
    ...meetings.map(r => r.account), ...nonMeetingQbos.map(r => r.account),
    ...[...mappings.coeByAccount.values()].map(r => r.account), ...[...mappings.apmByAccount.values()].map(r => r.account)
  ];
  const map = new Map();
  for (const value of values) { const clean = canonicalText(value); const key = normalizeName(clean); if (clean && key && !map.has(key)) map.set(key, clean); }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

function ensureFactOnlyAccountOwnership(organization, accounts) {
  if (!organization) return;
  organization.accountOwnership ||= {};
  for (const account of accounts) {
    const key = normalizeName(account);
    if (!organization.accountOwnership[key]) organization.accountOwnership[key] = { account, coe: null, apm: null };
  }
}

function reconcileOperationalSnapshots(namedTables = {}, fallbackRows = [], records = []) {
  const rows = [];
  for (const [tableName, tableRows] of Object.entries(namedTables || {})) rows.push(...snapshotRows(tableRows, tableName));
  if (!rows.length && Array.isArray(fallbackRows) && fallbackRows.length) rows.push(...scanSnapshotSheet(fallbackRows));
  const byId = Object.fromEntries(records.map(record => [canonicalText(record.responseId), record]));
  const issues = [];
  for (const row of rows) {
    const canonical = byId[row.responseId];
    if (!canonical) continue;
    const conflicts = [];
    if (row.actualDate && canonical.actualDate && row.actualDate !== canonical.actualDate) conflicts.push(["Actual Date", canonical.actualDate, row.actualDate]);
    if (row.verdict && canonical.verdict && normalizeName(row.verdict) !== normalizeName(canonical.verdict)) conflicts.push(["Verdict", canonical.verdict, row.verdict]);
    if (row.event && canonical.event && normalizeName(row.event) !== normalizeName(canonical.event)) conflicts.push(["Event", canonical.event, row.event]);
    if (conflicts.length) issues.push(dataQualityIssue({ severity: DATA_QUALITY_SEVERITY.WARN, category: DATA_QUALITY_CATEGORY.SNAPSHOT_CONFLICT, code: "OPERATIONAL_SNAPSHOT_CONFLICT", message: `Operational snapshot disagrees with primary QBO truth for Response ID ${row.responseId}; primary fact was preserved.`, responseId: row.responseId, snapshotTable: row.tableName, conflicts }));
  }
  return { canOverrideCanonicalFacts: false, records: rows, issues, recordCount: rows.length };
}

function snapshotRows(tableRows, tableName) {
  if (!Array.isArray(tableRows) || !tableRows.length) return [];
  const headers = (tableRows[0] || []).map(normalizeWorkbookHeader);
  const index = key => headers.findIndex(h => h === normalizeWorkbookHeader(key));
  const idIndex = ["response id", "column1", "id"].map(index).find(i => i >= 0) ?? -1;
  if (idIndex < 0) return [];
  const actualIndex = index("actual date"), verdictIndex = index("verdict"), eventIndex = index("event");
  return tableRows.slice(1).map(row => ({ responseId: canonicalText(row?.[idIndex]), actualDate: normalizeDateish(row?.[actualIndex]), verdict: canonicalText(row?.[verdictIndex]), event: canonicalText(row?.[eventIndex]), tableName })).filter(row => row.responseId);
}

function scanSnapshotSheet(rows) {
  const result = [];
  for (let r = 0; r < Math.min(rows.length, 80); r += 1) {
    const headers = (rows[r] || []).map(normalizeWorkbookHeader);
    if (!(headers.includes("response id") || headers.includes("column1"))) continue;
    const block = [rows[r], ...rows.slice(r + 1)];
    result.push(...snapshotRows(block, `APM Team block ${r + 1}`));
  }
  return dedupeSnapshotRows(result);
}
function dedupeSnapshotRows(rows) { const seen = new Set(); return rows.filter(row => { const key = `${row.tableName}|${row.responseId}`; if (seen.has(key)) return false; seen.add(key); return true; }); }
function normalizeDateish(value) { const clean = canonicalText(value); if (!clean) return ""; const d = new Date(clean); if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10); return clean; }

function attachIdentityConflictLineage(organization, records) {
  if (!organization || !Array.isArray(organization.identityConflicts)) return;
  for (const conflict of organization.identityConflicts) conflict.affectedResponseIds = records.filter(record => canonicalText(record.memberId) === canonicalText(conflict.memberId)).map(record => canonicalText(record.responseId)).filter(Boolean);
}
function validateResponseIdLineage(records) {
  const seen = new Map();
  for (const record of records) {
    const id = canonicalText(record.responseId);
    if (!id) throw new Error(`${record.sourceSheet || "QFR"} contains a record without Response ID.`);
    if (canonicalText(record.id) !== id) throw new Error(`Response ID lineage mismatch for ${record.sourceSheet || "QFR"} Response ID ${id}.`);
    if (seen.has(id)) throw new Error(`Duplicate Response ID ${id} found in ${seen.get(id)} and ${record.sourceSheet}.`);
    seen.set(id, record.sourceSheet || "QFR");
  }
}
function buildIndexes({ meetings, qbos, people, accounts }) { return { meetingsByAccount: groupIds(meetings, r => normalizeName(r.account)), meetingsBySdr: groupIds(meetings, r => normalizeName(r.sdrName)), qbosByAccount: groupIds(qbos, r => normalizeName(r.account)), qbosBySdr: groupIds(qbos, r => normalizeName(r.sdrName)), peopleByName: Object.fromEntries(people.map(p => [normalizeName(p.sdrName), p])), accountNames: accounts }; }
function groupIds(records, keyFn) { const out = {}; for (const r of records) { const key = keyFn(r); if (!key) continue; (out[key] ||= []).push(r.id); } return out; }
function buildAccountAliases(accounts) { const aliases = {}; const add = (a, c) => { const k = normalizeName(a); if (!k) return; if (!(k in aliases)) aliases[k] = c; else if (aliases[k] !== c) aliases[k] = ""; }; for (const account of accounts) { add(account, account); const tokens = normalizeName(account).split(" ").filter(Boolean); if (tokens.length > 1 && tokens[0].length >= 4) add(tokens[0], account); } add("E and M", "E&M"); add("E & M", "E&M"); add("EM", "E&M"); return aliases; }
function buildPersonAliases(people) { const aliases = {}; const add = (a, c) => { const k = normalizeName(a); if (!k || !c) return; if (!(k in aliases)) aliases[k] = c; else if (aliases[k] !== c) aliases[k] = ""; }; for (const p of people) { const c = p.sdrName; const tokens = normalizeName(c).split(" ").filter(Boolean); add(c, c); add(p.slackName, c); add(p.memberId, c); if (p.email) add(String(p.email).split("@")[0].replace(/[._-]+/g, " "), c); if (tokens.length) add(tokens[0], c); if (tokens.length >= 2) add(`${tokens[0]} ${tokens.at(-1)[0]}`, c); } return aliases; }
function serializeMappings(m) { return { people: m.people, coeOwners: [...m.coeByAccount.values()], apmOwners: [...m.apmByAccount.values()], atlChannels: m.atlChannels, organization: m.organization, currentTeamLead: m.currentTeamLead, legacyTeamLeads: m.legacyTeamLeads, legacyIdentityMappings: m.legacyIdentityMappings, dataQualityIssues: m.dataQualityIssues }; }
function uniquePeople(people) { const seen = new Set(), out = []; for (const p of people) { const key = String(p.email || p.sdrName || "").toLowerCase().trim(); if (!key || seen.has(key)) continue; seen.add(key); out.push(p); } return out.sort((a, b) => String(a.sdrName).localeCompare(String(b.sdrName))); }

function relationshipTargets(xml) { const out = {}; for (const m of String(xml).matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*\/?\s*>/g)) out[m[1]] = decodeXml(m[2]); return out; }
function fileText(files, path) { const key = Object.keys(files).find(k => normalizeZipPath(k) === normalizeZipPath(path)); if (!key) return ""; const value = files[key]; const content = value?.content ?? value; if (typeof content === "string") return content; if (content instanceof Uint8Array || ArrayBuffer.isView(content)) return new TextDecoder("utf-8").decode(content); if (content instanceof ArrayBuffer) return new TextDecoder("utf-8").decode(new Uint8Array(content)); return ""; }
function normalizeZipPath(path) { const parts = []; for (const p of String(path || "").replace(/\\/g, "/").split("/")) { if (!p || p === ".") continue; if (p === "..") parts.pop(); else parts.push(p); } return parts.join("/"); }
function resolveZipRelative(baseFile, target) { const dir = String(baseFile).replace(/\/[^/]*$/, ""); return normalizeZipPath(`${dir}/${target}`); }
function worksheetRelPath(sheetPath) { const dir = String(sheetPath).replace(/\/[^/]*$/, ""); const file = String(sheetPath).split("/").pop(); return `${dir}/_rels/${file}.rels`; }
function decodeXml(value) { return String(value || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">"); }
