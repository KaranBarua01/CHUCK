// ======================================================
// CHUCK V3 - DATE / TIME UTILITIES
// ======================================================

const TIMEZONE_ALIASES = Object.freeze({
  ct: "America/Chicago",
  cst: "America/Chicago",
  cdt: "America/Chicago",
  central: "America/Chicago",
  et: "America/New_York",
  est: "America/New_York",
  edt: "America/New_York",
  eastern: "America/New_York",
  mt: "America/Denver",
  mst: "America/Denver",
  mdt: "America/Denver",
  mountain: "America/Denver",
  pt: "America/Los_Angeles",
  pst: "America/Los_Angeles",
  pdt: "America/Los_Angeles",
  pacific: "America/Los_Angeles",
  ist: "Asia/Kolkata"
});

const FORMATTER_CACHE = new Map();

export function resolveBusinessTimeZone(value, fallback = "America/Chicago") {
  const raw = String(value ?? "").replace(/\u00a0/g, " ").trim();
  const normalized = raw.toLowerCase().replace(/[^a-z]/g, "");
  const fallbackZone = normalizeTimeZone(fallback, "America/Chicago");
  const aliases = {
    ct: ["America/Chicago", "CT", "CT"], cst: ["America/Chicago", "CT", "CST"], cdt: ["America/Chicago", "CT", "CDT"], central: ["America/Chicago", "CT", "CT"],
    et: ["America/New_York", "ET", "ET"], est: ["America/New_York", "ET", "EST"], edt: ["America/New_York", "ET", "EDT"], eastern: ["America/New_York", "ET", "ET"],
    mt: ["America/Denver", "MT", "MT"], mst: ["America/Denver", "MT", "MST"], mdt: ["America/Denver", "MT", "MDT"], mountain: ["America/Denver", "MT", "MT"],
    pt: ["America/Los_Angeles", "PT", "PT"], pst: ["America/Los_Angeles", "PT", "PST"], pdt: ["America/Los_Angeles", "PT", "PDT"], pacific: ["America/Los_Angeles", "PT", "PT"],
    ist: ["Asia/Kolkata", "IST", "IST"]
  };
  if (!raw) return { raw, timeZone: fallbackZone, semanticClass: semanticClassForZone(fallbackZone), businessLabel: semanticClassForZone(fallbackZone), valid: true, usedFallback: true };
  if (aliases[normalized]) {
    const [timeZone, semanticClass, businessLabel] = aliases[normalized];
    return { raw, timeZone, semanticClass, businessLabel, valid: true, usedFallback: false };
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw }).format(new Date());
    return { raw, timeZone: raw, semanticClass: semanticClassForZone(raw), businessLabel: semanticClassForZone(raw) || raw, valid: true, usedFallback: false };
  } catch {
    return { raw, timeZone: fallbackZone, semanticClass: semanticClassForZone(fallbackZone), businessLabel: semanticClassForZone(fallbackZone), valid: false, usedFallback: true };
  }
}

function semanticClassForZone(zone) {
  if (zone === "America/Chicago") return "CT";
  if (zone === "America/New_York") return "ET";
  if (zone === "America/Denver") return "MT";
  if (zone === "America/Los_Angeles") return "PT";
  if (zone === "Asia/Kolkata") return "IST";
  return "";
}

export function normalizeTimeZone(value, fallback = "America/Chicago") {
  const raw = String(value || "").trim();

  if (!raw) {
    return fallback;
  }

  const normalized = raw.toLowerCase().replace(/[^a-z]/g, "");

  if (TIMEZONE_ALIASES[normalized]) {
    return TIMEZONE_ALIASES[normalized];
  }

  try {
    new Intl.DateTimeFormat("en-US", {
      timeZone: raw
    }).format(new Date());
    return raw;
  } catch {
    return fallback;
  }
}

export function parseDateCell(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // Spreadsheet date cells are calendar values, not UTC instants.
    // SheetJS can create them at local midnight. UTC getters would move
    // dates back one day on machines east of UTC (for example, IST).
    return dateKeyFromParts(
      value.getFullYear(),
      value.getMonth() + 1,
      value.getDate()
    );
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    // Excel serial date (1900 system). Time fractions are ignored here.
    const epoch = Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000;
    const date = new Date(epoch);
    return dateKeyFromParts(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate()
    );
  }

  const text = String(value ?? "").trim();

  if (!text) {
    return "";
  }

  let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);

  if (match) {
    return dateKeyFromParts(
      Number(match[1]),
      Number(match[2]),
      Number(match[3])
    );
  }

  match = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2}|\d{4})$/);

  if (match) {
    let year = Number(match[3]);
    if (year < 100) {
      year += 2000;
    }

    // QFR uses U.S. month/day/year formatting.
    return dateKeyFromParts(
      year,
      Number(match[1]),
      Number(match[2])
    );
  }

  const parsed = new Date(text);

  if (!Number.isNaN(parsed.getTime())) {
    return dateKeyFromParts(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth() + 1,
      parsed.getUTCDate()
    );
  }

  return "";
}

