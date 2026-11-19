// ======================================================
// CHUCK 3.9.97-ph1p0.7 - D1 OPERATIONAL TRUTH READER
// ======================================================
// Normal business analytics read D1. QFR workbook parsing remains an explicit
// ingestion/diagnostic path only. This module builds the smallest compatible
// canonical snapshot needed by existing deterministic planners/executors.
// ======================================================

import { normalizeName } from "../../truth/canonical/mapping.js";
import { isUnknownSdrValue } from "../../../identity/ownership.js";
import { parseClockText, zonedDateTimeToEpoch } from "../../../core/dateTime.js";

const ANALYTICS_SCHEMA = "phase1-d1-operational-v1";
const DEFAULT_TIME_ZONE = "America/Chicago";
const MAX_IDS = 250;
const canonicalDirectoryMode = env =>
  String(env?.CHUCK_CANONICAL_OPS_READS_ENABLED || "").toLowerCase() === "true";


export async function loadD1DirectorySnapshot(env = {}) {
  const fixture = testFixture(env);
  if (fixture) return fixture;
  const db = getDb(env);
  const canonical=canonicalDirectoryMode(env);
  const accountTable=canonical?"v_canonical_account_team_current":"account_team_mapping";
  const sdrTable=canonical?"v_canonical_sdr_reporting_current":"sdr_reporting_mapping";
  const personTable=canonical?"v_canonical_org_people_current":"org_people";
  const [accountRows, sdrRows, orgRows, latestRefresh, counts] = await Promise.all([
    queryRows(db, `
      SELECT account, coe_member_id, sdr_member_id, apm_member_id, pm_member_id, active
      FROM ${accountTable}
      WHERE active = 1
      ORDER BY account COLLATE NOCASE ASC
    `),
    queryRows(db, `
      SELECT sdr_member_id, sdr_name, sdr_email,
             atl_member_id, atl_name, atl_email,
             tl_member_id, tl_name, tl_email, active
      FROM ${sdrTable}
      WHERE active = 1
      ORDER BY sdr_name COLLATE NOCASE ASC, sdr_member_id ASC
    `),
    queryRows(db, `
      SELECT member_id, name, email, team, role, manager_member_id, active
      FROM ${personTable}
      WHERE active = 1
      ORDER BY name COLLATE NOCASE ASC, member_id ASC
    `),
    queryFirst(db, `
      SELECT run_id, started_at, completed_at, status,
             meeting_rows_seen, nonmeeting_rows_seen,
             rows_inserted, rows_updated, rows_failed, error_message
      FROM qfr_refresh_runs
      ORDER BY started_at DESC
      LIMIT 1
    `),
    queryFirst(db, `
      SELECT
        COUNT(*) AS response_ids,
        SUM(CASE WHEN record_type='Meeting' THEN 1 ELSE 0 END) AS meeting_rows,
        SUM(CASE WHEN record_type='Meeting' AND is_approved=1 THEN 1 ELSE 0 END) AS approved_meetings,
        SUM(CASE WHEN qbo='NDA' THEN 1 ELSE 0 END) AS nda_qbos,
        SUM(CASE WHEN qbo='RFQ' THEN 1 ELSE 0 END) AS rfq_qbos,
        SUM(CASE WHEN TRIM(COALESCE(call_summary,''))<>'' THEN 1 ELSE 0 END) AS call_summaries
      FROM qbo_records
    `)
  ]);
  return buildBaseSnapshot({ accountRows, sdrRows, orgRows, latestRefresh, counts, cacheSource: "d1-operational-directory" });
}

export async function loadD1AnalysisSnapshot(env = {}, plan = {}) {
  const fixture = testFixture(env);
  if (fixture) return fixture;
  const db = getDb(env);
  const directory = await loadD1DirectorySnapshot(env);
  const scope = compileSqlScope(plan);
  const { sql, params } = candidateQuery(scope,{canonical:canonicalDirectoryMode(env)});
  const rows = await queryRows(db, sql, params);
  const snapshot = buildRecordSnapshot(directory, rows, {
    cacheSource: "d1-operational-analysis",
    sqlScope: scope
  });
  return snapshot;
}

