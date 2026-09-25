// ======================================================
// CHUCK V3 - 30-MINUTE SLOT CAPACITY ENGINE
// ======================================================
// Rules:
// - Maximum 3 meetings in a 30-minute slot.
// - Same account cannot be booked twice in the same slot.
// - No account supplied = general capacity search.
// - Multiple accounts supplied = common slot with enough seats for all.
// ======================================================

import {
  addDays,
  dateKeyInZone,
  formatDateKey,
  formatMinutes,
  minutesInZone,
  zonedDateTimeToEpoch
} from "../time/dateTime.js";

import {
  normalizeName
} from "../../brains/truth/mapping.js";

import {
  timeWindowEpochs
} from "./query.js";

import {
  zoneLabel
} from "./helpers.js";

import {
  blocksMeetingCapacity
} from "../../brains/truth/status.js";

export function runSlotSearch(snapshot, plan, config) {
  const dates = plan.dates?.length
    ? plan.dates
    : plan.period?.kind === "day"
      ? [plan.period.startDate]
      : [];

  if (!dates.length) {
    const message = "Tell me the exact date or dates you want me to check for availability.";
    return {
      kind: "clarification",
      title: "Need a meeting date",
      basis: {},
      facts: [message],
      calculations: [],
      patterns: [],
      inferences: [],
      recommendations: [],
      rows: [],
      recordIds: [],
      summary: message,
      memorySummary: message,
      pendingField: "dates",
      metadata: {}
    };
  }
  const requestedAccounts = plan.accounts || [];
  // Re-evaluate through the single scheduling-state function rather than
  // trusting a stale serialized flag. This keeps current slot capacity aligned
  // with reschedules/cancellations while leaving reporting Verdict semantics intact.
  const activeMeetings = (snapshot.meetings || []).filter(meeting => blocksMeetingCapacity(meeting));
  const slots = [];
  const dataQualityWarnings = [];

  for (const date of dates) {
    const bounds = timeWindowEpochs(date, plan.timeWindow);
    let candidate = alignEpoch(
      bounds.startEpoch,
      plan.displayTimeZone,
      config.slotMinutes,
      plan.timeWindow.startExclusive
    );

    while (candidate + config.slotMinutes * 60000 <= bounds.endEpoch) {
      const endEpoch = candidate + config.slotMinutes * 60000;
      const overlapping = activeMeetings.filter(meeting =>
        Number.isFinite(meeting.startEpoch) &&
        meeting.startEpoch < endEpoch &&
        meeting.endEpoch > candidate
      );

      const occupiedAccounts = new Set(
        overlapping.map(meeting => normalizeName(meeting.account)).filter(Boolean)
      );
      const requestedAlreadyBooked = requestedAccounts.filter(account =>
        occupiedAccounts.has(normalizeName(account))
      );
      const totalMeetings = overlapping.length;
      const duplicateAccounts = duplicateNormalizedAccounts(overlapping);
      if (totalMeetings > config.maxMeetingsPerSlot) {
        pushWarning(dataQualityWarnings, {
          code: "SLOT_OVER_CAPACITY_SOURCE_DATA",
          date,
          startEpoch: candidate,
          activeMeetings: totalMeetings,
          configuredMaximum: config.maxMeetingsPerSlot
        });
      }
      if (duplicateAccounts.length) {
        pushWarning(dataQualityWarnings, {
          code: "SLOT_DUPLICATE_ACCOUNT_SOURCE_DATA",
          date,
          startEpoch: candidate,
          accounts: duplicateAccounts
        });
      }
      const remaining = Math.max(0, config.maxMeetingsPerSlot - totalMeetings);
      const seatsNeeded = requestedAccounts.length || 1;
      const available =
        remaining >= seatsNeeded &&
        requestedAlreadyBooked.length === 0;

      slots.push({
        date,
        startEpoch: candidate,
        endEpoch,
        startMinutes: minutesInZone(candidate, plan.displayTimeZone),
        endMinutes: minutesInZone(endEpoch, plan.displayTimeZone),
        displayDate: dateKeyInZone(candidate, plan.displayTimeZone),
        totalMeetings,
        capacityRemaining: remaining,
        seatsNeeded,
        requestedAccounts,
        requestedAlreadyBooked,
        duplicateAccounts,
        available,
        reason:
          totalMeetings >= config.maxMeetingsPerSlot
            ? "global-capacity-full"
            : requestedAlreadyBooked.length
              ? "client-already-booked"
              : remaining < seatsNeeded
                ? "insufficient-capacity-for-all-accounts"
                : "available"
      });

      candidate += config.slotMinutes * 60000;
    }
  }

  const available = slots.filter(slot => slot.available);
  const label = requestedAccounts.length
    ? requestedAccounts.join(" + ")
    : "general capacity";

  return {
    kind: "slot-search",
    title: `Available slots — ${label}`,
    basis: {
      dates,
      displayTimeZone: plan.displayTimeZone,
      timeWindow: plan.timeWindow,
      rules: [
        `${config.slotMinutes}-minute meetings`,
        `maximum ${config.maxMeetingsPerSlot} meetings per slot`,
        "maximum 1 meeting per account per slot",
        requestedAccounts.length ? `${requestedAccounts.length} account seat(s) required` : "general availability"
      ]
    },
    facts: [
      `Available slots: ${available.length}`,
      `Candidate slots checked: ${slots.length}`,
      `Slots already globally full: ${slots.filter(slot => slot.reason === "global-capacity-full").length}`,
      `Slots blocked by duplicate account: ${slots.filter(slot => slot.reason === "client-already-booked").length}`
    ],
    calculations:
      plan.timeWindow.startTimeZone !== plan.timeWindow.endTimeZone
        ? [
            `Mixed-zone boundaries converted to absolute time: start in ${zoneLabel(plan.timeWindow.startTimeZone)}, end in ${zoneLabel(plan.timeWindow.endTimeZone)}.`,
            `Results shown in ${zoneLabel(plan.displayTimeZone)}.`
          ]
        : plan.displayTimeZone !== plan.timeWindow.startTimeZone
          ? [
              `Default business window is defined in ${zoneLabel(plan.timeWindow.startTimeZone)} and converted to ${zoneLabel(plan.displayTimeZone)} for display.`
            ]
          : [],
    patterns: [],
    inferences: [],
    recommendations: [],
    warnings: dataQualityWarnings.map(item => item.code),
    rows: available,
    recordIds: [],
    summary: `${available.length} available slots for ${label}.`,
    memorySummary: `${available.length} slots; ${label}; dates=${dates.join(",")}; shown=${zoneLabel(plan.displayTimeZone)}`,
    metadata: {
      slots,
      available,
      dataQualityWarnings,
      softwareHealth: "PASS",
      dataQualityStatus: dataQualityWarnings.length ? "WARN" : "PASS"
    }
  };
}

