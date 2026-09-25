// ======================================================
// CHUCK V3.1.3 / PHASE 1 - BUSINESS QUERY / PERIOD / TIME PARSER
// ======================================================

import {
  addDays,
  dateKeyFromParts,
  parseDateKey,
  parseClockText,
  normalizeTimeZone,
  todayKeyInZone,
  zonedDateTimeToEpoch
} from "../time/dateTime.js";


const MONTHS = Object.freeze({
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12
});

const WEEKDAYS = Object.freeze({
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6
});

const ZONE_PATTERN = "(?:ET|EST|EDT|Eastern|CT|CST|CDT|Central|MT|MST|MDT|Mountain|PT|PST|PDT|Pacific|IST)";

export function parsePeriod(text, timeZone = "America/Chicago", now = Date.now(), fallback = "this-month") {
  const lower = normalize(text);
  const today = todayKeyInZone(timeZone, now);
  const todayParts = parseDateKey(today);

  if (/\byesterday\b/.test(lower)) {
    const date = addDays(today, -1);
    return dayPeriod(date, "yesterday");
  }

  if (/\btoday\b/.test(lower)) {
    return dayPeriod(today, "today");
  }

  if (/\btomorrow\b/.test(lower)) {
    const date = addDays(today, 1);
    return dayPeriod(date, "tomorrow");
  }

  if (/\b(?:month\s*[- ]?to\s*[- ]?date|mtd|this\s+month\s+to\s+date)\b/.test(lower)) {
    return {
      kind: "month-to-date",
      label: "month-to-date",
      startDate: dateKeyFromParts(todayParts.year, todayParts.month, 1),
      endDate: today
    };
  }

  const rollingDays = lower.match(/\blast\s+(\d{1,3})\s+days?\b/);
  if (rollingDays) {
    const count = Math.max(1, Math.min(366, Number(rollingDays[1])));
    return {
      kind: "rolling-days",
      label: `last ${count} days`,
      startDate: addDays(today, -(count - 1)),
      endDate: today,
      days: count
    };
  }

  const rollingWeeks = lower.match(/\blast\s+(\d{1,2})\s+weeks?\b/);
  if (rollingWeeks) {
    const count = Math.max(1, Math.min(52, Number(rollingWeeks[1])));
    return {
      kind: "rolling-weeks",
      label: `last ${count} weeks`,
      startDate: addDays(today, -(count * 7 - 1)),
      endDate: today,
      weeks: count
    };
  }

  const rollingMonths = lower.match(/\blast\s+(\d{1,2})\s+months?\b/);
  if (rollingMonths) {
    const count = Math.max(1, Math.min(24, Number(rollingMonths[1])));
    return rollingMonthPeriod(today, count);
  }

  const monthWeek = parseMonthWeekPeriod(lower, todayParts.year);
  if (monthWeek) return monthWeek;

  const explicitRange = parseExplicitDateRange(lower, todayParts.year);
  if (explicitRange) return explicitRange;

  const explicitDay = parseExplicitNamedDate(lower, todayParts.year);
  if (explicitDay) return explicitDay;

  if (/\bthis\s+week\b/.test(lower)) {
    return weekPeriod(today, 0, "this week");
  }

  if (/\blast\s+week\b|\bprevious\s+week\b/.test(lower)) {
    return weekPeriod(addDays(today, -7), 0, "last week");
  }

  if (/\bnext\s+week\b/.test(lower)) {
    return weekPeriod(addDays(today, 7), 0, "next week");
  }

  if (/\bthis\s+month\b/.test(lower)) {
    return monthPeriod(todayParts.year, todayParts.month, "this month");
  }

  if (/\blast\s+month\b|\bprevious\s+month\b/.test(lower)) {
    const prior = shiftMonth(todayParts.year, todayParts.month, -1);
    return monthPeriod(prior.year, prior.month, "last month");
  }

  if (/\bnext\s+month\b/.test(lower)) {
    const next = shiftMonth(todayParts.year, todayParts.month, 1);
    return monthPeriod(next.year, next.month, "next month");
  }

  if (/\bincentive\s+(?:cycle|period)\b/.test(lower)) {
    return incentivePeriod(today, lower.includes("last") ? -1 : 0);
  }

  for (const [name, month] of Object.entries(MONTHS)) {
    if (!new RegExp(`\\b${name}\\b`, "i").test(lower)) continue;
    const yearMatch = lower.match(/\b(20\d{2})\b/);
    const year = yearMatch ? Number(yearMatch[1]) : todayParts.year;
    return monthPeriod(year, month, `${capitalize(name)} ${year}`);
  }

  const dates = parseDateList(text, { timeZone, now, defaultToday: false });
  if (dates.length === 1) return dayPeriod(dates[0], dates[0]);
  if (dates.length > 1) {
    return {
      kind: "date-list",
      label: dates.join(", "),
      startDate: dates[0],
      endDate: dates[dates.length - 1],
      dates
    };
  }

  if (fallback === "today") return dayPeriod(today, "today");
  if (fallback === "this-week") return weekPeriod(today, 0, "this week");
  return monthPeriod(todayParts.year, todayParts.month, "this month");
}

