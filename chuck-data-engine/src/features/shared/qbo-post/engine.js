import { resolveCanonicalAccountOwnership } from "../../../identity/ownership.js";
// ======================================================
// CHUCK 3.3.0-alpha.2.5.2.3.10 - QBO DAILY POST ENGINE
// ======================================================
// Pure deterministic formatter used by:
// - trusted-agent `daily qbo post <date>` (read-only), and
// - human Preview/Post QBO Update commands.
// ======================================================

import {
  addDays,
  dateKeyFromParts,
  parseDateKey
} from "../../../core/dateTime.js";

import {
  qboSignoffForDate
} from "../../../personality/qboSignoff.js";

export function buildDailyQboReport(snapshot, reportDate, _options = {}) {
  const dateKey = String(reportDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new Error("QBO report date must be YYYY-MM-DD.");
  }

  const qbos = (snapshot?.qbos || []).filter(record => record?.qboEligible !== false);

  // P0 contract: Preview(D), Daily(D) and Post(D) must use the exact same
  // report-date eligibility. Backlog/SlackUpdate/post-state belongs to delivery
  // idempotency, never to report selection.
  const reportRecords = qbos.filter(record => achievementDate(record) === dateKey);
  const detailedRecords = reportRecords;
  const otherBookedDateCount = 0;

  const weeklyWindow = weekWindow(dateKey);
  const monthlyWindow = monthWindow(dateKey);
  const weeklyRecords = qbos.filter(record => within(achievementDate(record), weeklyWindow.startDate, weeklyWindow.endDate));
  const monthlyRecords = qbos.filter(record => within(achievementDate(record), monthlyWindow.startDate, monthlyWindow.endDate));

  const dailySdr = countBy(reportRecords, record => displaySdr(record));
  const dailyCoe = countBy(reportRecords, record => displayCoe(record));
  const weeklySdr = countBy(weeklyRecords, record => displaySdr(record));
  const weeklyCoe = countBy(weeklyRecords, record => displayCoe(record));
  const monthlySdr = countBy(monthlyRecords, record => displaySdr(record));
  const monthlyCoe = countBy(monthlyRecords, record => displayCoe(record));

  return {
    schemaVersion: "chuck-daily-qbo-report-v1",
    reportDate: dateKey,
    dateBasis: "Booked Date / QBO achievement",
    signoff: qboSignoffForDate(dateKey),
    detailedRecords,
    reportRecords,
    otherBookedDateCount,
    weeklyWindow,
    monthlyWindow,
    weeklyRecords,
    monthlyRecords,
    dailySdr,
    dailyCoe,
    weeklySdr,
    weeklyCoe,
    monthlySdr,
    monthlyCoe,
    lineage: {
      source: snapshot?.source || snapshot?.workbookName || "QFR Truth Layer",
      recordIds: detailedRecords.map(record => String(record?.responseId || record?.id || "").trim()).filter(Boolean)
    },
    warnings: []
  };
}

export function renderDailyQboReport(report) {
  const lines = [];
  const detailedRecords = report?.detailedRecords || [];
  const reportRecords = report?.reportRecords || [];
  const dateKey = report?.reportDate || "";

  lines.push(`*QBO's - ${formatNumericDate(dateKey)}*`);
  lines.push("");

  if (!detailedRecords.length) {
    lines.push("No qualifying QBO records were found for this report date.");
  } else {
    detailedRecords.forEach((record, index) => {
      lines.push(`${index + 1}. *${record.qboType || record.kind || "QBO"} for ${record.account || "Not Provided"} <> ${record.company || "Not Provided"}*`);
      const via = String(record.source || "").trim();
      lines.push(`${via ? `Via: ${via} ` : ""}SDR: ${mentionOrName(record.sdrName, record.memberId)} COE: ${mentionOrName(coeOwner(record), coeMemberId(record))}`);
      // All rows in this report share the requested Booked Date by contract.
      if (index < detailedRecords.length - 1) lines.push("");
    });
  }

  lines.push("");
  lines.push("--------------------------------");
  lines.push("");
  lines.push("*CHUCK'S SHOP-FLOOR SCOREBOARD*");
  lines.push(`*SDR Crew — ${reportRecords.length}*`);
  lines.push(...compactCrewLines(report?.dailySdr || []));
  lines.push("");
  lines.push(`*COE Crew — ${reportRecords.length}*`);
  lines.push(...compactCrewLines(report?.dailyCoe || []));

  lines.push("");
  lines.push(`*WEEKLY TOP 3 — ${formatShortDate(report.weeklyWindow.startDate)}–${formatShortDate(report.weeklyWindow.endDate)} (Total QBOs — ${report.weeklyRecords.length})*`);
  lines.push(buildTopThreeLine("SDR", report?.weeklySdr || []));
  lines.push(buildTopThreeLine("COE", report?.weeklyCoe || []));
  lines.push("");
  lines.push(`*MONTHLY TOP 3 — ${report.monthlyWindow.label} (${formatShortDate(report.monthlyWindow.startDate)}–${formatShortDate(report.monthlyWindow.endDate)}) (Total QBOs — ${report.monthlyRecords.length})*`);
  lines.push(buildTopThreeLine("SDR", report?.monthlySdr || []));
  lines.push(buildTopThreeLine("COE", report?.monthlyCoe || []));
  lines.push("");
  lines.push(`_${report.signoff}_`);

  return lines.join("\n");
}

export function buildDailyQboPost(snapshot, reportDate, options = {}) {
  const report = buildDailyQboReport(snapshot, reportDate, options);
  return {
    ...report,
    text: renderDailyQboReport(report)
  };
}