function duplicateNormalizedAccounts(meetings = []) {
  const counts = new Map();
  const labels = new Map();
  for (const meeting of meetings) {
    const key = normalizeName(meeting?.account);
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
    if (!labels.has(key)) labels.set(key, String(meeting?.account || "").trim());
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([key]) => labels.get(key) || key);
}

function pushWarning(target, warning) {
  const key = `${warning.code}:${warning.date}:${warning.startEpoch}:${JSON.stringify(warning.accounts || [])}`;
  if (!target.some(item => `${item.code}:${item.date}:${item.startEpoch}:${JSON.stringify(item.accounts || [])}` === key)) target.push(warning);
}

export function slotRowsToLines(rows, timeZone, maxMeetingsPerSlot) {
  const grouped = new Map();

  for (const slot of rows) {
    const date = slot.displayDate || dateKeyInZone(slot.startEpoch, timeZone);
    if (!grouped.has(date)) grouped.set(date, []);
    grouped.get(date).push(slot);
  }

  const lines = [];
  for (const [date, dateSlots] of grouped.entries()) {
    lines.push(`*${formatDateKey(date)}*`);
    lines.push(
      dateSlots.map(slot =>
        `${formatMinutes(slot.startMinutes)} (${slot.totalMeetings}/${maxMeetingsPerSlot} booked)`
      ).join(" · ")
    );
    lines.push("");
  }

  return lines;
}

function alignEpoch(epoch, timeZone, slotMinutes, strictAfter) {
  let date = dateKeyInZone(epoch, timeZone);
  const minutes = minutesInZone(epoch, timeZone);
  let alignedMinutes = Math.ceil(minutes / slotMinutes) * slotMinutes;

  if (alignedMinutes >= 1440) {
    date = addDays(date, 1);
    alignedMinutes %= 1440;
  }

  let aligned = zonedDateTimeToEpoch(date, alignedMinutes, timeZone);

  if (aligned < epoch || (strictAfter && aligned <= epoch)) {
    aligned += slotMinutes * 60000;
  }

  return aligned;
}
