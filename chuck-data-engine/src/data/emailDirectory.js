const DIRECTORY_TABLE = "email_directory_grid";
const BUCKET_COUNT = 64;
const PAGE_COUNT = 64;
const CELL_CAPACITY = 128;
const HASH_VERSION = 1;
const SOURCE_CODES = new Set(["CM", "CND", "END", "QND"]);
const EMAIL_PLACEHOLDERS = new Set([
  "", "not found", "n/a", "na", "none", "null", "unknown", "not available", "-", "--"
]);

export const EMAIL_DIRECTORY = Object.freeze({
  table: DIRECTORY_TABLE,
  bucketCount: BUCKET_COUNT,
  pageCount: PAGE_COUNT,
  cellCapacity: CELL_CAPACITY,
  hashVersion: HASH_VERSION,
  codes: Object.freeze({
    CM: "COE_MASTER",
    CND: "Contact_NA_DB",
    END: "Email_NA_DB",
    QND: "QBO_NA_DB"
  })
});

export function normalizeDirectoryEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function isUsableDirectoryEmail(value) {
  const email = normalizeDirectoryEmail(value);
  if (EMAIL_PLACEHOLDERS.has(email)) return false;
  if (email.length > 320) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export async function routeDirectoryEmail(value) {
  const email = normalizeDirectoryEmail(value);
  if (!email) throw new Error("Email directory routing requires a nonblank email.");
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto SHA-256 is unavailable.");

  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(email))
  );
  const hashKey = Array.from(digest.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
  const bucket = digest[0] & 63;
  const page = digest[1] & 63;

  return {
    email,
    hashKey,
    bucket,
    page,
    column: `H${String(bucket).padStart(2, "0")}`
  };
}

export function parseDirectoryCell(value) {
  const out = [];
  for (const rawEntry of String(value ?? "").split(";")) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const first = entry.indexOf("|");
    const second = entry.indexOf("|", first + 1);
    if (first <= 0 || second <= first + 1) continue;

    const hashKey = entry.slice(0, first).trim().toLowerCase();
    const code = entry.slice(first + 1, second).trim().toUpperCase();
    if (!/^[0-9a-f]{32}$/.test(hashKey) || !SOURCE_CODES.has(code)) continue;

    const ids = entry
      .slice(second + 1)
      .split(",")
      .map(value => Number.parseInt(value.trim(), 10))
      .filter(value => Number.isFinite(value) && value > 0);

    if (!ids.length) continue;
    out.push({ hashKey, code, ids: [...new Set(ids)] });
  }
  return out;
}

export function serializeDirectoryEntry(hashKey, code, ids = []) {
  const normalizedHash = String(hashKey ?? "").trim().toLowerCase();
  const normalizedCode = String(code ?? "").trim().toUpperCase();
  const normalizedIds = [...new Set((ids || [])
    .map(value => Number.parseInt(String(value), 10))
    .filter(value => Number.isFinite(value) && value > 0))]
    .sort((a, b) => a - b);

  if (!/^[0-9a-f]{32}$/.test(normalizedHash)) throw new Error("Invalid directory hash key.");
  if (!SOURCE_CODES.has(normalizedCode)) throw new Error(`Unsupported directory source code: ${normalizedCode}`);
  if (!normalizedIds.length) throw new Error("Directory entry requires at least one positive record ID.");

  return `${normalizedHash}|${normalizedCode}|${normalizedIds.join(",")}`;
}

export async function emailDirectoryAvailable(env = {}) {
  const db = requireDb(env);
  try {
    const row = await db.prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name=? LIMIT 1"
    ).bind(DIRECTORY_TABLE).first();
    return Boolean(row?.name);
  } catch (error) {
    if (missingTable(error, DIRECTORY_TABLE)) return false;
    throw error;
  }
}

export async function lookupDirectoryLead(env, email) {
  const map = await lookupDirectoryLeads(env, [email]);
  return map.get(normalizeDirectoryEmail(email)) || null;
}