export async function loadD1RecordsByIds(env = {}, ids = []) {
  const requested = unique(ids.map(clean).filter(Boolean)).slice(0, MAX_IDS);
  const fixture = testFixture(env);
  if (fixture) return testFixtureRecords(fixture, requested);
  const db = getDb(env);
  const directory = await loadD1DirectorySnapshot(env);
  if (!requested.length) {
    return buildRecordSnapshot(directory, [], {
      cacheSource: "d1-operational-records",
      requestedRecordIds: []
    });
  }
  const placeholders = requested.map(() => "?").join(",");
  const rows = await queryRows(db, `${baseRecordSelect({canonical:canonicalDirectoryMode(env)})} WHERE q.id IN (${placeholders}) ORDER BY q.updated_at DESC, q.id ASC`, requested);
  return buildRecordSnapshot(directory, rows, {
    cacheSource: "d1-operational-records",
    requestedRecordIds: requested
  });
}

export function compileSqlScope(plan = {}) {
  const queryPlan = plan?.queryPlan && typeof plan.queryPlan === "object" ? plan.queryPlan : null;
  const directPipeline = queryPlan?.mode === "single" ? queryPlan : (!queryPlan && plan?.datasets ? plan : null);
  const scopePeriod = directPipeline?.scope?.period || null;
  const businessPeriod = plan?.period || null;
  const dateField = canonicalDateField(
    scopePeriod?.date_field ||
    (String(plan?.dateBasis || "").toLowerCase() === "execution" ? "actual_date" : "achievement_date")
  );
  let startDate = dateKey(scopePeriod?.start || businessPeriod?.startDate);
  let endDate = dateKey(scopePeriod?.end || businessPeriod?.endDate);

  if (startDate && endDate && needsPriorWindow(plan) && !plan?.comparisonPeriod?.startDate) {
    const startMs = Date.parse(`${startDate}T00:00:00Z`);
    const endMs = Date.parse(`${endDate}T00:00:00Z`);
    const days = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);
    startDate = new Date(startMs - days * 86400000).toISOString().slice(0, 10);
  }
  if (plan?.comparisonPeriod?.startDate) startDate = minDate(startDate, dateKey(plan.comparisonPeriod.startDate));
  if (plan?.comparisonPeriod?.endDate) endDate = maxDate(endDate, dateKey(plan.comparisonPeriod.endDate));

  const accounts = unique([
    ...(Array.isArray(plan?.accounts) ? plan.accounts : []),
    plan?.account,
    ...filterValues(directPipeline, "account")
  ].map(clean).filter(Boolean));
  const allPeople = unique([
    ...(Array.isArray(plan?.people) ? plan.people : []),
    plan?.person,
    ...filterValues(directPipeline, "sdr")
  ].map(clean).filter(Boolean));
  const unknownSdr = allPeople.some(isUnknownSdrValue);
  const people = allPeople.filter(value => !isUnknownSdrValue(value));
  const qboTypes = unique([
    ...(Array.isArray(plan?.qboTypes) ? plan.qboTypes : []),
    ...(Array.isArray(plan?.analysis?.qboTypes) ? plan.analysis.qboTypes : []),
    ...filterValues(directPipeline, "qbo_type")
  ].map(value => normalizeQbo(value)).filter(Boolean));
  const recordTypes = inferRecordTypes(plan, directPipeline);

  return {
    dateField,
    startDate,
    endDate,
    accounts,
    people,
    unknownSdr,
    qboTypes,
    recordTypes,
    allAvailable: Boolean(scopePeriod ? false : businessPeriod?.kind === "all-history" || (!startDate && !endDate)),
    source: directPipeline ? "query-plan" : "business-plan"
  };
}

