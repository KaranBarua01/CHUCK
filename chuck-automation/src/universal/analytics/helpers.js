// ======================================================
// CHUCK V3 - ANALYSIS HELPERS
// ======================================================

import {
  dateKeyInZone,
  formatDateKey,
  formatMinutes,
  minutesInZone
} from "../time/dateTime.js";

import {
  normalizeName
} from "../../brains/truth/mapping.js";

import {
  isUnknownSdrValue
} from "../identity/ownership.js";

export function withinPeriod(dateKey, period) {
  if (!dateKey || !period) return false;
  if (Array.isArray(period.dates) && period.dates.length) return period.dates.includes(dateKey);
  return dateKey >= period.startDate && dateKey <= period.endDate;
}

export function matchesEntities(record, plan) {
  if (plan.accounts?.length) {
    const account = normalizeName(record.account);
    if (!plan.accounts.some(value => normalizeName(value) === account)) return false;
  }

  if (plan.people?.length) {
    const person = normalizeName(record.sdrName);
    const matches = plan.people.some(value => {
      if (isUnknownSdrValue(value)) return !person || isUnknownSdrValue(person);
      return normalizeName(value) === person;
    });
    if (!matches) return false;
  }

  return true;
}

export function countBy(records, keyFn) {
  const map = new Map();
  for (const record of records) {
    const key = keyFn(record) || "Unknown";
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function percentage(numerator, denominator) {
  return denominator > 0 ? numerator / denominator : 0;
}

export function formatPercent(value) {
  return `${(Number(value || 0) * 100).toFixed(1)}%`;
}

export function change(current, previous) {
  const delta = current - previous;
  const rate = previous === 0 ? null : delta / previous;
  return { current, previous, delta, rate };
}

export function formatChange(metric) {
  const sign = metric.delta > 0 ? "+" : "";
  const rate = metric.rate === null ? "n/a" : `${metric.rate >= 0 ? "+" : ""}${(metric.rate * 100).toFixed(1)}%`;
  return `${sign}${metric.delta} (${rate})`;
}

export function formatMeetingLine(meeting, timeZone) {
  const date = dateKeyInZone(meeting.startEpoch, timeZone);
  const minutes = minutesInZone(meeting.startEpoch, timeZone);
  const parts = [
    `${formatDateKey(date)} · ${formatMinutes(minutes)}`,
    `*${meeting.account || "Unknown account"}*`
  ];
  if (meeting.company) parts.push(meeting.company);
  if (meeting.sdrName) parts.push(`SDR: ${meeting.sdrName}`);
  parts.push(meeting.currentStatus || meeting.status || "Pending");
  const responseId = String(meeting.responseId || meeting.id || "").trim();
  if (responseId) parts.push(`Response ID: ${responseId}`);
  return `• ${parts.join(" · ")}`;
}

export function formatQboLine(qbo, dateBasis = "achievement") {
  const date = dateBasis === "execution" ? qbo.qboExecutionDate : qbo.qboAchievementDate;
  const parts = [
    date ? formatDateKey(date) : "Unknown date",
    qbo.qboType,
    `*${qbo.account || "Unknown account"}*`
  ];
  if (qbo.company) parts.push(qbo.company);
  if (qbo.sdrName) parts.push(`SDR: ${qbo.sdrName}`);
  parts.push(qbo.sourceRef);
  return `• ${parts.join(" · ")}`;
}

export function topNames(items, limit = 5) {
  return items.slice(0, limit).map(item => `${item.name} (${item.count})`).join(", ") || "None";
}

export function zoneLabel(zone) {
  const labels = {
    "America/Chicago": "CT",
    "America/New_York": "ET",
    "America/Denver": "MT",
    "America/Los_Angeles": "PT",
    "Asia/Kolkata": "IST"
  };
  return labels[zone] || zone;
}

export function safeMean(values) {
  const numbers = values.filter(Number.isFinite);
  if (!numbers.length) return null;
  return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
}

export function unique(values) {
  return [...new Set(values.filter(Boolean))];
}