export function previousComparablePeriod(
  period,
  timeZone = "America/Chicago",
  now = Date.now()
) {
  if (!period) return null;

  const today = todayKeyInZone(timeZone, now);
  const isCurrentInProgress =
    today >= period.startDate &&
    today <= period.endDate &&
    today < period.endDate;

  if (period.kind === "day") {
    const date = addDays(period.startDate, -1);
    return dayPeriod(date, `previous day (${date})`);
  }

  if (period.kind === "week") {
    const startDate = addDays(period.startDate, -7);
    const elapsed = isCurrentInProgress
      ? daysInclusive(period.startDate, today)
      : daysInclusive(period.startDate, period.endDate);

    return {
      kind: "week",
      label: isCurrentInProgress ? "previous week-to-date" : "previous week",
      startDate,
      endDate: addDays(startDate, elapsed - 1)
    };
  }

  if (period.kind === "month-to-date") {
    const parts = parseDateKey(period.startDate);
    const prior = shiftMonth(parts.year, parts.month, -1);
    const priorStart = dateKeyFromParts(prior.year, prior.month, 1);
    const elapsed = daysInclusive(period.startDate, period.endDate);
    return {
      kind: "month-to-date",
      label: "previous month-to-date",
      startDate: priorStart,
      endDate: addDays(priorStart, elapsed - 1)
    };
  }

  if (period.kind === "month") {
    const parts = parseDateKey(period.startDate);
    const prior = shiftMonth(parts.year, parts.month, -1);
    const previous = monthPeriod(prior.year, prior.month, "previous month");

    if (!isCurrentInProgress) return previous;

    const elapsed = daysInclusive(period.startDate, today);
    return {
      ...previous,
      label: "previous month-to-date",
      endDate: addDays(previous.startDate, elapsed - 1)
    };
  }

  const fullLength = daysInclusive(period.startDate, period.endDate);
  const elapsed = isCurrentInProgress
    ? daysInclusive(period.startDate, today)
    : fullLength;
  const endDate = addDays(period.startDate, -1);
  const startDate = addDays(endDate, -(elapsed - 1));

  return {
    kind: period.kind === "incentive-cycle" ? "incentive-cycle" : "custom",
    label: isCurrentInProgress
      ? "previous comparable period-to-date"
      : "previous comparable period",
    startDate,
    endDate
  };
}

export function parseComparisonPeriods(
  text,
  timeZone = "America/Chicago",
  now = Date.now()
) {
  const raw = String(text || "").trim();

  // Highest-confidence path: when the user explicitly names two date ranges,
  // preserve those exact ranges regardless of extra account/QBO wording.
  // Example: "Compare Equimin September 1-2 2026 with August 1-2 2026".
  const explicitPair = extractExplicitComparisonRanges(raw, timeZone, now);
  if (explicitPair.length >= 2) {
    return {
      period: explicitPair[0],
      comparisonPeriod: explicitPair[1]
    };
  }

  let parts = raw.split(
    /\b(?:vs\.?|versus|compared\s+with|compared\s+to)\b/i
  );

  // Natural phrasing used by the team: "Compare Equimin Sep 1-2 with Aug 1-2".
  if (parts.length < 2) {
    const compareWith = raw.match(/^\s*compare\s+(.+?)\s+with\s+(.+)$/i);
    if (compareWith) parts = [compareWith[1], compareWith[2]];
  }

  if (parts.length < 2) return null;

  const leftText = parts[0].replace(/^\s*compare\s+/i, "").trim();
  const rightText = parts.slice(1).join(" ").trim();

  const left = parsePeriod(leftText, timeZone, now, "this-month");
  const right = parsePeriod(rightText, timeZone, now, "last-month");

  return {
    period: left,
    comparisonPeriod: right
  };
}

