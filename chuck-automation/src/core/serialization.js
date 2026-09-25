// ======================================================
// CHUCK 3.9.7 - SAFE STRUCTURED SERIALIZATION
// ======================================================

export function serializeStructuredValue(value, { empty = "NA", maxDepth = 8 } = {}) {
  if (value === null || value === undefined || value === "") return empty;
  if (typeof value === "string") return value.trim() || empty;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? empty : value.toISOString();
  if (Array.isArray(value)) {
    if (!value.length) return empty;
    if (value.every(item => item === null || item === undefined || ["string", "number", "boolean", "bigint"].includes(typeof item))) {
      return value.map(item => serializeStructuredValue(item, { empty, maxDepth })).join(" | ");
    }
    return safeJsonStringify(value, { maxDepth });
  }
  if (typeof value === "object") return safeJsonStringify(value, { maxDepth });
  return String(value);
}

export function safeJsonStringify(value, { space = 2, maxDepth = 12 } = {}) {
  const seen = new WeakSet();
  return JSON.stringify(value, (_key, item) => {
    if (typeof item === "bigint") return String(item);
    if (item && typeof item === "object") {
      if (seen.has(item)) return "[Circular]";
      seen.add(item);
    }
    return item;
  }, space);
}

export function containsImplicitObjectCoercion(value) {
  return /\[object Object\]/.test(String(value ?? ""));
}