export async function lookupDirectoryLeads(env, emails = []) {
  const db = requireDb(env);
  const normalized = [...new Set((emails || []).map(normalizeDirectoryEmail).filter(Boolean))];
  const routes = await Promise.all(normalized.map(routeDirectoryEmail));
  const byPage = new Map();

  for (const route of routes) {
    if (!byPage.has(route.page)) byPage.set(route.page, []);
    byPage.get(route.page).push(route);
  }

  const output = new Map(routes.map(route => [
    route.email,
    { ...route, found: false, locations: emptyLocations(), overflowRowsRead: 0 }
  ]));

  for (const [page, pageRoutes] of byPage) {
    const columns = [...new Set(pageRoutes.map(route => route.column))].sort();
    const sql = `SELECT overflow,${columns.map(quoteIdentifier).join(",")} FROM ${DIRECTORY_TABLE} WHERE page=? ORDER BY overflow`;
    let result;
    try {
      result = await db.prepare(sql).bind(page).all();
    } catch (error) {
      if (missingTable(error, DIRECTORY_TABLE)) return new Map();
      throw error;
    }

    const rows = rowsOf(result);
    for (const route of pageRoutes) {
      const locations = emptyLocations();
      let matched = false;
      for (const row of rows) {
        for (const entry of parseDirectoryCell(row?.[route.column])) {
          if (entry.hashKey !== route.hashKey) continue;
          matched = true;
          locations[entry.code].push(...entry.ids);
        }
      }

      for (const code of SOURCE_CODES) {
        locations[code] = [...new Set(locations[code])].sort((a, b) => a - b);
      }

      output.set(route.email, {
        ...route,
        found: matched,
        locations,
        overflowRowsRead: rows.length
      });
    }
  }

  return output;
}

export async function setDirectoryLocations(env, email, locations = {}) {
  return mutateDirectoryLocations(env, email, () => normalizeLocations(locations));
}

export async function upsertDirectoryLocation(env, email, code, ids = []) {
  const normalizedCode = String(code ?? "").trim().toUpperCase();
  if (!SOURCE_CODES.has(normalizedCode)) throw new Error(`Unsupported directory source code: ${normalizedCode}`);
  const normalizedIds = normalizeIds(ids);
  if (!normalizedIds.length) throw new Error("Directory location requires at least one record ID.");

  return mutateDirectoryLocations(env, email, current => ({
    ...current,
    [normalizedCode]: normalizedIds
  }));
}

export async function addDirectoryLocationIds(env, email, code, ids = []) {
  const normalizedCode = String(code ?? "").trim().toUpperCase();
  if (!SOURCE_CODES.has(normalizedCode)) throw new Error(`Unsupported directory source code: ${normalizedCode}`);
  const incoming = normalizeIds(ids);
  if (!incoming.length) return { writes: 0, changed: false };

  return mutateDirectoryLocations(env, email, current => ({
    ...current,
    [normalizedCode]: [...new Set([...(current[normalizedCode] || []), ...incoming])].sort((a, b) => a - b)
  }));
}

export async function removeDirectoryLocation(env, email, code) {
  const normalizedCode = String(code ?? "").trim().toUpperCase();
  if (!SOURCE_CODES.has(normalizedCode)) throw new Error(`Unsupported directory source code: ${normalizedCode}`);

  return mutateDirectoryLocations(env, email, current => ({
    ...current,
    [normalizedCode]: []
  }));
}

export async function removeDirectoryLocationIds(env, email, code, ids = []) {
  const normalizedCode = String(code ?? "").trim().toUpperCase();
  if (!SOURCE_CODES.has(normalizedCode)) throw new Error(`Unsupported directory source code: ${normalizedCode}`);
  const remove = new Set(normalizeIds(ids));
  if (!remove.size) return { writes: 0, changed: false };

  return mutateDirectoryLocations(env, email, current => ({
    ...current,
    [normalizedCode]: (current[normalizedCode] || []).filter(id => !remove.has(id))
  }));
}

export async function promoteDirectoryToMaster(env, email, masterId) {
  return setDirectoryLocations(env, email, { CM: [masterId] });
}