function candidateQuery(scope, {canonical=false} = {}) {
  const clauses = [];
  const params = [];
  if (scope.startDate) {
    if (scope.dateField === "achievement_date") {
      clauses.push(`(q.achievement_date >= ? OR (q.achievement_date IS NULL AND q.booked_date >= ?))`);
      params.push(scope.startDate, scope.startDate);
    } else {
      clauses.push(`q.${scope.dateField} >= ?`);
      params.push(scope.startDate);
    }
  }
  if (scope.endDate) {
    if (scope.dateField === "achievement_date") {
      clauses.push(`(q.achievement_date <= ? OR (q.achievement_date IS NULL AND q.booked_date <= ?))`);
      params.push(scope.endDate, scope.endDate);
    } else {
      clauses.push(`q.${scope.dateField} <= ?`);
      params.push(scope.endDate);
    }
  }
  if (scope.accounts.length) {
    clauses.push(`q.account IN (${scope.accounts.map(() => "?").join(",")})`);
    params.push(...scope.accounts);
  }
  if (scope.people.length || scope.unknownSdr) {
    const resolvedSdr = `LOWER(TRIM(CASE WHEN q.refresh_run_id LIKE 'HISTORICAL_%' THEN COALESCE(se.sdr_name, '') ELSE COALESCE(se.sdr_name, sa.sdr_name, '') END))`;
    const personClauses = [];
    if (scope.people.length) {
      personClauses.push(`${resolvedSdr} IN (${scope.people.map(() => "LOWER(TRIM(?))").join(",")})`);
      params.push(...scope.people);
    }
    if (scope.unknownSdr) personClauses.push(`(${resolvedSdr} = '' OR ${resolvedSdr} = 'unknown sdr')`);
    clauses.push(`(${personClauses.join(" OR ")})`);
  }
  if (scope.qboTypes.length) {
    clauses.push(`q.qbo IN (${scope.qboTypes.map(() => "?").join(",")})`);
    params.push(...scope.qboTypes);
  }
  if (scope.recordTypes.length) {
    clauses.push(`q.record_type IN (${scope.recordTypes.map(() => "?").join(",")})`);
    params.push(...scope.recordTypes);
  }
  const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
  return { sql: `${baseRecordSelect({canonical})}${where} ORDER BY q.updated_at ASC, q.id ASC`, params };
}

function baseRecordSelect({canonical=false}={}) {
  const accounts=canonical?'v_canonical_account_team_current':'account_team_mapping';
  const sdrs=canonical?'v_canonical_sdr_reporting_current':'sdr_reporting_mapping';
  return `
    SELECT
      q.*,
      CASE WHEN q.refresh_run_id LIKE 'HISTORICAL_%' THEN COALESCE(se.sdr_member_id, '') ELSE COALESCE(se.sdr_member_id, sa.sdr_member_id, '') END AS resolved_sdr_member_id,
      CASE WHEN q.refresh_run_id LIKE 'HISTORICAL_%' THEN COALESCE(se.sdr_name, '') ELSE COALESCE(se.sdr_name, sa.sdr_name, '') END AS resolved_sdr_name,
      CASE WHEN q.refresh_run_id LIKE 'HISTORICAL_%' THEN COALESCE(se.sdr_email, q.email, '') ELSE COALESCE(se.sdr_email, sa.sdr_email, q.email, '') END AS resolved_sdr_email,
      CASE WHEN q.refresh_run_id LIKE 'HISTORICAL_%' THEN COALESCE(se.atl_member_id, '') ELSE COALESCE(se.atl_member_id, sa.atl_member_id, '') END AS resolved_atl_member_id,
      CASE WHEN q.refresh_run_id LIKE 'HISTORICAL_%' THEN COALESCE(NULLIF(q.atl,''), se.atl_name, '') ELSE COALESCE(NULLIF(q.atl,''), se.atl_name, sa.atl_name, '') END AS resolved_atl_name,
      CASE WHEN q.refresh_run_id LIKE 'HISTORICAL_%' THEN COALESCE(se.tl_member_id, '') ELSE COALESCE(se.tl_member_id, sa.tl_member_id, '') END AS resolved_tl_member_id,
      CASE WHEN q.refresh_run_id LIKE 'HISTORICAL_%' THEN COALESCE(NULLIF(q.team_lead,''), se.tl_name, '') ELSE COALESCE(NULLIF(q.team_lead,''), se.tl_name, sa.tl_name, '') END AS resolved_tl_name,
      COALESCE(a.coe_member_id, '') AS resolved_coe_member_id,
      COALESCE(a.apm_member_id, '') AS resolved_apm_member_id,
      COALESCE(a.pm_member_id, '') AS resolved_pm_member_id
    FROM qbo_records q
    LEFT JOIN ${accounts} a
      ON a.account = q.account AND a.active = 1
    LEFT JOIN ${sdrs} se
      ON LOWER(TRIM(se.sdr_email)) = LOWER(TRIM(q.email)) AND se.active = 1
    LEFT JOIN ${sdrs} sa
      ON sa.sdr_member_id = a.sdr_member_id AND sa.active = 1
  `;
}