function extractExplicitComparisonRanges(text, timeZone, now) {
  const lower = normalize(text);
  const today = todayKeyInZone(timeZone, now);
  const defaultYear = parseDateKey(today).year;
  const monthNames = Object.keys(MONTHS).join("|");
  const matches = [];

  const monthFirst = new RegExp(
    `\\b(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|to|through|thru)\\s*(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?\\b`,
    "gi"
  );

  const dayFirst = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|to|through|thru)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})(?:\\s*,?\\s*(20\\d{2}))?\\b`,
    "gi"
  );

  for (const match of lower.matchAll(monthFirst)) {
    const month = MONTHS[String(match[1]).toLowerCase()];
    const period = rangePeriod(
      Number(match[4] || defaultYear),
      month,
      Number(match[2]),
      Number(match[3])
    );
    if (period) matches.push({ index: match.index || 0, period });
  }

  for (const match of lower.matchAll(dayFirst)) {
    const month = MONTHS[String(match[3]).toLowerCase()];
    const period = rangePeriod(
      Number(match[4] || defaultYear),
      month,
      Number(match[1]),
      Number(match[2])
    );
    if (period) matches.push({ index: match.index || 0, period });
  }

  return matches
    .sort((a, b) => a.index - b.index)
    .map(item => item.period)
    .filter((period, index, all) =>
      index === 0 ||
      period.startDate !== all[index - 1].startDate ||
      period.endDate !== all[index - 1].endDate
    );
}

export function parseDateList(text, {
  timeZone = "America/Chicago",
  now = Date.now(),
  defaultToday = false
} = {}) {
  const lower = normalize(text);
  const today = todayKeyInZone(timeZone, now);
  const todayParts = parseDateKey(today);
  const dates = new Set();

  if (/\btoday\b/.test(lower)) dates.add(today);
  if (/\byesterday\b/.test(lower)) dates.add(addDays(today, -1));
  if (/\btomorrow\b/.test(lower)) dates.add(addDays(today, 1));

  const explicitRange = parseExplicitDateRange(lower, todayParts.year);
  if (explicitRange) {
    let cursor = explicitRange.startDate;
    while (cursor <= explicitRange.endDate) {
      dates.add(cursor);
      cursor = addDays(cursor, 1);
    }
  }

  for (const match of lower.matchAll(/\b(20\d{2})[-/]([01]?\d)[-/]([0-3]?\d)\b/g)) {
    const key = dateKeyFromParts(Number(match[1]), Number(match[2]), Number(match[3]));
    if (key) dates.add(key);
  }

  for (const match of lower.matchAll(/\b([01]?\d)[-/]([0-3]?\d)[-/](20\d{2}|\d{2})\b/g)) {
    let year = Number(match[3]);
    if (year < 100) year += 2000;
    const key = dateKeyFromParts(year, Number(match[1]), Number(match[2]));
    if (key) dates.add(key);
  }

  // 3rd and 7th September 2026 / September 3 and 7.
  for (const [monthName, month] of Object.entries(MONTHS)) {
    const monthRegex = new RegExp(
      `(?:\\b((?:\\d{1,2}(?:st|nd|rd|th)?)(?:\\s*(?:,|and|&)\\s*\\d{1,2}(?:st|nd|rd|th)?)*)\\s+${monthName}\\b|\\b${monthName}\\s+((?:\\d{1,2}(?:st|nd|rd|th)?)(?:\\s*(?:,|and|&)\\s*\\d{1,2}(?:st|nd|rd|th)?)*)\\b)(?:\\s*,?\\s*(20\\d{2}))?`,
      "gi"
    );

    for (const match of lower.matchAll(monthRegex)) {
      const dayText = match[1] || match[2] || "";
      const year = Number(match[3] || todayParts.year);
      for (const dayMatch of dayText.matchAll(/\d{1,2}/g)) {
        const key = dateKeyFromParts(year, month, Number(dayMatch[0]));
        if (key) dates.add(key);
      }
    }
  }

  for (const [name, weekday] of Object.entries(WEEKDAYS)) {
    const match = lower.match(new RegExp(`\\b(next\\s+)?${name}\\b`, "i"));
    if (!match) continue;
    const base = new Date(`${today}T00:00:00Z`);
    const current = base.getUTCDay();
    let delta = (weekday - current + 7) % 7;
    if (match[1] || delta === 0) delta = delta === 0 ? 7 : delta;
    dates.add(addDays(today, delta));
  }

  if (dates.size === 0 && defaultToday) dates.add(today);
  return [...dates].sort();
}

export function parseMixedTimeWindow(text, {
  defaultTimeZone = "America/Chicago",
  defaultStartMinutes = 9 * 60,
  defaultEndMinutes = 17 * 60
} = {}) {
  const displayTimeZone = parseDisplayTimeZone(text, defaultTimeZone);
  const zonesMentioned = extractZones(text);
  const result = {
    displayTimeZone,
    startMinutes: defaultStartMinutes,
    endMinutes: defaultEndMinutes,
    // Default business hours are defined in Chuck's canonical timezone.
    // A requested EST/CST/MST/PST suffix changes display, not the business day.
    startTimeZone: defaultTimeZone,
    endTimeZone: defaultTimeZone,
    startExclusive: false,
    endExclusive: true,
    explicitStart: false,
    explicitEnd: false,
    mixedZones: new Set(zonesMentioned).size > 1,
    original: String(text || "")
  };

  const between = text.match(new RegExp(
    `\\bbetween\\s+(${clockSource()})\\s*(${ZONE_PATTERN})?\\s+(?:and|&)\\s+(${clockSource()})\\s*(${ZONE_PATTERN})?`,
    "i"
  ));

  if (between) {
    applyStart(result, between[1], between[2], false);
    applyEnd(result, between[3], between[4], true);
  }

  const fromTo = text.match(new RegExp(
    `\\bfrom\\s+(${clockSource()})\\s*(${ZONE_PATTERN})?\\s+(?:to|until|till)\\s+(${clockSource()})\\s*(${ZONE_PATTERN})?`,
    "i"
  ));

  if (fromTo) {
    applyStart(result, fromTo[1], fromTo[2], false);
    applyEnd(result, fromTo[3], fromTo[4], true);
  }

  const after = text.match(new RegExp(
    `\\bafter\\s+(${clockSource()})\\s*(${ZONE_PATTERN})?`,
    "i"
  ));

  if (after) applyStart(result, after[1], after[2], true);

  const before = text.match(new RegExp(
    `\\bbefore\\s+(${clockSource()})\\s*(${ZONE_PATTERN})?`,
    "i"
  ));

  if (before) applyEnd(result, before[1], before[2], true);

  if (result.explicitStart && result.explicitEnd && result.startTimeZone === result.endTimeZone) {
    if (result.endMinutes <= result.startMinutes && result.endMinutes < 12 * 60) {
      result.endMinutes += 12 * 60;
    }
  }

  result.mixedZones =
    result.mixedZones ||
    result.startTimeZone !== result.endTimeZone ||
    result.displayTimeZone !== result.startTimeZone;

  return result;
}

export function timeWindowEpochs(dateKey, window) {
  let startEpoch = zonedDateTimeToEpoch(
    dateKey,
    window.startMinutes,
    window.startTimeZone
  );

  let endEpoch = zonedDateTimeToEpoch(
    dateKey,
    window.endMinutes % 1440,
    window.endTimeZone
  );

  if (window.endMinutes >= 1440 || endEpoch <= startEpoch) {
    const nextDate = addDays(dateKey, 1);
    endEpoch = zonedDateTimeToEpoch(
      nextDate,
      window.endMinutes % 1440,
      window.endTimeZone
    );
  }

  return { startEpoch, endEpoch };
}

export function parseDateBasis(text, intent = "") {
  const lower = normalize(text);

  if (/\b(booked|booking|achieved|achievement|received|recieved|generated|earned|intake)\b/.test(lower)) {
    return "achievement";
  }

  if (/\b(actual\s+date|scheduled|aligned|happening|happened|meeting\s+date|execution)\b/.test(lower)) {
    return "execution";
  }

  // Promising-call questions are about the meetings/calls aligned in the
  // requested period unless the user explicitly asks for calls/QBOs booked.
  if (intent === "call_insight" || intent === "meeting_signal_search") return "execution";

  return intent === "meeting_search" || intent === "meeting_signal_search" || intent === "slot_search"
    ? "execution"
    : "achievement";
}

export function parseStatuses(text) {
  const lower = normalize(text);
  const result = [];

  if (/\bno\s*shows?\b|\bnoshow\b/.test(lower)) {
    result.push("No Show");
  }

  // Avoid treating the command verb in "show me meetings" as a Show outcome,
  // while still understanding "show only Show meetings" and historical
  // phrases such as "rescheduled but eventually became Show".
  if (
    /\bshowed\b|\bprospect\s+show(?:ed)?\b|\b(?:final\s+)?(?:verdict|status)\s*(?:[:=]|is|was)?\s*show\b|\bmeetings?\s+(?:that\s+)?showed\b|\b(?:are|were|with|became|ended\s+as|eventually)\s+show\b|\bshow\s+only\s+show\s+meetings?\b|\bonly\s+show\s+meetings?\b/.test(lower)
  ) {
    result.push("Show");
  }

  if (/\bnot\s+accepted\b|\bhasnt\s+accepted\b|\bhas\s+not\s+accepted\b/.test(lower)) {
    result.push("Not Accepted");
  } else if (/\baccepted\b|\bcalendar\s+accepted\b/.test(lower)) {
    result.push("Accepted");
  }

  if (/\bcancell?ed\b/.test(lower)) result.push("Cancelled");
  if (/\bdeclin(?:e|ed)\b/.test(lower)) result.push("Declined");

  if (
    /\breschedul(?:e|ed)?\s+pending\b|\breschedule\s+pending\b/.test(lower) ||
    /\b(?:waiting|waits?)\s+for\s+(?:a\s+)?(?:new\s+)?(?:reschedule\s+)?date\b/.test(lower)
  ) {
    result.push("Reschedule Pending");
  } else if (/\bresch(?:u|e)led\b|\breshedul\w*\b|\breschedul\w*\b/.test(lower)) {
    result.push("Rescheduled");
  }

  if (/\b(?:needs?|need|requiring|requires?)\s+(?:a\s+)?verdict\s+update\b|\bstatus\s+(?:needs?|requires?)\s+(?:an?\s+)?update\b/.test(lower)) {
    result.push("Needs Verdict Update");
  }

  if (/\bconfirmed(?:\s+on\s+call)?\b/.test(lower)) {
    result.push("Confirmed on Call");
  }

  if (/\b(?:pending|unresolved)\b/.test(lower) && !result.includes("Reschedule Pending")) {
    result.push("Pending");
  }

  return [...new Set(result)];
}

export function parseQboTypes(text) {
  const lower = normalize(text);
  const mentionsMeeting = /\bmeetings?\b/.test(lower);
  const mentionsNda = /\bnda(?:s)?\b/.test(lower);
  const mentionsRfq = /\brfq(?:s)?\b/.test(lower);

  // A request to break the total into Meeting/NDA/RFQ is a presentation
  // request, not a type filter. The summary engine already returns that mix.
  const asksForBreakdown = /\b(?:break(?:down)?|split|mix|by\s+type|into)\b/.test(lower);
  if (
    mentionsMeeting &&
    mentionsNda &&
    mentionsRfq &&
    (asksForBreakdown || /\bqbos?\b/.test(lower))
  ) {
    return [];
  }

  const types = [];

  // "Meeting QBOs" is a true filter. A bare word "meeting" in a sentence
  // such as "break into Meeting, NDA and RFQ" is not.
  if (/\bmeetings?\s+qbos?\b|\bqbos?\s+(?:that\s+are\s+)?meetings?\b|\bmeeting\s+qbo\b/.test(lower)) {
    types.push("Meeting");
  }
  if (mentionsNda) types.push("NDA");
  if (mentionsRfq) types.push("RFQ");

  return types;
}

export function parseCallSignalFilters(text) {
  const lower = normalize(text);
  const keys = [];

  const quoteLanguage = /\brfq(?:s)?\b|request\s+for\s+quot|\bquotes?\b|\bquotation(?:s)?\b/.test(lower);
  if (quoteLanguage) keys.push("rfqMentioned");
  if (/\bnda(?:s)?\b|non disclosure|confidentiality agreement/.test(lower)) keys.push("ndaMentioned");

  const asksNoCurrent = /\bno\s+(?:current|active|immediate)\s+(?:need|requirement|requirements|project|projects)/.test(lower);
  const asksSupplierNegative = /\bnot\s+(?:(?:actively|currently)\s+)?looking\s+for\s+(?:new\s+)?(?:suppliers?|vendors?)\b|\bnot\s+onboarding\b|\bnot\s+(?:changing|adding|replacing)\s+(?:suppliers?|vendors?)\b|\bnot\s+(?:making|planning)\s+(?:any\s+)?changes?\s+to\s+(?:the\s+|their\s+)?(?:supplier|vendor)\s+base\b|\barent\s+changing\s+(?:suppliers?|vendors?)\b/.test(lower);

  if (asksNoCurrent) keys.push("noCurrentRequirement");
  if (!asksNoCurrent && /\bcurrent\s+(?:need|requirement)|active\s+(?:need|requirement|project)|current requirement/.test(lower)) keys.push("currentRequirement");
  if (/\bfuture\s+(?:need|requirement)|upcoming\s+(?:need|requirement|project)/.test(lower)) keys.push("futureRequirement");
  if (!asksSupplierNegative && /\bopen\s+to\s+(?:new\s+)?(?:suppliers?|vendors?)|onboard(?:ing)?\s+(?:new\s+)?(?:suppliers?|vendors?)/.test(lower)) keys.push("openToSuppliers");

  // Pricing and RFQ/quotation are related but distinct signal labels. If the
  // user asks for both, keep both so the match remains an OR across evidence.
  if (/\bpricing|prices?|costing|commercial\s+terms\b/.test(lower)) keys.push("pricingDiscussion");
  if (/\bdrawings?|specifications?|technical\s+(?:requirement|requirements|review|discussion)|tolerances?\b/.test(lower)) keys.push("technicalInterest");
  if (/\bvolume|quantity|quantities\b/.test(lower)) keys.push("volumeSpecified");
  if (/\bmaterial|materials\b/.test(lower)) keys.push("materialSpecified");
  if (/\bcommodity|commodities\b/.test(lower)) keys.push("commoditySpecified");
  if (/\bpart|parts|component|components\b/.test(lower)) keys.push("partSpecified");
  if (/\bdecision\s*maker|buyer|purchasing|procurement|sourcing\b/.test(lower)) keys.push("decisionMakerEngaged");
  if (asksSupplierNegative) keys.push("notOnboardingSuppliers");
  if (!asksNoCurrent && !asksSupplierNegative && /\bobjection|objections|negative\s+signal|not\s+interested/.test(lower)) keys.push("__negative__");

  return [...new Set(keys)];
}

export function parseDetailMode(text) {
  const lower = normalize(text);
  if (/\b(explain|why|calculation|how did you|get this number)\b/.test(lower)) {
    return "explain";
  }

  if (/\b(show|list|details|detail|records|rows|drill down|breakdown)\b/.test(lower)) {
    return "drilldown";
  }

  if (/\bwhich\s+(?:qbos?|meetings?|calls?|records?|accounts?|sdrs?|companies)\b/.test(lower)) {
    return "drilldown";
  }

  return "summary";
}

export function daysInclusive(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00Z`).getTime();
  const end = new Date(`${endDate}T00:00:00Z`).getTime();
  return Math.max(1, Math.floor((end - start) / 86400000) + 1);
}

