// ======================================================
// CHUCK 3.9.11 - SHARED WORKBOOK NORMALIZATION
// ======================================================
// Excel data is operational data, not a pristine API. This module provides
// one normalization contract for Truth ingestion, mappings, diagnostics and
// tests. It never mutates the source workbook.
// ======================================================

export const DATA_QUALITY_SEVERITY = Object.freeze({
  BLOCK: "BLOCK",
  WARN: "WARN",
  INFO: "INFO"
});

export const DATA_QUALITY_CATEGORY = Object.freeze({
  SCHEMA_ERROR: "SCHEMA_ERROR",
  IDENTITY_COLLISION: "IDENTITY_COLLISION",
  MAPPING_GAP: "MAPPING_GAP",
  NORMALIZATION_WARNING: "NORMALIZATION_WARNING",
  STATUS_CONFLICT: "STATUS_CONFLICT",
  CAPACITY_CONFLICT: "CAPACITY_CONFLICT",
  STALE_SNAPSHOT: "STALE_SNAPSHOT",
  SNAPSHOT_CONFLICT: "SNAPSHOT_CONFLICT",
  TIMEZONE_WARNING: "TIMEZONE_WARNING",
  SOURCE_TRACE_ERROR: "SOURCE_TRACE_ERROR"
});

const MISSING_TOKENS = new Set([
  "",
  "na",
  "n a",
  "n/a",
  "none",
  "null",
  "nil",
  "-",
  "not available"
]);

const FORMULA_ERRORS = new Set([
  "#n/a",
  "#value!",
  "#ref!",
  "#div/0!",
  "#name?",
  "#num!",
  "#null!",
  "#spill!",
  "#calc!"
]);

export function canonicalText(value) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  return String(value)
    .normalize("NFKC")
    .replace(/\u00a0/g, " ")
    .replace(/[\t\r\n ]+/g, " ")
    .trim();
}

export function canonicalMultilineText(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFKC")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function comparisonText(value) {
  return canonicalText(value).toLowerCase();
}

export function isFormulaErrorValue(value) {
  return FORMULA_ERRORS.has(comparisonText(value));
}

export function isMissingWorkbookValue(value) {
  if (value === null || value === undefined) return true;
  if (isFormulaErrorValue(value)) return true;
  return MISSING_TOKENS.has(comparisonText(value));
}

export function normalizeWorkbookText(value, options = {}) {
  const raw = value;
  const clean = canonicalText(value);
  const comparison = clean.toLowerCase();
  const formulaError = isFormulaErrorValue(value);
  const missing = options.missing === false
    ? clean === ""
    : formulaError || MISSING_TOKENS.has(comparison);

  return {
    raw,
    clean: missing ? "" : clean,
    comparison: missing ? "" : comparison,
    missing,
    formulaError,
    normalized: clean !== String(value ?? "").trim()
  };
}

export function normalizeEmailValue(value) {
  const base = normalizeWorkbookText(value);
  const clean = base.clean
    ? base.clean.replace(/\s+/g, "").toLowerCase()
    : "";
  return {
    ...base,
    clean,
    comparison: clean
  };
}

export function normalizeNumericValue(value, options = {}) {
  const text = normalizeWorkbookText(value);
  if (text.missing) {
    return {
      value: null,
      raw: value,
      clean: "",
      missing: true,
      formulaError: text.formulaError,
      warning: text.formulaError
        ? dataQualityIssue({
            severity: DATA_QUALITY_SEVERITY.WARN,
            category: DATA_QUALITY_CATEGORY.NORMALIZATION_WARNING,
            code: "FORMULA_ERROR_NUMERIC_VALUE",
            message: `${options.field || "Numeric field"} contains an Excel formula error and was excluded from calculation.`,
            rawValue: canonicalText(value)
          })
        : null
    };
  }

  const number = typeof value === "number" ? value : Number(text.clean);
  if (Number.isFinite(number)) {
    const min = Number.isFinite(options.min) ? options.min : null;
    const max = Number.isFinite(options.max) ? options.max : null;
    if ((min !== null && number < min) || (max !== null && number > max)) {
      return {
        value: null,
        raw: value,
        clean: text.clean,
        missing: false,
        formulaError: false,
        warning: dataQualityIssue({
          severity: DATA_QUALITY_SEVERITY.WARN,
          category: DATA_QUALITY_CATEGORY.NORMALIZATION_WARNING,
          code: "NUMERIC_VALUE_OUT_OF_RANGE",
          message: `${options.field || "Numeric field"} is outside the accepted range and was excluded from calculation.`,
          rawValue: text.clean,
          min,
          max
        })
      };
    }
    return { value: number, raw: value, clean: text.clean, missing: false, formulaError: false, warning: null };
  }

  return {
    value: null,
    raw: value,
    clean: text.clean,
    missing: false,
    formulaError: false,
    warning: dataQualityIssue({
      severity: DATA_QUALITY_SEVERITY.WARN,
      category: DATA_QUALITY_CATEGORY.NORMALIZATION_WARNING,
      code: "INVALID_NUMERIC_VALUE",
      message: `${options.field || "Numeric field"} is non-numeric and was excluded from calculation.`,
      rawValue: text.clean
    })
  };
}

export function normalizeMappingIdentity(value, options = {}) {
  const base = normalizeWorkbookText(value);
  const clean = base.clean;
  const zeroLike = clean === "0" || value === 0;
  const unavailable = base.missing || base.formulaError || zeroLike;
  let reason = "";
  if (base.formulaError) reason = "formula_error";
  else if (zeroLike) reason = "zero_sentinel";
  else if (base.missing) reason = "blank_or_missing";

  return {
    raw: value,
    clean: unavailable ? "" : clean,
    comparison: unavailable ? "" : clean.toLowerCase(),
    unavailable,
    reason,
    warning: unavailable && (base.formulaError || zeroLike)
      ? dataQualityIssue({
          severity: DATA_QUALITY_SEVERITY.WARN,
          category: DATA_QUALITY_CATEGORY.MAPPING_GAP,
          code: base.formulaError ? "MAPPING_FORMULA_ERROR" : "MAPPING_ZERO_SENTINEL",
          message: `${options.field || "Mapping identity"} is unavailable; underlying business facts remain valid.`,
          rawValue: canonicalText(value)
        })
      : null
  };
}

export function normalizeWorkbookHeader(value) {
  return canonicalText(value)
    .replace(/[?]/g, "")
    .replace(/[()]/g, " ")
    .replace(/[_\-/]+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function dataQualityIssue({ severity, category, code, message, ...detail }) {
  return {
    severity: severity || DATA_QUALITY_SEVERITY.WARN,
    category: category || DATA_QUALITY_CATEGORY.NORMALIZATION_WARNING,
    code: code || "DATA_QUALITY_ISSUE",
    message: String(message || "Data quality issue."),
    ...detail
  };
}
