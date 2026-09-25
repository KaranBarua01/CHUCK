// Pure routing guard for organization/mapping writes.
// It recognizes mutation-shaped commands so they cannot fall through to
// read-only business analytics. Parsing/authorization remains Mapping Admin's job.
export function isAdminMutationIntent(text) {
  const value = normalize(text);
  if (!value) return false;

  if (/^(?:add|remove|activate|deactivate)\s+(?:account|sdr|atl|tl|coe(?:\s+(?:atl|tl))?|apm|pm)\b/.test(value)) return true;
  if (/^promote\s+<@[a-z0-9]+(?:\|[^>]+)?>\s+to\s+(?:sdr|atl|tl|coe(?:\s+(?:atl|tl))?|apm|pm)\b/.test(value)) return true;
  if (/^update\s+(?:account\s+(?:mapping|owner)|sdr\s+reporting)\b/.test(value)) return true;

  if (/^(?:change|assign|reassign)\s+(?:account\s+)?owners?\s+(?:of|for)\s+.+/.test(value)) return true;
  if (/^(?:change|assign|reassign)\s+(?:coe|sdr|apm|pm)\s+(?:of|for)\s+.+/.test(value)) return true;
  if (/^change\s+(?:coe|sdr|apm|pm|atl|tl)\b/.test(value)) return true;
  if (/^change\s+.+\s+owners?$/.test(value)) return true;
  if (/^change\s+.+\s+(?:coe|sdr|apm|pm)(?:\s+to\s+.+)?$/.test(value)) return true;
  if (/^change\s+(?:sdr|atl|coe|coe\s+atl|apm)\s+<@[a-z0-9]+(?:\|[^>]+)?>\s+(?:atl|tl|pm)\s+to\s+.+/.test(value)) return true;

  return false;
}

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\t\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