function buildRecordSnapshot(directory, rows, metadata = {}) {
  const accountOwnership = directory?.organization?.accountOwnership || {};
  const records = rows.map(row => toCanonicalCompatibleRecord(row, accountOwnership));
  const meetings = records.filter(row => row.kind === "Meeting");
  const nonMeetingQbos = records.filter(row => row.kind !== "Meeting");
  const qbos = records.filter(row => row.qboEligible !== false && (row.kind === "Meeting" || ["NDA", "RFQ"].includes(row.qboType)));
  const counts = {
    meetingRows: meetings.length,
    approvedMeetingQbos: meetings.filter(row => row.qboEligible).length,
    nonMeetingRows: nonMeetingQbos.length,
    nonMeetingQbos: nonMeetingQbos.filter(row => row.qboEligible).length,
    ndaQbos: nonMeetingQbos.filter(row => row.qboType === "NDA" && row.qboEligible).length,
    rfqQbos: nonMeetingQbos.filter(row => row.qboType === "RFQ" && row.qboEligible).length,
    totalEligibleQbos: qbos.length,
    callSummaries: meetings.filter(row => clean(row.callSummary)).length,
    responseIds: records.length,
    canonicalAccounts: directory.accounts.length,
    canonicalSdrs: directory.people.length
  };
  const snapshot = {
    ...directory,
    cacheSource: metadata.cacheSource || "d1-operational-analysis",
    metadata: { ...(directory.metadata || {}), ...metadata },
    meetings,
    nonMeetingQbos,
    qbos,
    allRecords: records,
    counts,
    indexes: buildIndexes(meetings, qbos, directory.people, directory.accounts)
  };
  return snapshot;
}

