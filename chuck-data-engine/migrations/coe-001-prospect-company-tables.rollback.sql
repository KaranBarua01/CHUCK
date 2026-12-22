-- Rollback for coe-001-prospect-company-tables.sql. Order matters:
-- 1. Promote a chuck-data-engine version from before saved sheets (v193 19f36e08) and a lynx
--    version without the Sheets list, so nothing reads or writes these tables.
-- 2. Export both tables first; company IDs already shown or exported on sheets lose their meaning
--    once dropped:  SELECT * FROM Prospect_Company_DB;  SELECT * FROM Prospect_Company_research;
-- 3. Sheet contents in R2 (coe/cleaner/lynx-sheets/) are left in place; nothing in R2 is deleted.
-- company_commodity_dictionary in chuck-intel-db is never touched by the migration or this rollback.
DROP INDEX IF EXISTS Prospect_Company_research_status;
DROP INDEX IF EXISTS Prospect_Company_research_prospected_by;
DROP INDEX IF EXISTS Prospect_Company_research_campaign;
DROP INDEX IF EXISTS Prospect_Company_research_client;
DROP TABLE IF EXISTS Prospect_Company_research;
DROP INDEX IF EXISTS Prospect_Company_DB_commodity_dictionary_id;
DROP INDEX IF EXISTS Prospect_Company_DB_domain_hash;
DROP INDEX IF EXISTS Prospect_Company_DB_domain;
DROP TABLE IF EXISTS Prospect_Company_DB;
