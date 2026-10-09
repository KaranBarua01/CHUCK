-- PART 2 DEVELOPMENT ONLY. Dedicated database: chph2-mi-db.
-- Do not run on Phase 1; do not apply to live D1 without separate approval.
-- Purely additive and repeatable. Creates no approved/active sources.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS chmi_source_review_policies (
  source_id TEXT PRIMARY KEY REFERENCES chmi_sources(source_id),
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','approved','rejected','revoked')),
  endpoint_url TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('rss','public_api','public_html')),
  terms_reference_url TEXT,
  robots_reference_url TEXT,
  rights_reference_url TEXT,
  terms_reviewed_at TEXT,
  robots_reviewed_at TEXT,
  rights_reviewed_at TEXT,
  rights_basis TEXT CHECK (rights_basis IN ('open_data_license','publisher_terms_allow','explicit_written_permission')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  review_expires_at TEXT,
  max_pages_per_day INTEGER NOT NULL DEFAULT 0
    CHECK (max_pages_per_day BETWEEN 0 AND 5),
  min_interval_seconds INTEGER NOT NULL DEFAULT 3600
    CHECK (min_interval_seconds >= 3600),
  max_response_bytes INTEGER NOT NULL DEFAULT 65536
    CHECK (max_response_bytes BETWEEN 1024 AND 262144),
  redirect_limit INTEGER NOT NULL DEFAULT 0 CHECK (redirect_limit = 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    review_status <> 'approved' OR (
      length(trim(coalesce(reviewed_by,''))) >= 3 AND
      reviewed_at IS NOT NULL AND review_expires_at IS NOT NULL AND
      terms_reference_url IS NOT NULL AND robots_reference_url IS NOT NULL AND
      rights_reference_url IS NOT NULL AND
      terms_reviewed_at IS NOT NULL AND robots_reviewed_at IS NOT NULL AND
      rights_reviewed_at IS NOT NULL AND rights_basis IS NOT NULL AND
      max_pages_per_day BETWEEN 1 AND 5
    )
  )
);

CREATE TABLE IF NOT EXISTS chmi_source_review_events (
  event_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES chmi_sources(source_id),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('drafted','approved','rejected','revoked')),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_chmi_review_events_source
  ON chmi_source_review_events(source_id, created_at);