function applyStart(result, timeText, zoneText, exclusive) {
  const minutes = inferClock(timeText, null);
  if (!Number.isFinite(minutes)) return;
  result.startMinutes = minutes;
  result.startTimeZone = zoneText ? normalizeTimeZone(zoneText, result.displayTimeZone) : result.displayTimeZone;
  result.startExclusive = exclusive;
  result.explicitStart = true;
}

function applyEnd(result, timeText, zoneText, exclusive) {
  const minutes = inferClock(timeText, result.startMinutes);
  if (!Number.isFinite(minutes)) return;
  result.endMinutes = minutes;
  result.endTimeZone = zoneText ? normalizeTimeZone(zoneText, result.displayTimeZone) : result.displayTimeZone;
  result.endExclusive = exclusive;
  result.explicitEnd = true;
}

function parseDisplayTimeZone(text, fallback) {
  const explicit = String(text || "").match(new RegExp(
    `\\b(?:show|display|return|report|times?|slots?)\\s+(?:in|as)\\s+(${ZONE_PATTERN})\\b|\\b(?:time\\s*zone|timezone)\\s*(?:is|=|:)?\\s*(${ZONE_PATTERN})\\b`,
    "i"
  ));

  if (explicit) return normalizeTimeZone(explicit[1] || explicit[2], fallback);

  const zones = extractZones(text);
  if (new Set(zones).size === 1) return zones[0];
  return fallback;
}

