-- Additive stage: the TEXT workbook_id remains the queue/idempotency key.
-- Canonical integer IDs are allocated only for verified clients.
ALTER TABLE coe_workbooks ADD COLUMN canonical_workbook_id INTEGER
 CHECK(canonical_workbook_id IS NULL OR (typeof(canonical_workbook_id)='integer' AND canonical_workbook_id BETWEEN 1000000001 AND 9007199254740991 AND canonical_workbook_id%1000 BETWEEN 1 AND 999));
ALTER TABLE coe_workbooks ADD COLUMN content_fingerprint TEXT
 CHECK(content_fingerprint IS NULL OR (length(content_fingerprint)=64 AND content_fingerprint NOT GLOB '*[^0-9a-f]*'));
CREATE UNIQUE INDEX idx_coe_workbooks_canonical_id ON coe_workbooks(canonical_workbook_id) WHERE canonical_workbook_id IS NOT NULL;
CREATE INDEX idx_coe_workbooks_fingerprint ON coe_workbooks(content_fingerprint) WHERE content_fingerprint IS NOT NULL;
CREATE TRIGGER trg_coe_workbooks_canonical_id_no_update
 BEFORE UPDATE OF canonical_workbook_id ON coe_workbooks
 WHEN OLD.canonical_workbook_id IS NOT NULL AND NEW.canonical_workbook_id IS NOT OLD.canonical_workbook_id
 BEGIN SELECT RAISE(ABORT,'Canonical workbook ID is immutable'); END;
CREATE TRIGGER trg_coe_workbooks_canonical_id_no_delete
 BEFORE DELETE ON coe_workbooks WHEN OLD.canonical_workbook_id IS NOT NULL
 BEGIN SELECT RAISE(ABORT,'Allocated workbook ID cannot be reused'); END;
CREATE TRIGGER trg_coe_workbooks_fingerprint_no_update
 BEFORE UPDATE OF content_fingerprint ON coe_workbooks
 WHEN OLD.content_fingerprint IS NOT NULL AND NEW.content_fingerprint IS NOT OLD.content_fingerprint
 BEGIN SELECT RAISE(ABORT,'Workbook content fingerprint is immutable'); END;
