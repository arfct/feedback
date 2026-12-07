-- The inbox destination: reports kept in Cloudflare until a triager accepts them.
-- See docs/plans/2026-12-07-inbox.md. Times are ISO 8601 UTC strings.

CREATE TABLE entries (
  id TEXT PRIMARY KEY,
  product TEXT NOT NULL,
  seq INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'declined', 'duplicate')),
  message TEXT NOT NULL,
  pins TEXT NOT NULL DEFAULT '[]',
  meta TEXT NOT NULL DEFAULT '{}',
  sender TEXT,
  origin TEXT,
  image_key TEXT,
  image_type TEXT,
  image_sha256 TEXT,
  issue_url TEXT,
  issue_number INTEGER,
  decided_by TEXT,
  decided_at TEXT,
  note TEXT,
  -- The entry a duplicate points at, in the same product.
  duplicate_of TEXT,
  UNIQUE (product, seq)
);

CREATE INDEX entries_product_status ON entries (product, status, seq);
CREATE INDEX entries_sweep ON entries (status, decided_at) WHERE image_key IS NOT NULL;

CREATE TABLE counters (
  product TEXT PRIMARY KEY,
  next_seq INTEGER NOT NULL
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id TEXT NOT NULL,
  at TEXT NOT NULL,
  actor TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('created', 'accepted', 'declined', 'duplicate', 'reopened', 'image_deleted')),
  detail TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX events_entry ON events (entry_id, at);