function extractZones(text) {
  const matches = String(text || "").match(new RegExp(`\\b${ZONE_PATTERN}\\b`, "gi")) || [];
  return matches.map(value => normalizeTimeZone(value, "America/Chicago"));
}

function inferClock(value, referenceMinutes) {
  let minutes = parseClockText(value);
  if (!Number.isFinite(minutes)) return null;
  const text = String(value || "").toLowerCase();

  if (!/\b(?:am|pm)\b/.test(text) && Number.isFinite(referenceMinutes)) {
    while (minutes <= referenceMinutes && minutes + 12 * 60 < 24 * 60) {
      minutes += 12 * 60;
    }
  }

  return minutes;
}

function clockSource() {
  return "\\d{1,2}(?::\\d{1,2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)?";
}

function dayPeriod(date, label) {
  return { kind: "day", label, startDate: date, endDate: date, dates: [date] };
}

function weekPeriod(dateKey, offsetDays, label) {
  const date = new Date(`${addDays(dateKey, offsetDays)}T00:00:00Z`);
  const startDate = addDays(dateKey, offsetDays - date.getUTCDay());
  return { kind: "week", label, startDate, endDate: addDays(startDate, 6) };
}

function monthPeriod(year, month, label) {
  const startDate = dateKeyFromParts(year, month, 1);
  const next = shiftMonth(year, month, 1);
  const endDate = addDays(dateKeyFromParts(next.year, next.month, 1), -1);
  return { kind: "month", label, startDate, endDate };
}