function buildBaseSnapshot({ accountRows, sdrRows, orgRows = [], latestRefresh, counts, cacheSource }) {
  const actors = new Map();
  const roleMembers = { SDR: [], COE: [], APM: [], PM: [], ATL: [], TL: [] };
  const roleAliases = { SDR: {}, COE: {}, APM: {}, PM: {}, ATL: {}, TL: {} };
  const ensureActor = (memberId, name, role) => {
    const id = canonicalMemberId(memberId);
    const display = clean(name) || id;
    if (!id && !display) return null;
    const key = id || `name:${normalizeName(display)}`;
    let actor = actors.get(key);
    if (!actor) {
      actor = { memberId: id, name: display, sdrName: "", email: "", roles: [], roleNames: {}, coeAccounts: [], apmAccounts: [], pmAccounts: [], tlSdrs: [], atlSdrs: [], ownedAccounts: [] };
      actors.set(key, actor);
    }
    if (display && (!actor.name || actor.name === actor.memberId)) actor.name = display;
    if (role && !actor.roles.includes(role)) actor.roles.push(role);
    if (role) {
      actor.roleNames[role] = unique([...(actor.roleNames[role] || []), display].filter(Boolean));
      pushUnique(roleMembers[role] ||= [], display);
      roleAliases[role] ||= {};
      if (display) roleAliases[role][normalizeName(display)] = display;
      if (id) roleAliases[role][normalizeName(id)] = display;
    }
    return actor;
  };

  const orgByMemberId = new Map();
  for (const row of orgRows || []) {
    const memberId = canonicalMemberId(row.member_id);
    if (!memberId) continue;
    orgByMemberId.set(memberId, row);
    const actor = ensureActor(memberId, clean(row.name) || memberId, clean(row.role).toUpperCase());
    if (actor) {
      actor.email = clean(row.email) || actor.email;
      actor.managerMemberId = canonicalMemberId(row.manager_member_id);
    }
  }

  const people = [];
  const bySdrMember = new Map();
  const bySdrEmail = new Map();
  for (const row of sdrRows) {
    const sdrName = clean(row.sdr_name);
    const sdrMemberId = canonicalMemberId(row.sdr_member_id);
    const sdrEmail = clean(row.sdr_email);
    const person = {
      sdrName, name: sdrName, memberId: sdrMemberId, slackId: sdrMemberId,
      email: sdrEmail, atl: clean(row.atl_name), teamLead: clean(row.tl_name),
      atlSlackId: clean(row.atl_member_id), tlSlackId: clean(row.tl_member_id), roles: ["SDR"]
    };
    people.push(person);
    if (sdrMemberId) bySdrMember.set(sdrMemberId, person);
    if (sdrEmail) bySdrEmail.set(sdrEmail.toLowerCase(), person);
    const sdrActor = ensureActor(sdrMemberId, sdrName, "SDR");
    if (sdrActor) { sdrActor.sdrName = sdrName; sdrActor.email = sdrEmail; }
    const atl = ensureActor(row.atl_member_id, row.atl_name, "ATL");
    if (atl && sdrName) pushUnique(atl.atlSdrs, sdrName);
    const tl = ensureActor(row.tl_member_id, row.tl_name, "TL");
    if (tl && sdrName) pushUnique(tl.tlSdrs, sdrName);
  }

  const accounts = accountRows.map(row => clean(row.account)).filter(Boolean);
  const accountOwnership = {};
  for (const row of accountRows) {
    const account = clean(row.account);
    const key = normalizeName(account);
    const sdr = bySdrMember.get(canonicalMemberId(row.sdr_member_id)) || null;
    const coeId = canonicalMemberId(row.coe_member_id);
    const apmId = canonicalMemberId(row.apm_member_id);
    const pmId = canonicalMemberId(row.pm_member_id);
    const coeName = clean(orgByMemberId.get(coeId)?.name) || coeId;
    const apmName = clean(orgByMemberId.get(apmId)?.name) || apmId;
    const pmName = clean(orgByMemberId.get(pmId)?.name) || pmId;
    const coe = ensureActor(coeId, coeName, "COE");
    const apm = ensureActor(apmId, apmName, "APM");
    const pm = ensureActor(pmId, pmName, "PM");
    const sdrActor = sdr ? ensureActor(sdr.memberId, sdr.sdrName, "SDR") : null;
    if (coe) { pushUnique(coe.coeAccounts, account); pushUnique(coe.ownedAccounts, account); }
    if (apm) { pushUnique(apm.apmAccounts, account); pushUnique(apm.ownedAccounts, account); }
    if (pm) { pushUnique(pm.pmAccounts, account); pushUnique(pm.ownedAccounts, account); }
    if (sdrActor) pushUnique(sdrActor.ownedAccounts, account);
    accountOwnership[key] = {
      account,
      sdr: sdr ? { owner: sdr.sdrName, memberId: sdr.memberId, slack_id: sdr.memberId, source: "D1 account_team_mapping" } : null,
      coe: owner(coeId, coeName, "COE"),
      apm: owner(apmId, apmName, "APM"),
      pm: owner(pmId, pmName, "PM")
    };
  }

  const actorList = [...actors.values()];
  const byMemberId = Object.fromEntries(actorList.filter(a => a.memberId).map(a => [a.memberId, a]));
  const personAliases = {};
  for (const person of people) {
    addAlias(personAliases, person.sdrName, person.sdrName);
    addAlias(personAliases, person.memberId, person.sdrName);
    addAlias(personAliases, person.email, person.sdrName);
    addAlias(personAliases, String(person.email || "").split("@")[0].replace(/[._-]+/g, " "), person.sdrName);
  }
  const accountAliases = {};
  for (const account of accounts) {
    addAlias(accountAliases, account, account);
    const first = normalizeName(account).split(" ")[0];
    if (first?.length >= 4 && !accountAliases[first]) accountAliases[first] = account;
  }

  const latest = latestRefresh || {};
  const metadata = {
    name: "CHUCK_DATA_DB/qbo_records",
    lastRefreshRunId: clean(latest.run_id),
    lastRefreshStatus: clean(latest.status),
    lastRefreshStartedAt: clean(latest.started_at),
    lastRefreshCompletedAt: clean(latest.completed_at),
    lastModified: clean(latest.completed_at || latest.started_at),
    sourceAuthority: "D1 operational truth"
  };
  const numericCounts = {
    meetingRows: number(counts?.meeting_rows),
    approvedMeetingQbos: number(counts?.approved_meetings),
    nonMeetingRows: Math.max(0, number(counts?.response_ids) - number(counts?.meeting_rows)),
    nonMeetingQbos: number(counts?.nda_qbos) + number(counts?.rfq_qbos),
    ndaQbos: number(counts?.nda_qbos),
    rfqQbos: number(counts?.rfq_qbos),
    totalEligibleQbos: number(counts?.approved_meetings) + number(counts?.nda_qbos) + number(counts?.rfq_qbos),
    callSummaries: number(counts?.call_summaries),
    responseIds: number(counts?.response_ids),
    canonicalAccounts: accounts.length,
    canonicalSdrs: people.length
  };
  const currentTeamLead = actorList.find(a => a.roles.includes("TL")) || null;
  return {
    truthVersion: 8,
    operationalTruthVersion: 1,
    cacheSchema: ANALYTICS_SCHEMA,
    cacheSource,
    metadata,
    accounts,
    people,
    accountAliases,
    personAliases,
    mappings: { people, coeOwners: [], apmOwners: [], organization: null },
    organization: {
      actors: actorList,
      byMemberId,
      roleMembers,
      roleAliases,
      accountOwnership,
      currentTeamLead: currentTeamLead ? { name: currentTeamLead.name, memberId: currentTeamLead.memberId } : null,
      dataSource: "CHUCK_DATA_DB"
    },
    counts: numericCounts,
    meetings: [], nonMeetingQbos: [], qbos: [], allRecords: [], dataQualityIssues: []
  };
}

