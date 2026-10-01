const REMOVAL_TABLE = "cleaner_removal_grid";
const BUCKET_COUNT = 64;
const CELL_CAPACITY = 100;
const HASH_VERSION = 1;
const QBO_CATEGORIES = Object.freeze(["Meeting", "NDA", "RFQ"]);
const STATUS_CATEGORIES = Object.freeze(["Unusable_Only", "Undelivered_Only"]);
const COMBINED_CANDIDATES = Object.freeze(["Unusable_Undelivered", "Unusable_And_Undelivered"]);

export async function removalGridAvailable(env = {}) {
  const db = requireDb(env);
  try {
    const row = await db.prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name=? LIMIT 1"
    ).bind(REMOVAL_TABLE).first();
    return Boolean(row?.name);
  } catch (error) {
    const message = String(error?.message || error || "").toLowerCase();
    if (message.includes("no such table") && message.includes(REMOVAL_TABLE.toLowerCase())) return false;
    throw error;
  }
}

export async function hashRemovalEmail(value) {
  const email = normalize(value);
  if (!email) throw new Error("Removal-grid hashing requires a nonblank email.");
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto SHA-256 is unavailable.");
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(email))
  );
  return {
    email,
    hashKey: Array.from(digest.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join(""),
    bucket: digest[0] & 63,
    column: `H${String(digest[0] & 63).padStart(2, "0")}`
  };
}

export async function rebuildQboRemovalGrid(env) {
  const db = requireDb(env);
  const result = await db.prepare(
    `SELECT qbo, prospect_email FROM qbo_records
     WHERE UPPER(TRIM(qbo)) IN ('MEETING','METTING','NDA','RFQ')
       AND prospect_email IS NOT NULL AND TRIM(prospect_email)<>''`
  ).all();

  const hashes = new Map(QBO_CATEGORIES.map(category => [category, Array.from({ length: BUCKET_COUNT }, () => new Set())]));
  for (const row of rowsOf(result)) {
    const category = normalizeQboCategory(row?.qbo);
    if (!hashes.has(category)) continue;
    const email = normalize(row?.prospect_email);
    if (!email) continue;
    const route = await hashRemovalEmail(email);
    hashes.get(category)[route.bucket].add(route.hashKey);
  }

  const currentVersionRow = await db.prepare(
    `SELECT COALESCE(MAX(version),0) AS version FROM ${REMOVAL_TABLE}`
  ).first();
  const version = Math.max(HASH_VERSION, Number(currentVersionRow?.version || 0) + 1);

  const statements = [];
  statements.push(db.prepare(
    `DELETE FROM ${REMOVAL_TABLE} WHERE category IN ('Meeting','NDA','RFQ')`
  ));

  let rowsWritten = 0;
  for (const category of QBO_CATEGORIES) {
    const buckets = hashes.get(category);
    const maxBucket = Math.max(0, ...buckets.map(set => set.size));
    const shardCount = Math.max(1, Math.ceil(maxBucket / CELL_CAPACITY));

    for (let shard = 0; shard < shardCount; shard++) {
      const columns = ["category", "shard", "version"];
      const values = [category, shard, version];
      for (let bucket = 0; bucket < BUCKET_COUNT; bucket++) {
        const chunk = [...buckets[bucket]].sort().slice(
          shard * CELL_CAPACITY,
          (shard + 1) * CELL_CAPACITY
        );
        if (!chunk.length) continue;
        columns.push(`H${String(bucket).padStart(2, "0")}`);
        values.push(chunk.join(";"));
      }
      statements.push(
        db.prepare(
          `INSERT INTO ${REMOVAL_TABLE} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`
        ).bind(...values)
      );
      rowsWritten += 1;
    }
  }

  if (typeof db.batch === "function") {
    await db.batch(statements);
  } else {
    for (const statement of statements) await statement.run();
  }

  return {
    version,
    rowsWritten,
    meeting: countHashes(hashes.get("Meeting")),
    nda: countHashes(hashes.get("NDA")),
    rfq: countHashes(hashes.get("RFQ"))
  };
}

export async function setUndeliveredRemovalState(env, email, { unusable, undelivered = true } = {}) {
  const db = requireDb(env);
  const route = await hashRemovalEmail(email);
  const combined = await combinedCategory(db);
  const categories = [...STATUS_CATEGORIES, combined];
  const current = await currentStatusMembership(db, route, combined);
  const unusableState = typeof unusable === "boolean" ? unusable : current.unusable;
  const target = undelivered
    ? (unusableState ? combined : "Undelivered_Only")
    : (unusableState ? "Unusable_Only" : "");

  const changes = [];
  for (const category of categories) {
    const changed = await removeHashFromCategory(db, category, route);
    changes.push(...changed);
  }

  if (target) changes.push(...await addHashToCategory(db, target, route));
  return { target: target || null, writes: changes.length, hashKey: route.hashKey, unusable: unusableState };
}