export function parseTimeCell(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // Same rule as date-only cells: preserve the spreadsheet's local
    // wall-clock value rather than interpreting it as a UTC instant.
    return value.getHours() * 60 + value.getMinutes();
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    const fraction = ((value % 1) + 1) % 1;
    return Math.round(fraction * 1440) % 1440;
  }

  return parseClockText(value);
}

export function parseClockText(value) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\./g, ":")
    .replace(/\s+/g, " ");

  if (!text) {
    return null;
  }

  const match = text.match(/(?:^|\s)(\d{1,2})(?::(\d{1,2}))?\s*(am|pm)?(?:\s|$)/i);

  if (!match) {
    return null;
  }

  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const meridiem = match[3]?.toLowerCase();

  if (minute < 0 || minute > 59) {
    return null;
  }

  if (meridiem) {
    if (hour < 1 || hour > 12) {
      return null;
    }

    if (hour === 12) {
      hour = 0;
    }

    if (meridiem === "pm") {
      hour += 12;
    }
  } else if (hour > 23) {
    return null;
  }

  return hour * 60 + minute;
}

export function zonedDateTimeToEpoch(dateKey, minutes, timeZone) {
  const parts = parseDateKey(dateKey);

  if (!parts || !Number.isFinite(minutes)) {
    return null;
  }

  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const zone = normalizeTimeZone(timeZone);

  const desiredUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    hour,
    minute,
    0,
    0
  );

  let candidate = desiredUtc;

  for (let i = 0; i < 4; i += 1) {
    const represented = getZonedParts(candidate, zone);

    const representedUtc = Date.UTC(
      represented.year,
      represented.month - 1,
      represented.day,
      represented.hour,
      represented.minute,
      0,
      0
    );

    const delta = desiredUtc - representedUtc;

    if (delta === 0) {
      break;
    }

    candidate += delta;
  }

  return candidate;
}

export function dateKeyInZone(epoch, timeZone) {
  const parts = getZonedParts(
    epoch,
    normalizeTimeZone(timeZone)
  );

  return dateKeyFromParts(
    parts.year,
    parts.month,
    parts.day
  );
}

export function minutesInZone(epoch, timeZone) {
  const parts = getZonedParts(
    epoch,
    normalizeTimeZone(timeZone)
  );

  return parts.hour * 60 + parts.minute;
}

export function todayKeyInZone(timeZone, now = Date.now()) {
  return dateKeyInZone(now, timeZone);
}

export function addDays(dateKey, days) {
  const parts = parseDateKey(dateKey);

  if (!parts) {
    return "";
  }

  const date = new Date(
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day + days
    )
  );

  return dateKeyFromParts(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate()
  );
}

export function formatDateKey(dateKey, locale = "en-US") {
  const parts = parseDateKey(dateKey);

  if (!parts) {
    return dateKey;
  }

  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC"
  }).format(
    new Date(
      Date.UTC(
        parts.year,
        parts.month - 1,
        parts.day
      )
    )
  );
}

export function formatMinutes(minutes) {
  if (!Number.isFinite(minutes)) {
    return "";
  }

  const hour24 = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const meridiem = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;

  return `${hour12}:${String(minute).padStart(2, "0")} ${meridiem}`;
}

export function parseDateKey(dateKey) {
  const match = String(dateKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

export function dateKeyFromParts(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    return "";
  }

  return [
    String(year).padStart(4, "0"),
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0")
  ].join("-");
}

function getZonedParts(epoch, timeZone) {
  const cacheKey = timeZone;
  let formatter = FORMATTER_CACHE.get(cacheKey);

  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    });

    FORMATTER_CACHE.set(cacheKey, formatter);
  }

  const values = {};

  for (const part of formatter.formatToParts(new Date(epoch))) {
    if (part.type !== "literal") {
      values[part.type] = Number(part.value);
    }
  }

  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second
  };
}