function toCanonicalCompatibleRecord(row, accountOwnership) {
  const isMeeting = clean(row.record_type) === "Meeting";
  const qboType = isMeeting ? "Meeting" : normalizeQbo(row.qbo);
  const meetingMinutes = parseClockText(row.meeting_time);
  const timeZone = clean(row.time_zone) || DEFAULT_TIME_ZONE;
  const actualDate = dateKey(row.actual_date);
  const startEpoch = isMeeting && actualDate && Number.isFinite(meetingMinutes)
    ? zonedDateTimeToEpoch(actualDate, meetingMinutes, timeZone)
    : null;
  const approvedBoolean = isMeeting ? Number(row.is_approved || 0) === 1 : true;
  const accountKey = normalizeName(row.account);
  const mapped = accountOwnership?.[accountKey] || {};
  const sdrName = clean(row.resolved_sdr_name);
  const memberId = clean(row.resolved_sdr_member_id);
  const atl = clean(row.resolved_atl_name || row.atl);
  const atlSlackId = clean(row.resolved_atl_member_id);
  const tl = clean(row.resolved_tl_name || row.team_lead);
  const tlSlackId = clean(row.resolved_tl_member_id);
  return {
    id: clean(row.id),
    responseId: clean(row.id),
    recordId: clean(row.id),
    kind: isMeeting ? "Meeting" : "NonMeetingQBO",
    qboType,
    qboRaw: qboType,
    qboEligible: approvedBoolean,
    sourceSheet: "D1 qbo_records",
    sourceRef: `d1:qbo_records:${clean(row.id)}`,
    email: clean(row.email),
    bookedDate: dateKey(row.booked_date),
    achievementDate: dateKey(row.achievement_date || row.booked_date),
    qboAchievementDate: dateKey(row.achievement_date || row.booked_date),
    actualDate,
    sourceActualDate: actualDate,
    executionDate: actualDate,
    qboExecutionDate: actualDate,
    account: clean(row.account),
    prospectName: clean(row.prospect_name),
    prospectEmail: clean(row.prospect_email),
    jobTitle: clean(row.job_title),
    phoneNumber: clean(row.phone_number),
    company: clean(row.company_name),
    companyName: clean(row.company_name),
    osUpdate: clean(row.os_update),
    source: clean(row.source),
    meetingMinutes: Number.isFinite(meetingMinutes) ? meetingMinutes : null,
    sourceTimeZone: timeZone,
    rawSourceTimeZone: clean(row.time_zone),
    startEpoch: Number.isFinite(startEpoch) ? startEpoch : null,
    material: clean(row.material),
    volume: clean(row.volume),
    commodity: clean(row.commodity_offered),
    manufacturingProcess: clean(row.commodity_offered),
    specificPart: clean(row.specific_part),
    urgency: clean(row.urgency),
    callSummary: clean(row.call_summary),
    callRecording: clean(row.call_recording),
    sdrRating: finiteOrNull(row.sdr_rating),
    atl,
    atlSlackId,
    teamLead: tl,
    currentTeamLead: tl,
    currentTlSlackId: tlSlackId,
    tlSlackId,
    recordedHistoricalTeamLead: clean(row.team_lead),
    recordedTeamLead: clean(row.team_lead),
    tlRating: finiteOrNull(row.tl_rating),
    approved: clean(row.approved),
    approvedBoolean,
    clientInvited: clean(row.client_invited),
    inviteAccepted: clean(row.invite_accepted),
    verdict: clean(row.verdict),
    rawVerdict: clean(row.verdict),
    event: clean(row.event),
    qtMsop: clean(row.qt_msop),
    slackUpdate: clean(row.slack_update),
    istDateTime: clean(row.meeting_datetime_ist),
    cstDateTime: clean(row.meeting_datetime_ct),
    currentStatus: clean(row.canonical_status),
    status: clean(row.canonical_status),
    wasRescheduled: Number(row.is_rescheduled || 0) === 1,
    memberId,
    sdrName,
    slackName: sdrName,
    ownership: {
      sdr: memberId || sdrName ? { name: sdrName || memberId, owner: sdrName || memberId, memberId, slack_id: memberId } : null,
      atl: atl || atlSlackId ? { name: atl || atlSlackId, owner: atl || atlSlackId, memberId: atlSlackId, slack_id: atlSlackId } : null,
      tl: tl || tlSlackId ? { name: tl || tlSlackId, owner: tl || tlSlackId, memberId: tlSlackId, slack_id: tlSlackId } : null,
      current_tl: tl || tlSlackId ? { name: tl || tlSlackId, owner: tl || tlSlackId, memberId: tlSlackId, slack_id: tlSlackId } : null,
      coe: mapped.coe || null,
      apm: mapped.apm || null,
      pm: mapped.pm || null
    },
    accountOwnership: { coe: mapped.coe || null, apm: mapped.apm || null, pm: mapped.pm || null },
    refreshRunId: clean(row.refresh_run_id),
    updatedAt: clean(row.updated_at),
    leadDays: finiteOrNull(row.lead_days),
    ratingGap: finiteOrNull(row.rating_gap),
    dataOrigin: clean(row.refresh_run_id)==='CHUCK_SLACK'?'CHUCK_SLACK':
      clean(row.refresh_run_id).startsWith("HISTORICAL_")?"LegacyTracker":"QFR"
  };
}