export async function setUnusableRemovalState(env, email, { unusable = true } = {}) {
  const db = requireDb(env);
  const route = await hashRemovalEmail(email);
  const combined = await combinedCategory(db);
  const categories = [...STATUS_CATEGORIES, combined];
  const current = await currentStatusMembership(db, route, combined);
  const target = unusable
    ? (current.undelivered ? combined : "Unusable_Only")
    : (current.undelivered ? "Undelivered_Only" : "");

  const changes = [];
  for (const category of categories) {
    const changed = await removeHashFromCategory(db, category, route);
    changes.push(...changed);
  }

  if (target) changes.push(...await addHashToCategory(db, target, route));
  return {
    target: target || null,
    writes: changes.length,
    hashKey: route.hashKey,
    unusable: Boolean(unusable),
    undelivered: current.undelivered
  };
}

async function currentStatusMembership(db, route, combined) {
  let unusable = false;
  let undelivered = false;
  for (const category of ["Unusable_Only", "Undelivered_Only", combined]) {
    const column = quoteBucket(route.column);
    const out = await db.prepare(
      `SELECT ${column} AS cell FROM ${REMOVAL_TABLE} WHERE category=?`
    ).bind(category).all();
    const found = rowsOf(out).some(row => parseCell(row?.cell).includes(route.hashKey));
    if (!found) continue;
    if (category === "Unusable_Only" || category === combined) unusable = true;
    if (category === "Undelivered_Only" || category === combined) undelivered = true;
  }
  return { unusable, undelivered };
}

async function removeHashFromCategory(db, category, route) {
  const column = quoteBucket(route.column);
  const out = await db.prepare(
    `SELECT shard,${column} AS cell FROM ${REMOVAL_TABLE} WHERE category=? ORDER BY shard`
  ).bind(category).all();

  const writes = [];
  for (const row of rowsOf(out)) {
    const entries = parseCell(row?.cell);
    if (!entries.includes(route.hashKey)) continue;
    const next = entries.filter(hash => hash !== route.hashKey);
    await db.prepare(
      `UPDATE ${REMOVAL_TABLE} SET ${column}=?,updated_at=CURRENT_TIMESTAMP WHERE category=? AND shard=?`
    ).bind(next.length ? next.join(";") : null, category, Number(row.shard || 0)).run();
    writes.push({ category, shard: Number(row.shard || 0) });
  }
  return writes;
}

async function addHashToCategory(db, category, route) {
  const column = quoteBucket(route.column);
  const out = await db.prepare(
    `SELECT shard,${column} AS cell,version FROM ${REMOVAL_TABLE} WHERE category=? ORDER BY shard`
  ).bind(category).all();
  const rows = rowsOf(out);

  for (const row of rows) {
    const entries = parseCell(row?.cell);
    if (entries.includes(route.hashKey)) return [];
  }

  let target = rows.find(row => parseCell(row?.cell).length < CELL_CAPACITY);
  if (!target) {
    const shard = rows.length ? Math.max(...rows.map(row => Number(row.shard || 0))) + 1 : 0;
    const version = rows.length
      ? Math.max(...rows.map(row => Number(row.version || HASH_VERSION)))
      : HASH_VERSION;
    await db.prepare(
      `INSERT INTO ${REMOVAL_TABLE}(category,shard,version,${column}) VALUES(?,?,?,?)`
    ).bind(category, shard, version, route.hashKey).run();
    return [{ category, shard }];
  }

  const entries = parseCell(target?.cell);
  entries.push(route.hashKey);
  entries.sort();
  await db.prepare(
    `UPDATE ${REMOVAL_TABLE} SET ${column}=?,updated_at=CURRENT_TIMESTAMP WHERE category=? AND shard=?`
  ).bind(entries.join(";"), category, Number(target.shard || 0)).run();
  return [{ category, shard: Number(target.shard || 0) }];
}

async function combinedCategory(db) {
  const result = await db.prepare(
    `SELECT DISTINCT category FROM ${REMOVAL_TABLE} WHERE category IN (?,?)`
  ).bind(...COMBINED_CANDIDATES).all();
  const found = new Set(rowsOf(result).map(row => String(row?.category || "")));
  for (const candidate of COMBINED_CANDIDATES) if (found.has(candidate)) return candidate;
  return COMBINED_CANDIDATES[0];
}

function normalizeQboCategory(value) {
  const text = String(value ?? "").trim().toUpperCase();
  if (text === "MEETING" || text === "METTING") return "Meeting";
  if (text === "NDA") return "NDA";
  if (text === "RFQ") return "RFQ";
  return "";
}

function parseCell(value) {
  return [...new Set(String(value ?? "")
    .split(";")
    .map(value => value.trim().toLowerCase())
    .filter(value => /^[0-9a-f]{32}$/.test(value)))];
}

function countHashes(buckets) {
  return (buckets || []).reduce((sum, set) => sum + set.size, 0);
}

function quoteBucket(value) {
  const text = String(value ?? "");
  if (!/^H\d{2}$/.test(text)) throw new Error(`Unsafe removal-grid bucket: ${text}`);
  return `"${text}"`;
}

function requireDb(env = {}) {
  const db = env?.CHUCK_DATA_DB;
  if (!db || typeof db.prepare !== "function") {
    throw new Error("CHUCK_DATA_DB D1 binding is required for cleaner removal-grid access.");
  }
  return db;
}

function rowsOf(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.results)) return result.results;
  return [];
}

function normalize(value) {
  return String(value ?? "").trim().toLowerCase();
}