export function buildDailyQboMachinePayload(report = {}) {
  const records = report?.reportRecords || report?.detailedRecords || [];
  return {
    schema_version: "chuck-daily-qbo-v1",
    report_date: report?.reportDate || "",
    date_basis: report?.dateBasis || "Booked Date / QBO achievement",
    canonical_counts: {
      total_qbos: records.length,
      meetings: records.filter(record => String(record?.qboType || record?.kind || "").toLowerCase() === "meeting").length,
      nda: records.filter(record => String(record?.qboType || "").toUpperCase() === "NDA").length,
      rfq: records.filter(record => String(record?.qboType || "").toUpperCase() === "RFQ").length
    },
    response_ids: (report?.lineage?.recordIds || records.map(record => record?.responseId || record?.id)).map(value => String(value || "").trim()).filter(Boolean),
    weekly: {
      start_date: report?.weeklyWindow?.startDate || "",
      end_date: report?.weeklyWindow?.endDate || "",
      total_qbos: Array.isArray(report?.weeklyRecords) ? report.weeklyRecords.length : 0,
      sdr_top_3: compactMachineRanking(report?.weeklySdr),
      coe_top_3: compactMachineRanking(report?.weeklyCoe)
    },
    monthly: {
      start_date: report?.monthlyWindow?.startDate || "",
      end_date: report?.monthlyWindow?.endDate || "",
      label: report?.monthlyWindow?.label || "",
      total_qbos: Array.isArray(report?.monthlyRecords) ? report.monthlyRecords.length : 0,
      sdr_top_3: compactMachineRanking(report?.monthlySdr),
      coe_top_3: compactMachineRanking(report?.monthlyCoe)
    },
    signoff: report?.signoff || "",
    records: buildAgentQboPayload(records)
  };
}

export function buildAgentQboPayload(records = []) {
  return records.map(record => ({
    response_id: na(record.responseId || record.id),
    type: na(record.qboType || record.kind),
    account: na(record.account),
    company: na(record.company),
    booked_date: na(achievementDate(record)),
    source: na(record.source),
    sdr: {
      name: na(record.sdrName),
      slack_id: na(record.memberId)
    },
    coe: {
      name: na(coeOwner(record)),
      slack_id: na(coeMemberId(record))
    }
  }));
}

function compactMachineRanking(rows = []) {
  return (rows || []).slice(0, 3).map(item => ({ name: String(item?.name || "Not Provided"), count: Number(item?.count || 0) }));
}

function achievementDate(record) {
  return String(record?.qboAchievementDate || record?.achievementDate || record?.bookedDate || "").trim();
}

function coeOwner(record) {
  return String(resolveCanonicalAccountOwnership(record).coe?.owner || "").trim();
}

function coeMemberId(record) {
  return String(resolveCanonicalAccountOwnership(record).coe?.memberId || "").trim();
}

function displaySdr(record) {
  return mentionOrName(record?.sdrName, record?.memberId);
}

function displayCoe(record) {
  return mentionOrName(coeOwner(record), coeMemberId(record));
}

function mentionOrName(name, memberId) {
  const id = String(memberId || "").trim();
  if (id && /^[A-Z][A-Z0-9]+$/i.test(id)) return `<@${id}>`;
  return String(name || "").trim() || "Not Provided";
}

function countBy(records, keyFn) {
  const counts = [];
  const index = new Map();
  for (const record of records || []) {
    const name = String(keyFn(record) || "Not Provided").trim() || "Not Provided";
    if (!index.has(name)) {
      index.set(name, counts.length);
      counts.push({ name, count: 0, firstSeen: counts.length });
    }
    counts[index.get(name)].count += 1;
  }
  return counts.sort((a, b) => b.count - a.count || a.firstSeen - b.firstSeen);
}

function compactCrewLines(counts) {
  if (!counts.length) return ["No QBOs"];
  const parts = counts.map(item => `${item.name} — ${item.count}`);
  const lines = [];
  for (let index = 0; index < parts.length; index += 3) {
    lines.push(parts.slice(index, index + 3).join(" | "));
  }
  return lines;
}

function buildTopThreeLine(title, counts) {
  if (!counts.length) return `*${title}:* No QBOs`;
  return `*${title}:* ${counts.slice(0, 3).map(item => `${item.name} — ${item.count}`).join(" | ")}`;
}

function weekWindow(dateKey) {
  const parts = parseDateKey(dateKey);
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const startDate = addDays(dateKey, -date.getUTCDay());
  return {
    startDate,
    endDate: addDays(startDate, 6)
  };
}

function monthWindow(dateKey) {
  const parts = parseDateKey(dateKey);
  const startDate = dateKeyFromParts(parts.year, parts.month, 1);
  const endDateObj = new Date(Date.UTC(parts.year, parts.month, 0));
  const endDate = dateKeyFromParts(parts.year, parts.month, endDateObj.getUTCDate());
  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];
  return {
    startDate,
    endDate,
    label: monthNames[parts.month - 1]
  };
}

function within(value, startDate, endDate) {
  return Boolean(value && value >= startDate && value <= endDate);
}

function formatNumericDate(dateKey) {
  const parts = parseDateKey(dateKey);
  return `${parts.month}/${parts.day}/${String(parts.year).slice(-2)}`;
}

function formatShortDate(dateKey) {
  const parts = parseDateKey(dateKey);
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[parts.month - 1]} ${parts.day}`;
}

function na(value) {
  const text = String(value ?? "").trim();
  return text || "NA";
}
