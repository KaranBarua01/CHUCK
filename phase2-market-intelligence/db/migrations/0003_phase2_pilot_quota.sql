-- Build 06A: proposed atomic pilot request-reservation schema.
-- Dedicated Phase 2 D1 only. NEVER apply to Phase 1 or live D1 without
-- a separate operator-approved deployment and measured cost review.
-- Creates NO sources, approved policies, permissions or collection jobs.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS chmi_pilot_request_global (
  day_utc TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
  CHECK(length(day_utc) = 10)
);

CREATE TABLE IF NOT EXISTS chmi_pilot_request_source (
  day_utc TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES chmi_sources(source_id),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 2),
  last_attempt_at TEXT,
  PRIMARY KEY(day_utc, source_id),
  FOREIGN KEY(day_utc) REFERENCES chmi_pilot_request_global(day_utc)
);

CREATE TABLE IF NOT EXISTS chmi_pilot_request_reservations (
  reservation_id TEXT PRIMARY KEY,
  day_utc TEXT NOT NULL REFERENCES chmi_pilot_request_global(day_utc),
  source_id TEXT NOT NULL REFERENCES chmi_sources(source_id),
  attempted_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('staging','reserved')),
  global_guard INTEGER NOT NULL CHECK(global_guard = 1),
  source_guard INTEGER CHECK(source_guard IS NULL OR source_guard = 1),
  clock_guard INTEGER CHECK(clock_guard IS NULL OR clock_guard = 1),
  CHECK(state = 'staging' OR (source_guard = 1 AND clock_guard = 1))
);
CREATE TABLE IF NOT EXISTS chmi_pilot_source_clock (
  source_id TEXT PRIMARY KEY REFERENCES chmi_sources(source_id),
  last_attempt_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chmi_pilot_request_reservations_day_source
  ON chmi_pilot_request_reservations(day_utc, source_id);