export async function promoteDirectoryToMasterBulk(env, items = []) {
  const db = requireDb(env);
  const byEmail = new Map();

  for (const item of items || []) {
    const email = normalizeDirectoryEmail(item?.email);
    const masterId = Number.parseInt(String(item?.masterId ?? ""), 10);
    if (!email || !Number.isFinite(masterId) || masterId <= 0) continue;
    const previous = byEmail.get(email);
    if (previous && previous !== masterId) {
      throw new Error(`Conflicting COE_MASTER IDs supplied for ${email}.`);
    }
    byEmail.set(email, masterId);
  }

  if (!byEmail.size) {
    return { contacts: 0, pages: 0, writes: 0, changed: false };
  }

  const routes = await Promise.all([...byEmail].map(async ([email, masterId]) => ({
    ...(await routeDirectoryEmail(email)),
    masterId
  })));

  const byPage = new Map();
  for (const route of routes) {
    if (!byPage.has(route.page)) byPage.set(route.page, []);
    byPage.get(route.page).push(route);
  }

  const statements = [];

  for (const [page, pageRoutes] of byPage) {
    const columns = [...new Set(pageRoutes.map(route => route.column))].sort();
    const sql = `SELECT overflow,${columns.map(quoteIdentifier).join(",")} FROM ${DIRECTORY_TABLE} WHERE page=? ORDER BY overflow`;

    let result;
    try {
      result = await db.prepare(sql).bind(page).all();
    } catch (error) {
      if (missingTable(error, DIRECTORY_TABLE)) {
        throw new Error("email_directory_grid is not available.");
      }
      throw error;
    }

    const rows = rowsOf(result);
    const existingOverflows = new Set(rows.map(row => Number(row.overflow || 0)));
    const existingByOverflow = new Map(rows.map(row => [Number(row.overflow || 0), row]));
    const plans = [];
    let requiredMaxOverflow = Math.max(0, ...existingOverflows);

    for (const column of columns) {
      const columnRoutes = pageRoutes.filter(route => route.column === column);
      const replaceHashes = new Set(columnRoutes.map(route => route.hashKey));
      const allEntries = [];

      for (const row of rows) {
        for (const entry of parseDirectoryCell(row?.[column])) {
          if (!replaceHashes.has(entry.hashKey)) allEntries.push(entry);
        }
      }

      for (const route of columnRoutes) {
        allEntries.push({ hashKey: route.hashKey, code: "CM", ids: [route.masterId] });
      }

      allEntries.sort((a, b) =>
        a.hashKey.localeCompare(b.hashKey) || a.code.localeCompare(b.code)
      );

      const cellChunks = [];
      for (let index = 0; index < allEntries.length; index += CELL_CAPACITY) {
        cellChunks.push(allEntries.slice(index, index + CELL_CAPACITY));
      }
      if (!cellChunks.length) cellChunks.push([]);

      const existingMax = rows.length
        ? Math.max(...rows.map(row => Number(row.overflow || 0)))
        : 0;
      const columnMax = Math.max(existingMax, cellChunks.length - 1, 0);
      requiredMaxOverflow = Math.max(requiredMaxOverflow, columnMax);

      plans.push({ column, cellChunks, columnMax });
    }

    for (let overflow = 0; overflow <= requiredMaxOverflow; overflow++) {
      if (existingOverflows.has(overflow)) continue;
      statements.push(
        db.prepare(
          `INSERT INTO ${DIRECTORY_TABLE}(page,overflow,hash_version) VALUES(?,?,?) ON CONFLICT(page,overflow) DO NOTHING`
        ).bind(page, overflow, HASH_VERSION)
      );
      existingOverflows.add(overflow);
    }

    for (const plan of plans) {
      const quoted = quoteIdentifier(plan.column);
      for (let overflow = 0; overflow <= plan.columnMax; overflow++) {
        const nextEntries = plan.cellChunks[overflow] || [];
        const nextCell = nextEntries.length
          ? nextEntries.map(entry => serializeDirectoryEntry(entry.hashKey, entry.code, entry.ids)).join(";")
          : null;
        const previousCell = String(existingByOverflow.get(overflow)?.[plan.column] ?? "") || null;
        if ((previousCell || null) === (nextCell || null)) continue;

        statements.push(
          db.prepare(
            `UPDATE ${DIRECTORY_TABLE} SET ${quoted}=?,updated_at=CURRENT_TIMESTAMP WHERE page=? AND overflow=?`
          ).bind(nextCell, page, overflow)
        );
      }
    }
  }

  if (statements.length) {
    if (typeof db.batch === "function") {
      for (let index = 0; index < statements.length; index += 80) {
        await db.batch(statements.slice(index, index + 80));
      }
    } else {
      for (const statement of statements) await statement.run();
    }
  }

  return {
    contacts: routes.length,
    pages: byPage.size,
    writes: statements.length,
    changed: statements.length > 0
  };
}

