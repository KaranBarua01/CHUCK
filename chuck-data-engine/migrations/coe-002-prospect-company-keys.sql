-- coecleanerdb (decided 22 Dec 2026, 8:08 PM IST): additive keys on Prospect_Company_DB, worked
-- out once per row (nothing is merged on them). Applied and backfilled only through
-- scripts/one-off/prospect-company-keys-20261222.mjs; rollback in coe-002-prospect-company-keys.rollback.sql.
-- domain_hash is unchanged (links to COE_MASTER and the Domain Engine).
ALTER TABLE Prospect_Company_DB ADD COLUMN name_key TEXT;
ALTER TABLE Prospect_Company_DB ADD COLUMN root_domain TEXT;
CREATE INDEX IF NOT EXISTS Prospect_Company_DB_name_key ON Prospect_Company_DB(name_key);
CREATE INDEX IF NOT EXISTS Prospect_Company_DB_root_domain ON Prospect_Company_DB(root_domain);
