-- Rollback for coe-003-prospect-contact-research.sql. First promote a lynx version without
-- Research lists / contact lists and a chuck-data-engine version without the contact-list routes
-- (or leave the routes: they answer 503 "not ready" when the table is missing). Export the table
-- first: SELECT * FROM Prospect_Contact_research. The R2 list files under
-- coe/cleaner/lynx-contact-lists/ are left in place; the original company sheets were never changed.
DROP INDEX IF EXISTS Prospect_Contact_research_status;
DROP INDEX IF EXISTS Prospect_Contact_research_prospected_by;
DROP INDEX IF EXISTS Prospect_Contact_research_delivery;
DROP INDEX IF EXISTS Prospect_Contact_research_campaign;
DROP INDEX IF EXISTS Prospect_Contact_research_client;
DROP TABLE IF EXISTS Prospect_Contact_research;
