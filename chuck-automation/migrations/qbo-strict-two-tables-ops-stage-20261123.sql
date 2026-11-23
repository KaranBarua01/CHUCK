-- Generic Meeting OPS staging is a JSON property of the Meeting Journey.
-- Its operator state, proposed changes and next action remain distinct from
-- the authoritative QBO master. No extra task or event table is created.
ALTER TABLE qbo_activity ADD COLUMN ops_stage_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(ops_stage_json));