function incentivePeriod(today, shift) {
  const parts = parseDateKey(today);
  let startYear = parts.year;
  let startMonth = parts.day >= 26 ? parts.month : parts.month - 1;
  if (startMonth < 1) {
    startMonth = 12;
    startYear -= 1;
  }
  const shifted = shiftMonth(startYear, startMonth, shift);
  const startDate = dateKeyFromParts(shifted.year, shifted.month, 26);
  const next = shiftMonth(shifted.year, shifted.month, 1);
  const endDate = dateKeyFromParts(next.year, next.month, 25);
  return {
    kind: "incentive-cycle",
    label: shift === -1 ? "last incentive cycle" : "this incentive cycle",
    startDate,
    endDate
  };
}

function parseExplicitDateRange(lower, defaultYear) {
  const monthNames = Object.keys(MONTHS).join("|");
  const connector = "(?:-|to|through|thru|until)";

  // Month D [YYYY] through [Month] D [YYYY]
  // Handles both same-month and cross-month ranges, including:
  //   September 1 through September 8 2026
  //   September 6 through 12
  //   August 30 through September 5 2026
  //   from September 1 to September 8 2026
  //   between September 1 and September 8 2026
  const betweenMonthFirst = new RegExp(
    `\\bbetween\\s+(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?\\s+and\\s+(?:(${monthNames})\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?\\b`,
    "i"
  );

  let match = lower.match(betweenMonthFirst);
  if (match) {
    const startMonth = MONTHS[match[1].toLowerCase()];
    const endMonth = match[4] ? MONTHS[match[4].toLowerCase()] : startMonth;
    const sharedYear = Number(match[6] || match[3] || defaultYear);
    const startYear = Number(match[3] || sharedYear);
    let endYear = Number(match[6] || sharedYear);
    if (!match[6] && endMonth < startMonth) endYear = startYear + 1;
    return rangePeriodParts(startYear, startMonth, Number(match[2]), endYear, endMonth, Number(match[5]), match[0]);
  }

  const monthFirst = new RegExp(
    `\\b(?:from\\s+)?(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?\\s*${connector}\\s*(?:(${monthNames})\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?\\b`,
    "i"
  );

  match = lower.match(monthFirst);
  if (match) {
    const startMonth = MONTHS[match[1].toLowerCase()];
    const endMonth = match[4] ? MONTHS[match[4].toLowerCase()] : startMonth;
    const sharedYear = Number(match[6] || match[3] || defaultYear);
    const startYear = Number(match[3] || sharedYear);
    let endYear = Number(match[6] || sharedYear);

    // When a range crosses December -> January and no explicit second year is
    // supplied, advance the end year rather than reversing the range.
    if (!match[6] && endMonth < startMonth) endYear = startYear + 1;

    return rangePeriodParts(
      startYear,
      startMonth,
      Number(match[2]),
      endYear,
      endMonth,
      Number(match[5]),
      match[0]
    );
  }

  // D through D Month [YYYY]
  const dayFirst = new RegExp(
    `\\b(?:from\\s+)?(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?\\s*${connector}\\s*(?:(${monthNames})\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?\\b`,
    "i"
  );

  match = lower.match(dayFirst);
  if (match) {
    const month = MONTHS[match[3].toLowerCase()];
    const year = Number(match[4] || defaultYear);
    return rangePeriodParts(
      year,
      month,
      Number(match[1]),
      year,
      month,
      Number(match[2]),
      match[0]
    );
  }

  return null;
}

