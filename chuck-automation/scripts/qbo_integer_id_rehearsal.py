"""Offline-only QBO key migration rehearsal. Never connect to production D1.

Read an existing local SQLite snapshot, create a separate copy, and convert
operational identifiers. Runtime/source classification and archive restore
compatibility must be validated separately before any production cutover.
"""
import argparse
from collections import Counter
from datetime import date, timedelta
from pathlib import Path
import re
import sqlite3

MAX_ID = 9007199254740991
TARGETS = {
    'qbo_records': 'id',
    'qbo_activity': 'response_id',
    'qbo_admin_archives': 'record_id',
    'qbo_admin_field_overrides': 'record_id',
    'pm_assignment_dm_outbox': 'response_id',
}
ALIAS = 'qbo_response_id_aliases'


def canonical_id(value):
    old = str(value)
    match = re.fullmatch(r'[oO]([1-9][0-9]*)', old)
    if match and 1 <= (n := int(match[1])) <= 1287:
        day = date(2025, 3, 1) + timedelta(days=(n - 1) // 99)
        return int(day.strftime('%y%m%d') + f'{1 + (n - 1) % 99:02d}'), 'O_SERIES'
    match = re.fullmatch(r'A([1-9][0-9]*)', old, re.I)
    if match and 1 <= (n := int(match[1])) <= 99:
        return 25031400 + n, 'A_SERIES'
    match = re.fullmatch(r'([0-9]{6})-([1-9][0-9]*)', old)
    if match and 1 <= (n := int(match[2])) <= 999:
        prefix = match[1]
        date(2000 + int(prefix[:2]), int(prefix[2:4]), int(prefix[4:6]))
        return int(prefix + f'{n:03d}'), 'CHUCK_DATED'
    if re.fullmatch(r'[0-9]+', old) and 1 <= int(old) <= MAX_ID:
        return int(old), 'NUMERIC_LEGACY'
    raise ValueError(f'Unsupported legacy ID: {old}')


def qi(name):
    return '"' + name.replace('"', '""') + '"'


def key_rows(db, table, col, mapping=None):
    cur = db.execute(f'SELECT * FROM {qi(table)}')
    i = [d[0] for d in cur.description].index(col)
    if mapping is None:
        return Counter(tuple(row) for row in cur)
    return Counter(tuple(row[:i]) + (mapping[str(row[i])][0],) + tuple(row[i+1:]) for row in cur)


def rehearse(db):
    if db.in_transaction:
        raise RuntimeError('A clean standalone SQLite snapshot is required')
    staged = bool(db.execute('SELECT 1 FROM sqlite_schema WHERE name=?', (ALIAS,)).fetchone())
    ids = [str(r[0]) for r in db.execute('SELECT id FROM qbo_records UNION SELECT record_id FROM qbo_admin_archives')]
    mapping = {old: canonical_id(old) for old in ids}
    if staged:
        reserved = {str(old): (new, kind) for old, new, kind in db.execute(f'SELECT legacy_response_id,response_id,legacy_kind FROM {ALIAS}')}
        for old, pair in reserved.items():
            if canonical_id(old) != pair or (old in mapping and mapping[old] != pair):
                raise ValueError('Staged identity differs from deterministic migration')
        mapping = {**reserved, **mapping}
    if len({v[0] for v in mapping.values()}) != len(mapping):
        raise ValueError('Canonical ID collision')
    # Require every operational reference to have a verified canonical owner.
    expected = {t: key_rows(db, t, c, mapping) for t, c in TARGETS.items()}
    audit = Counter(db.execute('SELECT * FROM qbo_admin_action_audit'))
    evidence = Counter(db.execute('SELECT * FROM qbo_legacy_identity_evidence_v1'))
    objects = db.execute("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND type IN ('view','trigger','index') ORDER BY rowid").fetchall()
    table_sql = {t: db.execute("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?", (t,)).fetchone()[0] for t in TARGETS}
    db.execute('PRAGMA foreign_keys=OFF')
    db.execute('BEGIN IMMEDIATE')
    try:
        if not staged:
            db.execute(f'CREATE TABLE {ALIAS}(legacy_response_id TEXT PRIMARY KEY NOT NULL,response_id INTEGER NOT NULL UNIQUE CHECK(response_id BETWEEN 1 AND {MAX_ID}),legacy_kind TEXT NOT NULL)')
        db.executemany(f'INSERT INTO {ALIAS} VALUES(?,?,?) ON CONFLICT(legacy_response_id) DO NOTHING', [(old, *v) for old, v in mapping.items()])
        for typ, name, _, _ in objects:
            if typ in ('trigger', 'view'):
                db.execute(f'DROP {typ.upper()} {qi(name)}')
        for table, col in TARGETS.items():
            tmp = '__rid_new_' + table
            ddl, n = re.subn(r'^CREATE\s+TABLE\s+' + re.escape(table) + r'(?=\s*\()', 'CREATE TABLE ' + qi(tmp), table_sql[table], count=1, flags=re.I)
            if n != 1:
                raise ValueError(f'Unexpected CREATE TABLE syntax: {table}')
            ddl, n = re.subn(r'(?<![\w])' + re.escape(col) + r'\s+TEXT\b', col + f' INTEGER CHECK(typeof({col})=\'integer\' AND {col} BETWEEN 1 AND {MAX_ID})', ddl, count=1, flags=re.I)
            if n != 1:
                raise ValueError(f'Expected a TEXT key: {table}.{col}')
            db.execute(ddl)
            cols = [r[1] for r in db.execute(f'PRAGMA table_info({qi(table)})')]
            names = ','.join(qi(c) for c in cols)
            projection = ','.join('m.response_id' if c == col else 's.' + qi(c) for c in cols)
            db.execute(f'INSERT INTO {qi(tmp)}({names}) SELECT {projection} FROM {qi(table)} s JOIN {ALIAS} m ON m.legacy_response_id=CAST(s.{qi(col)} AS TEXT)')
            db.execute(f'DROP TABLE {qi(table)}')
            db.execute(f'ALTER TABLE {qi(tmp)} RENAME TO {qi(table)}')
        for typ, _, owner, sql in objects:
            if typ in ('view', 'trigger') or (typ == 'index' and owner in TARGETS):
                db.execute(sql)
        for t, c in TARGETS.items():
            if key_rows(db, t, c) != expected[t]:
                raise RuntimeError(f'Row parity failed: {t}')
            if db.execute(f'SELECT COUNT(*) FROM {qi(t)} WHERE typeof({qi(c)})<>\'integer\'').fetchone()[0]:
                raise RuntimeError(f'Non-integer ID: {t}')
        if Counter(db.execute('SELECT * FROM qbo_admin_action_audit')) != audit or Counter(db.execute('SELECT * FROM qbo_legacy_identity_evidence_v1')) != evidence:
            raise RuntimeError('Historical evidence changed')
        # No permanent mapping table is needed: the namespace is deterministic.
        db.execute(f'DROP TABLE {ALIAS}')
        if db.execute('PRAGMA foreign_key_check').fetchone():
            raise RuntimeError('Foreign key check failed')
        if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
            raise RuntimeError('Integrity check failed')
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.execute('PRAGMA foreign_keys=ON')
    return {'mapped_ids': len(mapping), 'converted_tables': len(TARGETS), 'row_parity': True, 'historical_evidence_preserved': True, 'alias_table_removed': True}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('snapshot', type=Path)
    p.add_argument('output_copy', type=Path)
    args = p.parse_args()
    source, target = args.snapshot.resolve(), args.output_copy.resolve()
    if not source.is_file() or target.exists() or source == target:
        p.error('Source must exist and output must be a NEW, different local file')
    with sqlite3.connect(source.as_uri() + '?mode=ro', uri=True) as src, sqlite3.connect(target) as dst:
        src.backup(dst)
        print(rehearse(dst))
    print('Offline rehearsal only; do not import this file into production.')


if __name__ == '__main__':
    main()
