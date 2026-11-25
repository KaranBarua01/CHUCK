-- Explicit, revocable Insights-only access overlay. No employee role changes.
CREATE TABLE IF NOT EXISTS lynx_insights_access_overrides (
 public_id TEXT PRIMARY KEY NOT NULL REFERENCES lynx_otp_identities(public_id),
 member_id TEXT NOT NULL UNIQUE REFERENCES org_people(member_id),
 scope TEXT NOT NULL CHECK(scope IN ('DEFAULT','NONE','ALL','CLUSTER')),
 atl_member_id TEXT REFERENCES org_people(member_id),
 updated_at_utc TEXT NOT NULL,
 updated_by_member_id TEXT NOT NULL,
 request_id TEXT NOT NULL UNIQUE,
 CHECK((scope='CLUSTER' AND atl_member_id IS NOT NULL) OR (scope<>'CLUSTER' AND atl_member_id IS NULL))
);