function parseExplicitNamedDate(lower, defaultYear) {
  const monthNames = Object.keys(MONTHS).join("|");
  const match = lower.match(
    new RegExp(`\\b(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?\\b`, "i")
  );

  if (!match) return null;

  const month = MONTHS[match[1].toLowerCase()];
  const day = Number(match[2]);
  const year = Number(match[3] || defaultYear);
  const date = dateKeyFromParts(year, month, day);

  if (!date) {
    return invalidPeriod(match[0], `Invalid calendar date: ${match[0]}.`);
  }

  return dayPeriod(date, date);
}

function rangePeriod(year, month, startDay, endDay) {
  const first = Math.min(startDay, endDay);
  const last = Math.max(startDay, endDay);
  return rangePeriodParts(year, month, first, year, month, last, `${year}-${month}-${first} to ${last}`);
}

function rangePeriodParts(startYear, startMonth, startDay, endYear, endMonth, endDay, rawLabel = "") {
  const startDate = dateKeyFromParts(startYear, startMonth, startDay);
  const endDate = dateKeyFromParts(endYear, endMonth, endDay);

  if (!startDate || !endDate) {
    return invalidPeriod(rawLabel, `Invalid calendar date range: ${rawLabel || "requested range"}.`);
  }

  if (endDate < startDate) {
    return invalidPeriod(rawLabel, `Date range ends before it starts: ${rawLabel || "requested range"}.`);
  }

  return {
    kind: "custom",
    label: `${startDate} to ${endDate}`,
    rawText: rawLabel,
    startDate,
    endDate
  };
}

