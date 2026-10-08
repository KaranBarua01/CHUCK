-- Dedicated database chph2-mi-db only. NEVER apply to a Phase 1 D1 database.
-- Part 1 schema. No source approvals, remote fetches, or AI calls are seeded.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS chmi_sources (
  source_id TEXT PRIMARY KEY,
  organization TEXT NOT NULL,
  hostname TEXT NOT NULL,
  source_class TEXT NOT NULL,
  allowed_methods_json TEXT NOT NULL DEFAULT '[]',
  seed_url TEXT,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  review_status TEXT NOT NULL DEFAULT 'pending',
  approved_by TEXT,
  reviewed_at TEXT,
  crawl_min_interval_s INTEGER NOT NULL DEFAULT 3600,
  max_pages_per_day INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS chmi_jobs (
  job_id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  question TEXT NOT NULL,
  market TEXT NOT NULL,
  region TEXT NOT NULL,
  request_json TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'planned'
    CHECK (state IN ('planned','collecting','ready_for_analysis','review_required',
                    'approved','rejected','cancelled','failed')),
  cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_chmi_jobs_state ON chmi_jobs(state, created_at);
CREATE TABLE IF NOT EXISTS chmi_documents (
  document_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES chmi_sources(source_id),
  canonical_url TEXT NOT NULL,
  url_hash TEXT NOT NULL,
  title TEXT,
  published_at TEXT,
  captured_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'discovered',
  content_hash TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE(source_id, url_hash)
);
CREATE INDEX IF NOT EXISTS idx_chmi_documents_published ON chmi_documents(published_at);
CREATE TABLE IF NOT EXISTS chmi_evidence (
  evidence_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES chmi_jobs(job_id),
  document_id TEXT NOT NULL REFERENCES chmi_documents(document_id),
  summary TEXT NOT NULL,
  brief_excerpt TEXT,
  claim_type TEXT NOT NULL,
  certainty TEXT NOT NULL DEFAULT 'unverified',
  captured_at TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_chmi_evidence_job ON chmi_evidence(job_id);
CREATE TABLE IF NOT EXISTS chmi_observations (
  observation_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES chmi_jobs(job_id),
  signal_type TEXT NOT NULL,
  direction TEXT NOT NULL,
  region TEXT NOT NULL,
  time_start TEXT,
  time_end TEXT,
  taxonomy_version TEXT NOT NULL,
  inference_notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS chmi_observation_evidence (
  observation_id TEXT NOT NULL REFERENCES chmi_observations(observation_id),
  evidence_id TEXT NOT NULL REFERENCES chmi_evidence(evidence_id),
  PRIMARY KEY(observation_id, evidence_id)
);
CREATE TABLE IF NOT EXISTS chmi_audit (
  event_id TEXT PRIMARY KEY,
  job_id TEXT REFERENCES chmi_jobs(job_id),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_chmi_audit_job ON chmi_audit(job_id, created_at);
CREATE TABLE IF NOT EXISTS chmi_budget_daily (
  day_utc TEXT NOT NULL,
  operation TEXT NOT NULL,
  attempted_count INTEGER NOT NULL DEFAULT 0 CHECK(attempted_count >= 0),
  allowed_count INTEGER NOT NULL DEFAULT 0 CHECK(allowed_count >= 0),
  estimated_units INTEGER NOT NULL DEFAULT 0 CHECK(estimated_units >= 0),
  PRIMARY KEY(day_utc, operation)
);
