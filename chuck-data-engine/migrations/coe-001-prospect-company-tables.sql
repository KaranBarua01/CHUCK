-- coecleanerdb (Karan, 22 Dec 2026). Applied only through
-- scripts/one-off/prospect-company-db-20261222.mjs; rollback in coe-001-prospect-company-tables.rollback.sql.
-- Prospect_Company_DB: one short numeric company ID per normalized website.
-- Prospect_Company_research: the saved company sheet register; row contents stay in the private
-- `coe` R2 bucket at cleaner/lynx-sheets/<sheet_id>.json.
CREATE TABLE IF NOT EXISTS Prospect_Company_DB (
  company_id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  domain_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  created_by_user_id INTEGER,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  source TEXT NOT NULL DEFAULT 'LYNX_SHEET',
  commodity_dictionary_id INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS Prospect_Company_DB_domain ON Prospect_Company_DB(domain);
CREATE UNIQUE INDEX IF NOT EXISTS Prospect_Company_DB_domain_hash ON Prospect_Company_DB(domain_hash);
CREATE INDEX IF NOT EXISTS Prospect_Company_DB_commodity_dictionary_id ON Prospect_Company_DB(commodity_dictionary_id);
CREATE TABLE IF NOT EXISTS Prospect_Company_research (
  sheet_id INTEGER PRIMARY KEY AUTOINCREMENT,
  sheet_name TEXT NOT NULL,
  client_id INTEGER NOT NULL,
  campaign_id TEXT,
  company_ids TEXT NOT NULL DEFAULT '',
  company_count INTEGER NOT NULL DEFAULT 0,
  prospected_by_user_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','contacts_found','cleaned','archived')),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  cleaned_workbook_id INTEGER
);
CREATE INDEX IF NOT EXISTS Prospect_Company_research_client ON Prospect_Company_research(client_id, updated_at_utc);
CREATE INDEX IF NOT EXISTS Prospect_Company_research_campaign ON Prospect_Company_research(campaign_id);
CREATE INDEX IF NOT EXISTS Prospect_Company_research_prospected_by ON Prospect_Company_research(prospected_by_user_id);
CREATE INDEX IF NOT EXISTS Prospect_Company_research_status ON Prospect_Company_research(status);
