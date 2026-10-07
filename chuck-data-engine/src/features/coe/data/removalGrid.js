import { normalizeContactEmail } from './contactIdentity.js';

const HASH_CONFIG = Object.freeze({
  hash_algorithm: 'SHA-256-128',
  hash_version: '1',
  bucket_count: '64',
  bucket_rule: 'digest[0]&63',
  cell_capacity: '100',
  separator: ';',
  email_normalization: 'trim+lowercase'
});

const GRID_CATEGORIES = Object.freeze([
  'Meeting',
  'NDA',
  'RFQ',
  'Unusable_Only',
  'Undelivered_Only',
  'Unusable_And_Undelivered'
]);

const REMOVAL_STATE_CATEGORIES = Object.freeze([
  'Unusable_Only',
  'Undelivered_Only',
  'Unusable_And_Undelivered'
]);

const QBO_CATEGORIES = new Set(['Meeting', 'NDA', 'RFQ']);
const CALL_UNUSABLE_CATEGORIES = new Set(['Unusable_Only', 'Unusable_And_Undelivered']);
const UNDELIVERED_CATEGORIES = new Set(['Undelivered_Only', 'Unusable_And_Undelivered']);
const HASH_QUERY_CHUNK = 80;
const BATCH_STATEMENT_LIMIT = 50;

export async function loadRemovalGridSnapshot(db, emails = []) {
  if (!db) throw new Error('CHUCK_DATA_DB D1 binding is required for Cleaner removal rules.');

  const normalizedEmails = [...new Set((emails || []).map(normalizeContactEmail).filter(Boolean))];
  const empty = {
    qboEmails: new Set(),
    hardBounceEmails: new Set(),
    callUnusableEmails: new Set()
  };
  if (!normalizedEmails.length) return empty;

  await assertRemovalGridConfig(db);

  const identities = await Promise.all(normalizedEmails.map(hashRemovalEmail));
  const emailByHash = new Map(identities.map(identity => [identity.hash, identity.email]));
  const byBucket = new Map();

  for (const identity of identities) {
    if (!byBucket.has(identity.bucket)) byBucket.set(identity.bucket, []);
    byBucket.get(identity.bucket).push(identity.hash);
  }

  const statements = [];
  for (const [bucket, hashes] of [...byBucket.entries()].sort((a, b) => a[0] - b[0])) {
    const column = bucketColumn(bucket);
    for (const hashChunk of chunks(hashes, HASH_QUERY_CHUNK)) {
      const wanted = hashChunk.map(() => '(?)').join(',');
      const sql = `WITH wanted(hash) AS (VALUES ${wanted})
        SELECT wanted.hash AS hash, grid.category AS category
        FROM wanted
        JOIN cleaner_removal_grid AS grid
          ON instr(';' || lower(COALESCE(grid."${column}", '')) || ';', ';' || wanted.hash || ';') > 0
        WHERE grid.category IN ('Meeting','NDA','RFQ','Unusable_Only','Undelivered_Only','Unusable_And_Undelivered')`;
      statements.push(db.prepare(sql).bind(...hashChunk));
    }
  }

  const qboEmails = new Set();
  const hardBounceEmails = new Set();
  const callUnusableEmails = new Set();

  for (const result of await executeStatements(db, statements)) {
    for (const row of rowsOf(result)) {
      const email = emailByHash.get(String(row?.hash || '').toLowerCase());
      const category = String(row?.category || '');
      if (!email || !GRID_CATEGORIES.includes(category)) continue;
      if (QBO_CATEGORIES.has(category)) qboEmails.add(email);
      if (CALL_UNUSABLE_CATEGORIES.has(category)) callUnusableEmails.add(email);
      if (UNDELIVERED_CATEGORIES.has(category)) hardBounceEmails.add(email);
    }
  }

  return { qboEmails, hardBounceEmails, callUnusableEmails };
}

