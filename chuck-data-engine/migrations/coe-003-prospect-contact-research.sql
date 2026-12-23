-- coecleanerdb (Karan, 23 Dec 2026, 5:19 PM IST): the one approved table for COE Workstation V2.
-- Prospect contact-list register, shaped like Prospect_Company_research. Contacts stay in each
-- list's private R2 JSON (coe/cleaner/lynx-contact-lists/<list_id>.json); there is no membership
-- table. Applied only through scripts/one-off/prospect-contact-lists-20261223.mjs; rollback in
-- coe-003-prospect-contact-research.rollback.sql.
CREATE TABLE IF NOT EXISTS Prospect_Contact_research (
  list_id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_name TEXT NOT NULL,
  client_id INTEGER NOT NULL,
  campaign_id TEXT,
  delivery_id TEXT,
  prospected_by_user_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','cleaned','submitted','archived')),
  contact_count INTEGER NOT NULL DEFAULT 0,
  company_count INTEGER NOT NULL DEFAULT 0,
  source_company_list_ids TEXT NOT NULL DEFAULT '',
  company_ids TEXT NOT NULL DEFAULT '',
  r2_key TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  cleaned_workbook_id INTEGER,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS Prospect_Contact_research_client ON Prospect_Contact_research(client_id, updated_at_utc);
CREATE INDEX IF NOT EXISTS Prospect_Contact_research_campaign ON Prospect_Contact_research(campaign_id);
CREATE INDEX IF NOT EXISTS Prospect_Contact_research_delivery ON Prospect_Contact_research(delivery_id);
CREATE INDEX IF NOT EXISTS Prospect_Contact_research_prospected_by ON Prospect_Contact_research(prospected_by_user_id);
CREATE INDEX IF NOT EXISTS Prospect_Contact_research_status ON Prospect_Contact_research(status);