async function mutateDirectoryLocations(env, email, mutator) {
  const db = requireDb(env);
  const route = await routeDirectoryEmail(email);
  const column = quoteIdentifier(route.column);

  let result;
  try {
    result = await db.prepare(
      `SELECT overflow,${column} AS cell FROM ${DIRECTORY_TABLE} WHERE page=? ORDER BY overflow`
    ).bind(route.page).all();
  } catch (error) {
    if (missingTable(error, DIRECTORY_TABLE)) {
      throw new Error("email_directory_grid is not available.");
    }
    throw error;
  }

  let rows = rowsOf(result);
  if (!rows.length) {
    await db.prepare(
      `INSERT INTO ${DIRECTORY_TABLE}(page,overflow,hash_version) VALUES(?,?,?) ON CONFLICT(page,overflow) DO NOTHING`
    ).bind(route.page, 0, HASH_VERSION).run();
    rows = [{ overflow: 0, cell: null }];
  }

  const allEntries = [];
  const current = emptyLocations();

  for (const row of rows) {
    for (const entry of parseDirectoryCell(row?.cell)) {
      if (entry.hashKey === route.hashKey) {
        current[entry.code].push(...entry.ids);
      } else {
        allEntries.push(entry);
      }
    }
  }

  for (const code of SOURCE_CODES) {
    current[code] = [...new Set(current[code])].sort((a, b) => a - b);
  }

  const desired = normalizeLocations(mutator(cloneLocations(current)) || {});
  if (sameLocations(current, desired)) {
    return { ...route, locations: desired, writes: 0, changed: false };
  }

  for (const code of [...SOURCE_CODES].sort()) {
    if (!desired[code].length) continue;
    allEntries.push({ hashKey: route.hashKey, code, ids: desired[code] });
  }

  allEntries.sort((a, b) =>
    a.hashKey.localeCompare(b.hashKey) || a.code.localeCompare(b.code)
  );

  const chunks = [];
  for (let index = 0; index < allEntries.length; index += CELL_CAPACITY) {
    chunks.push(allEntries.slice(index, index + CELL_CAPACITY));
  }
  if (!chunks.length) chunks.push([]);

  const existing = new Map(rows.map(row => [Number(row.overflow || 0), String(row.cell ?? "")]));
  const maxOverflow = Math.max(
    ...existing.keys(),
    chunks.length - 1,
    0
  );

  let writes = 0;
  for (let overflow = 0; overflow <= maxOverflow; overflow++) {
    const nextEntries = chunks[overflow] || [];
    const nextCell = nextEntries.length
      ? nextEntries.map(entry => serializeDirectoryEntry(entry.hashKey, entry.code, entry.ids)).join(";")
      : null;
    const previousCell = existing.has(overflow) ? existing.get(overflow) : null;

    if (!existing.has(overflow)) {
      await db.prepare(
        `INSERT INTO ${DIRECTORY_TABLE}(page,overflow,hash_version) VALUES(?,?,?) ON CONFLICT(page,overflow) DO NOTHING`
      ).bind(route.page, overflow, HASH_VERSION).run();
      writes += 1;
    }

    if ((previousCell || null) === (nextCell || null)) continue;
    await db.prepare(
      `UPDATE ${DIRECTORY_TABLE} SET ${column}=?,updated_at=CURRENT_TIMESTAMP WHERE page=? AND overflow=?`
    ).bind(nextCell, route.page, overflow).run();
    writes += 1;
  }

  return { ...route, locations: desired, writes, changed: true };
}

function normalizeLocations(value = {}) {
  const out = emptyLocations();
  for (const code of SOURCE_CODES) out[code] = normalizeIds(value?.[code] || []);
  return out;
}

function normalizeIds(ids = []) {
  return [...new Set((ids || [])
    .map(value => Number.parseInt(String(value), 10))
    .filter(value => Number.isFinite(value) && value > 0))]
    .sort((a, b) => a - b);
}

function emptyLocations() {
  return { CM: [], CND: [], END: [], QND: [] };
}

function cloneLocations(value = {}) {
  return {
    CM: [...(value.CM || [])],
    CND: [...(value.CND || [])],
    END: [...(value.END || [])],
    QND: [...(value.QND || [])]
  };
}

function sameLocations(a, b) {
  for (const code of SOURCE_CODES) {
    const left = a?.[code] || [];
    const right = b?.[code] || [];
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
      if (left[index] !== right[index]) return false;
    }
  }
  return true;
}

function quoteIdentifier(value) {
  const text = String(value ?? "");
  if (!/^H\d{2}$/.test(text)) throw new Error(`Unsafe directory column: ${text}`);
  return `"${text}"`;
}

function requireDb(env = {}) {
  const db = env?.CHUCK_DATA_DB;
  if (!db || typeof db.prepare !== "function") {
    throw new Error("CHUCK_DATA_DB D1 binding is required for email directory access.");
  }
  return db;
}

function rowsOf(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.results)) return result.results;
  return [];
}

function missingTable(error, table) {
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("no such table") && message.includes(String(table || "").toLowerCase());
}
