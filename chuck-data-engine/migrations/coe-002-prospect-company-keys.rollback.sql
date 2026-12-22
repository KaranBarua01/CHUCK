-- Rollback for coe-002-prospect-company-keys.sql. First promote a chuck-data-engine version that does
-- not read or write name_key/root_domain (v195 95cc47b2 or earlier). The columns only hold values
-- derived from domain and display_name, so nothing is lost by dropping them.
DROP INDEX IF EXISTS Prospect_Company_DB_root_domain;
DROP INDEX IF EXISTS Prospect_Company_DB_name_key;
ALTER TABLE Prospect_Company_DB DROP COLUMN root_domain;
ALTER TABLE Prospect_Company_DB DROP COLUMN name_key;