function inferRecordTypes(plan, directPipeline) {
  const datasets = unique([
    ...(Array.isArray(directPipeline?.datasets) ? directPipeline.datasets : []),
    ...(Array.isArray(plan?.queryPlan?.datasets) ? plan.queryPlan.datasets : [])
  ]);
  if (datasets.length === 1 && datasets[0] === "qfr_meetings") return ["Meeting"];
  const intent = clean(plan?.intent);
  if (["meeting_search","meeting_signal_search","slot_search","rating_insight","call_insight"].includes(intent)) return ["Meeting"];
  return [];
}

function filterValues(pipeline, field) {
  const values = [];
  for (const filter of pipeline?.scope?.filters || []) {
    if (clean(filter?.field) !== field) continue;
    if (filter.operator === "eq" && filter.value !== undefined) values.push(filter.value);
    if (filter.operator === "in" && Array.isArray(filter.values)) values.push(...filter.values);
  }
  return values;
}

function needsPriorWindow(plan) {
  return ["qbo_compare","account_insight","sdr_insight","period_brief","management_brief"].includes(clean(plan?.intent));
}

function canonicalDateField(value) {
  const field = clean(value);
  if (["actual_date","booked_date","achievement_date"].includes(field)) return field;
  return field === "qboAchievementDate" ? "achievement_date" : field === "actualDate" ? "actual_date" : "achievement_date";
}

function normalizeQbo(value) {
  const text = clean(value).toUpperCase();
  if (text === "MEETING") return "Meeting";
  if (text === "NDA") return "NDA";
  if (text === "RFQ") return "RFQ";
  return "";
}

