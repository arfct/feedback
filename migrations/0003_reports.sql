-- Version 2 reports: every report is stored, whatever its destinations.
-- See docs/plans/2026-12-19-platform.md, "Store". src/store.ts is the only module that
-- touches these tables. Times here are milliseconds since the epoch (the 0001 tables
-- keep ISO 8601 strings).

CREATE TABLE reports (
  id TEXT PRIMARY KEY,                 -- the envelope id
  owner TEXT NOT NULL, product TEXT NOT NULL,
  number INTEGER NOT NULL,             -- per product, from the existing counters table
  status TEXT NOT NULL DEFAULT 'new',
  kind TEXT NOT NULL DEFAULT 'other',
  title TEXT NOT NULL,
  envelope TEXT NOT NULL,              -- JSON as validated
  content_hash TEXT NOT NULL,          -- sha256 of the envelope and attachment hashes, for id_conflict
  reporter_login TEXT,                 -- from the token, never from the envelope
  status_token_hash TEXT NOT NULL,
  iteration TEXT, sha TEXT, route TEXT, target_key TEXT,  -- copied out for queries and find_similar
  duplicate_of TEXT,
  claimed_by TEXT, claim_expires_at INTEGER,
  fixed_in TEXT,                       -- iteration name
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX reports_product_status ON reports (owner, product, status, created_at);
CREATE INDEX reports_similar ON reports (owner, product, route, target_key);
CREATE TABLE report_attachments (
  report_id TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, media_type TEXT NOT NULL,
  bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, r2_key TEXT, deleted_at INTEGER,
  PRIMARY KEY (report_id, id)
);
CREATE TABLE report_events (             -- the thread
  id INTEGER PRIMARY KEY AUTOINCREMENT, report_id TEXT NOT NULL, at INTEGER NOT NULL,
  actor TEXT NOT NULL, actor_kind TEXT NOT NULL,   -- person | agent | reporter | relay
  type TEXT NOT NULL,                  -- reply | link | status | claim | release | verdict | delivery
  body TEXT NOT NULL                   -- JSON
);
CREATE TABLE deliveries (
  report_id TEXT NOT NULL, adapter TEXT NOT NULL, position INTEGER NOT NULL,
  state TEXT NOT NULL,                 -- pending | delivered | failed
  attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER, url TEXT, external_id TEXT, error TEXT,
  PRIMARY KEY (report_id, adapter, position)
);
CREATE TABLE keys (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, product TEXT NOT NULL, kind TEXT NOT NULL,  -- pub | sec
  hash TEXT NOT NULL UNIQUE, app_ids TEXT, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, revoked_at INTEGER
);

-- Lookups the plan's columns need but the plan's DDL leaves implicit.
CREATE INDEX report_events_report ON report_events (report_id, id);
CREATE INDEX deliveries_due ON deliveries (state, next_attempt_at);
CREATE INDEX keys_product ON keys (owner, product);

-- The one-time copy of inbox entries into reports, so an inbox entry and a report are the
-- same row. The owner is not known in SQL (it is the repo owner in the product's
-- configuration), so copied rows carry an empty owner and src/store.ts fills it in the
-- first time it reads the product. The status token of a copied row is a random hash
-- nobody holds. The inbox's 'accepted' becomes 'triaged'.
INSERT INTO reports (id, owner, product, number, status, kind, title, envelope, content_hash,
                     reporter_login, status_token_hash, duplicate_of, created_at, updated_at)
  SELECT
    e.id, '', e.product, e.seq,
    CASE e.status WHEN 'accepted' THEN 'triaged' ELSE e.status END,
    'other',
    COALESCE(NULLIF(substr(trim(e.message), 1, 80), ''), 'Feedback from ' || e.product),
    json_object(
      'schema', 'feedback.report/2', 'id', e.id, 'product', e.product,
      'createdAt', e.created_at, 'kind', 'other', 'message', e.message,
      'client', json_object('name', 'feedback-v1', 'version', '1', 'kind', 'widget')
    ),
    lower(hex(randomblob(32))),
    e.sender,
    lower(hex(randomblob(32))),
    e.duplicate_of,
    CAST(strftime('%s', e.created_at) AS INTEGER) * 1000,
    CAST(strftime('%s', COALESCE(e.decided_at, e.created_at)) AS INTEGER) * 1000
  FROM entries e;

INSERT INTO report_attachments (report_id, id, type, media_type, bytes, sha256, r2_key, deleted_at)
  SELECT i.entry_id, 'shot-' || (i.idx + 1), 'screenshot', i.type, 0, COALESCE(i.sha256, ''), i.key,
         CASE WHEN i.key IS NULL THEN CAST(strftime('%s', 'now') AS INTEGER) * 1000 END
  FROM entry_images i;

INSERT INTO deliveries (report_id, adapter, position, state, attempts, url, external_id)
  SELECT e.id, 'inbox', 0, 'delivered', 1, e.issue_url, CAST(e.issue_number AS TEXT)
  FROM entries e;
