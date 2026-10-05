const EMAIL_PLACEHOLDERS = new Set([
  '', 'not found', 'n/a', 'na', 'none', 'null', 'unknown', 'not available', '-', '--'
]);

export function normalizeContactEmail(value) {
  const email = clean(value).toLowerCase();
  if (EMAIL_PLACEHOLDERS.has(email)) return '';
  if (email.length > 320) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return '';
  return email;
}

export function isUsableContactEmail(value) {
  return Boolean(normalizeContactEmail(value));
}

export function normalizeName(value) {
  return clean(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizePhone(value) {
  const raw = clean(value);
  if (!raw) return '';
  const beforeExtension = raw.split(/\b(?:ext\.?|extension|x)\b/i)[0];
  const digits = beforeExtension.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return digits;
  return digits;
}

export function normalizeExtension(value) {
  return clean(value).replace(/\D/g, '');
}

export function findEmailColumn(headers = []) {
  const aliases = new Set(['email id', 'email address', 'prospect email', 'primary email', 'email']);
  return (headers || []).findIndex(header => aliases.has(normalizeHeader(header)));
}

export function findHeaderColumn(headers = [], aliases = []) {
  const wanted = new Set((aliases || []).map(normalizeHeader));
  return (headers || []).findIndex(header => wanted.has(normalizeHeader(header)));
}

export function splitAppearances(value) {
  const raw = clean(value);
  if (!raw) return [];

  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return uniqueAppearanceValues(parsed);
    } catch {}
  }

  // Legacy Bridge history was stored as physical .csv/.xlsx filenames joined
  // with commas. Split on file-extension boundaries so commas inside a
  // filename remain part of that single appearance.
  if (/\.(?:csv|xlsx?)\b/i.test(raw)) {
    const out = [];
    let rest = raw;
    while (rest) {
      const match = rest.match(/\.(?:csv|xlsx?)\b/i);
      if (!match || match.index == null) {
        const trailing = clean(rest.replace(/^[,\s]+/, ''));
        if (trailing) out.push(trailing);
        break;
      }
      const end = match.index + match[0].length;
      const item = clean(rest.slice(0, end).replace(/^[,\s]+/, ''));
      if (item) out.push(item);
      rest = clean(rest.slice(end).replace(/^[,\s]+/, ''));
    }
    return uniqueAppearanceValues(out);
  }

  // A Tag itself may legally contain commas. Non-JSON, non-filename legacy
  // values are therefore one appearance, not a comma-delimited list.
  return uniqueAppearanceValues([raw]);
}

export function serializeAppearances(values = []) {
  return JSON.stringify(uniqueAppearanceValues(values));
}

export function appendAppearanceTag(current, nextTag) {
  const values = splitAppearances(current);
  const next = clean(nextTag);
  if (!next) return { value: serializeAppearances(values), changed: false };
  if (values.some(value => value.toLowerCase() === next.toLowerCase())) {
    return { value: serializeAppearances(values), changed: false };
  }
  values.push(next);
  return { value: serializeAppearances(values), changed: true };
}

function uniqueAppearanceValues(values = []) {
  const seen = new Set();
  const out = [];
  for (const value of values || []) {
    const item = clean(value);
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function contactIdentityFromRow(headers = [], row = []) {
  const firstIndex = findHeaderColumn(headers, ['First Name']);
  const lastIndex = findHeaderColumn(headers, ['Last Name']);
  const emailIndex = findEmailColumn(headers);
  const phoneIndex = findHeaderColumn(headers, ['Contact Phone', 'Contact Phone 1', 'Phone']);
  const extensionIndex = findHeaderColumn(headers, ['Extension', 'Ext']);
  const firstName = firstIndex >= 0 ? clean(row[firstIndex]) : '';
  const lastName = lastIndex >= 0 ? clean(row[lastIndex]) : '';
  const email = emailIndex >= 0 ? normalizeContactEmail(row[emailIndex]) : '';
  const phone = phoneIndex >= 0 ? normalizePhone(row[phoneIndex]) : '';
  const extension = extensionIndex >= 0 ? normalizeExtension(row[extensionIndex]) : '';
  return {
    firstName,
    lastName,
    nameKey: `${normalizeName(firstName)}|${normalizeName(lastName)}`,
    email,
    phone,
    extension,
    phoneKey: `${normalizeName(firstName)} ${normalizeName(lastName)}|${phone}`.trim()
  };
}

export function normalizeHeader(value) {
  return clean(value).toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
}

function clean(value) {
  return String(value ?? '').trim();
}
