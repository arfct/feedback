-- Shared sign-in: one GitHub sign-in per browser and organization, held by the relay.
-- src/session.ts is the only module that touches these tables. Times are milliseconds.
-- See docs/plans/2026-12-25-one-line-embed.md.

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,        -- sha256 of the cookie's secret
  owner TEXT NOT NULL,        -- the organization whose products share this sign-in
  login TEXT NOT NULL,
  token TEXT NOT NULL,        -- the GitHub token, AES-GCM encrypted
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions (expires_at);

-- What a product's page holds instead of the GitHub token: good for that product only.
CREATE TABLE session_grants (
  hash TEXT PRIMARY KEY,      -- sha256 of the grant
  session_id TEXT NOT NULL,
  product TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX session_grants_session ON session_grants (session_id);