function invalidPeriod(rawText, error) {
  return {
    kind: "invalid",
    invalid: true,
    label: String(rawText || "invalid date"),
    rawText: String(rawText || ""),
    startDate: "",
    endDate: "",
    error: String(error || "Invalid date or period.")
  };
}

function rollingMonthPeriod(today, count) {
  const parts = parseDateKey(today);
  const shifted = shiftMonth(parts.year, parts.month, -count);
  const lastDay = Number(
    addDays(dateKeyFromParts(shiftMonth(shifted.year, shifted.month, 1).year, shiftMonth(shifted.year, shifted.month, 1).month, 1), -1).slice(-2)
  );
  const anchorDay = Math.min(parts.day, lastDay);
  const anchor = dateKeyFromParts(shifted.year, shifted.month, anchorDay);
  const startDate = addDays(anchor, 1);

  return {
    kind: "rolling-months",
    label: `last ${count} months`,
    startDate,
    endDate: today,
    months: count
  };
}

function parseMonthWeekPeriod(lower, defaultYear) {
  const monthNames = Object.keys(MONTHS).join("|");
  const patterns = [
    new RegExp(`\\bweek\\s*([1-5])\\s+(?:of\\s+)?(${monthNames})(?:\\s+(20\\d{2}))?\\b`, "i"),
    new RegExp(`\\b(${monthNames})\\s+(?:week\\s*)?([1-5])(?:\\s+(20\\d{2}))?\\b`, "i")
  ];

  let match = lower.match(patterns[0]);
  let monthName;
  let weekNumber;
  let year;

  if (match) {
    weekNumber = Number(match[1]);
    monthName = match[2];
    year = Number(match[3] || defaultYear);
  } else {
    match = lower.match(patterns[1]);
    if (!match || !/\bweek\b/.test(lower)) return null;
    monthName = match[1];
    weekNumber = Number(match[2]);
    year = Number(match[3] || defaultYear);
  }

  const month = MONTHS[monthName.toLowerCase()];
  const monthStart = dateKeyFromParts(year, month, 1);
  const monthEnd = monthPeriod(year, month, "month").endDate;
  const firstDow = new Date(`${monthStart}T00:00:00Z`).getUTCDay();
  const firstSegmentLength = 7 - firstDow;

  let startDay;
  if (weekNumber === 1) startDay = 1;
  else startDay = firstSegmentLength + 1 + (weekNumber - 2) * 7;

  const startDate = dateKeyFromParts(year, month, startDay);
  if (!startDate || startDate > monthEnd) {
    return {
      kind: "month-week",
      label: `week ${weekNumber} of ${capitalize(monthName)} ${year}`,
      startDate: monthEnd,
      endDate: monthEnd,
      weekNumber,
      unavailable: true
    };
  }

  const endDate = weekNumber === 1
    ? addDays(startDate, firstSegmentLength - 1)
    : addDays(startDate, 6);

  return {
    kind: "month-week",
    label: `week ${weekNumber} of ${capitalize(monthName)} ${year}`,
    startDate,
    endDate: endDate > monthEnd ? monthEnd : endDate,
    weekNumber
  };
}

function shiftMonth(year, month, delta) {
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9:&/\-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
