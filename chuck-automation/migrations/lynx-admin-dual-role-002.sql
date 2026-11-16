-- D1 migration: one operational role in org_people plus at most one
-- effective administrative role (NONE|ADMIN|SUPER_ADMIN) from current grants.
-- The grants remain authoritative; this table serializes role transitions.
-- Apply AFTER LYNX full-grant migrations 004/005/006 and CHUCK audit 001.
CREATE TABLE IF NOT EXISTS lynx_admin_role_versions (
 member_id TEXT PRIMARY KEY NOT NULL,
 updated_at_utc TEXT NOT NULL,
 updated_by_member_id TEXT NOT NULL,
 request_id TEXT NOT NULL UNIQUE,
 FOREIGN KEY(member_id) REFERENCES org_people(member_id)
);
CREATE INDEX IF NOT EXISTS idx_lynx_admin_role_versions_at
 ON lynx_admin_role_versions(updated_at_utc);