export async function reconcileRemovalGridFlags(db, value, { unusable, undelivered } = {}) {
  if (!db) throw new Error('CHUCK_DATA_DB D1 binding is required for Cleaner removal rules.');
  const hasUnusableInput = typeof unusable === 'boolean';
  const hasUndeliveredInput = typeof undelivered === 'boolean';
  if (!hasUnusableInput && !hasUndeliveredInput) {
    return { changed: false, writes: 0, category: '', unusable: null, undelivered: null };
  }

  await assertRemovalGridConfig(db);
  const identity = await hashRemovalEmail(value);
  const column = identity.column;
  const rows = await allRows(
    db.prepare(`SELECT category, shard, version, "${column}" AS cell
      FROM cleaner_removal_grid
      WHERE category IN ('Unusable_Only','Undelivered_Only','Unusable_And_Undelivered')
      ORDER BY category, shard`)
  );

  const states = rows.map(row => ({
    category: String(row?.category || ''),
    shard: Number(row?.shard || 0),
    version: Number(row?.version || 0),
    original: parseCell(row?.cell),
    tokens: parseCell(row?.cell),
    isNew: false
  }));

  const memberships = states.filter(state => state.tokens.includes(identity.hash));
  const currentUnusable = memberships.some(state => CALL_UNUSABLE_CATEGORIES.has(state.category));
  const currentUndelivered = memberships.some(state => UNDELIVERED_CATEGORIES.has(state.category));
  const nextUnusable = hasUnusableInput ? unusable : currentUnusable;
  const nextUndelivered = hasUndeliveredInput ? undelivered : currentUndelivered;
  const targetCategory = removalCategory(nextUnusable, nextUndelivered);

  for (const state of states) {
    state.tokens = state.tokens.filter(token => token !== identity.hash);
  }

  if (targetCategory) {
    const capacity = Number(HASH_CONFIG.cell_capacity);
    const candidates = states
      .filter(state => state.category === targetCategory)
      .sort((a, b) => a.shard - b.shard);
    let target = candidates.find(state => state.tokens.length < capacity);

    if (!target) {
      const nextShard = candidates.length ? Math.max(...candidates.map(state => state.shard)) + 1 : 0;
      const version = candidates.length ? Math.max(...candidates.map(state => state.version || 0)) : 3;
      target = {
        category: targetCategory,
        shard: nextShard,
        version: version || 3,
        original: [],
        tokens: [],
        isNew: true
      };
      states.push(target);
    }

    target.tokens.push(identity.hash);
  }

  const statements = [];
  for (const state of states) {
    const nextCell = serializeCell(state.tokens);
    if (state.isNew) {
      statements.push(
        db.prepare(`INSERT INTO cleaner_removal_grid(category, shard, version, "${column}", created_at, updated_at)
          VALUES(?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`)
          .bind(state.category, state.shard, state.version || 3, nextCell)
      );
      continue;
    }

    const previousCell = serializeCell(state.original);
    if (previousCell === nextCell) continue;
    statements.push(
      db.prepare(`UPDATE cleaner_removal_grid
        SET "${column}"=?, updated_at=CURRENT_TIMESTAMP
        WHERE category=? AND shard=?`)
        .bind(nextCell, state.category, state.shard)
    );
  }

  const results = await executeMutationStatements(db, statements);
  const writes = results.reduce((sum, result) => sum + changeCount(result), 0);
  return {
    changed: statements.length > 0,
    writes: writes || statements.length,
    category: targetCategory,
    unusable: nextUnusable,
    undelivered: nextUndelivered,
    hash: identity.hash,
    bucket: identity.bucket
  };
}

export async function hashRemovalEmail(value) {
  const email = normalizeContactEmail(value);
  if (!email) throw new Error('A valid normalized email is required for Cleaner removal hashing.');

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Web Crypto is required for Cleaner removal hashing.');

  const digest = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(email)));
  const hash = [...digest.slice(0, 16)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return {
    email,
    hash,
    bucket: digest[0] & 63,
    column: bucketColumn(digest[0] & 63)
  };
}

export async function assertRemovalGridConfig(db) {
  const keys = Object.keys(HASH_CONFIG);
  const placeholders = keys.map(() => '?').join(',');
  const rows = await allRows(
    db.prepare(`SELECT config_key, config_value FROM hash_config WHERE config_key IN (${placeholders})`).bind(...keys)
  );
  const actual = new Map(rows.map(row => [String(row?.config_key || ''), String(row?.config_value || '')]));

  const mismatches = [];
  for (const [key, expected] of Object.entries(HASH_CONFIG)) {
    if (actual.get(key) !== expected) mismatches.push(`${key}=${actual.get(key) ?? '<missing>'} (expected ${expected})`);
  }
  if (mismatches.length) {
    throw new Error(`Cleaner removal hash configuration is incompatible: ${mismatches.join(', ')}`);
  }
  return true;
}

function removalCategory(unusable, undelivered) {
  if (unusable && undelivered) return 'Unusable_And_Undelivered';
  if (unusable) return 'Unusable_Only';
  if (undelivered) return 'Undelivered_Only';
  return '';
}

function parseCell(value) {
  const seen = new Set();
  const out = [];
  for (const token of String(value || '').split(';')) {
    const normalized = token.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function serializeCell(tokens) {
  return parseCell((tokens || []).join(';')).join(';');
}

function bucketColumn(bucket) {
  if (!Number.isInteger(bucket) || bucket < 0 || bucket >= 64) {
    throw new Error(`Invalid Cleaner removal hash bucket: ${bucket}`);
  }
  return `H${String(bucket).padStart(2, '0')}`;
}

async function executeStatements(db, statements) {
  if (!statements.length) return [];
  const results = [];
  for (const group of chunks(statements, BATCH_STATEMENT_LIMIT)) {
    if (typeof db.batch === 'function') {
      const out = await db.batch(group);
      results.push(...(Array.isArray(out) ? out : []));
    } else {
      results.push(...await Promise.all(group.map(statement => statement.all())));
    }
  }
  return results;
}

async function executeMutationStatements(db, statements) {
  if (!statements.length) return [];
  const results = [];
  for (const group of chunks(statements, BATCH_STATEMENT_LIMIT)) {
    if (typeof db.batch === 'function') {
      const out = await db.batch(group);
      results.push(...(Array.isArray(out) ? out : []));
    } else {
      results.push(...await Promise.all(group.map(statement => statement.run())));
    }
  }
  return results;
}

function changeCount(result) {
  return Number(result?.meta?.changes || result?.changes || 0);
}

function chunks(values, size) {
  const out = [];
  for (let index = 0; index < values.length; index += size) out.push(values.slice(index, index + size));
  return out;
}

function rowsOf(result) {
  return Array.isArray(result) ? result : (result?.results || []);
}

async function allRows(statement) {
  return rowsOf(await statement.all());
}
