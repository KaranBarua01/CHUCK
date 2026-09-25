// ======================================================
// CHUCK 3.9.97-ph1p0 - PRESENTATION-ONLY FORMATTERS
// ======================================================

export function formatPercent(value, options = {}) {
  const number = numeric(value);
  if (number === null) return options.fallback || "Not enough data";
  const scaled = options.scale === "percent" ? number : number * 100;
  const decimals = Number.isInteger(scaled) ? 0 : Math.min(1, Math.max(0, Number(options.maxDecimals ?? 1)));
  return `${Number(scaled.toFixed(decimals))}%`;
}

export function formatCount(count, singular, plural = `${singular}s`) {
  const number = Number(count || 0);
  return `${number} ${Math.abs(number) === 1 ? singular : plural}`;
}

export function formatResolvedPeriod(period = {}) {
  const start = parseIsoDate(period?.startDate || period?.start);
  const end = parseIsoDate(period?.endDate || period?.end);
  if (start && end && start.year === end.year && start.month === end.month && start.day === 1 && end.day === daysInMonth(end.year, end.month)) {
    return `${MONTHS[start.month - 1]} ${start.year}`;
  }
  if (start && end && isoKey(start) === isoKey(end)) return humanDate(start);
  if (start && end) return `${humanDate(start)} to ${humanDate(end)}`;
  return String(period?.label || "").trim();
}

export function formatMetricValue(key, value, options = {}) {
  const metric = String(key || "").toLowerCase();
  const raw = unwrapMetric(value);
  if (/(?:^|_)(?:rate|percentage|percent|coverage)(?:$|_)/.test(metric)) {
    return formatPercent(raw, options);
  }
  if (raw === null || raw === undefined || raw === "" || (typeof raw === "number" && !Number.isFinite(raw))) {
    return options.fallback || "Not enough data";
  }
  if (typeof raw === "number" && !Number.isInteger(raw)) return String(Number(raw.toFixed(2)));
  return String(raw);
}

export function formatUnavailable(value, fallback = "Not enough data") {
  if (value === null || value === undefined || value === "" || String(value).toUpperCase() === "NA") return fallback;
  return String(value);
}

export function formatDate(value) {
  const parsed = parseIsoDate(value);
  return parsed ? humanDate(parsed) : String(value || "");
}

function unwrapMetric(value) {
  if (value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, "value")) return value.value;
  return value;
}

function numeric(value) {
  const raw = unwrapMetric(value);
  if (raw === null || raw === undefined || raw === "") return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
}

function parseIsoDate(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function humanDate(date) {
  return `${MONTHS[date.month - 1]} ${date.day}, ${date.year}`;
}

function isoKey(date) {
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