function buildIndexes(meetings, qbos, people, accounts) {
  return {
    meetingsByAccount: groupIds(meetings, row => normalizeName(row.account)),
    meetingsBySdr: groupIds(meetings, row => normalizeName(row.sdrName)),
    qbosByAccount: groupIds(qbos, row => normalizeName(row.account)),
    qbosBySdr: groupIds(qbos, row => normalizeName(row.sdrName)),
    peopleByName: Object.fromEntries((people || []).map(person => [normalizeName(person.sdrName), person])),
    accountNames: [...(accounts || [])]
  };
}
function groupIds(records, keyFn) { const out={}; for(const row of records){ const key=keyFn(row); if(!key) continue; (out[key] ||= []).push(row.id); } return out; }
function owner(memberId, display, role) { const id=canonicalMemberId(memberId); if(!id) return null; return { owner:clean(display)||id, name:clean(display)||id, memberId:id, slack_id:id, role, source:"D1 account_team_mapping" }; }
function canonicalMemberId(value){ const id=clean(value); if(!id) return ""; const lower=id.toLowerCase(); return ["0","null","undefined","na","n/a"].includes(lower) ? "" : id; }
function addAlias(target, alias, canonical){ const key=normalizeName(alias); if(!key||!canonical) return; if(!(key in target)) target[key]=canonical; else if(target[key]!==canonical) target[key]=""; }
function pushUnique(array, value){ const v=clean(value); if(v&&!array.includes(v)) array.push(v); }
function unique(values){ return [...new Set((values||[]).filter(value=>value!==null&&value!==undefined&&String(value).trim()!=="").map(value=>typeof value==="string"?value.trim():value))]; }
function clean(value){ return String(value ?? "").replace(/\s+/g," ").trim(); }
function finiteOrNull(value){ if(value===null||value===undefined||String(value).trim()==="") return null; const n=Number(value); return Number.isFinite(n)?n:null; }
function number(value){ const n=Number(value); return Number.isFinite(n)?n:0; }
function dateKey(value){ const text=clean(value); return /^\d{4}-\d{2}-\d{2}$/.test(text)?text:""; }
function minDate(a,b){ if(!a) return b||""; if(!b) return a; return a<=b?a:b; }
function maxDate(a,b){ if(!a) return b||""; if(!b) return a; return a>=b?a:b; }
function testFixture(env) {
  // Compatibility for the historical release suites only. Production Workers
  // never set this private test hook, so missing CHUCK_DATA_DB still fails closed.
  return env?.__CHUCK_TEST_TRUTH_SNAPSHOT && typeof env.__CHUCK_TEST_TRUTH_SNAPSHOT === "object"
    ? env.__CHUCK_TEST_TRUTH_SNAPSHOT
    : null;
}
function testFixtureRecords(snapshot, requested) {
  const wanted = new Set(requested.map(String));
  const source = snapshot?.allRecords || [...(snapshot?.meetings || []), ...(snapshot?.nonMeetingQbos || []), ...(snapshot?.qbos || [])];
  const records = source.filter(row => wanted.has(clean(row?.responseId || row?.id)));
  const meetings = records.filter(row => row?.kind === "Meeting" || row?.qboType === "Meeting");
  const nonMeetingQbos = records.filter(row => !(row?.kind === "Meeting" || row?.qboType === "Meeting"));
  const qbos = records.filter(row => row?.qboEligible !== false);
  return {
    ...snapshot,
    cacheSource: "test-fixture-d1-adapter",
    allRecords: records, meetings, nonMeetingQbos, qbos,
    metadata: { ...(snapshot?.metadata || {}), requestedRecordIds: requested }
  };
}
function getDb(env){ const db=env?.CHUCK_DATA_DB; if(!db||typeof db.prepare!=="function") throw new Error("CHUCK_DATA_DB D1 binding is not configured for operational analytics."); return db; }
async function queryRows(db, sql, params=[]){ const statement=db.prepare(sql); const result=params.length?await statement.bind(...params).all():await statement.all(); return rowsFrom(result); }
async function queryFirst(db, sql, params=[]){ const statement=db.prepare(sql); return params.length?await statement.bind(...params).first():await statement.first(); }
function rowsFrom(result){ if(Array.isArray(result)) return result; if(Array.isArray(result?.results)) return result.results; return []; }
