-- Reports with up to five screenshots: one row per screenshot of an inbox entry.
-- See docs/plans/2026-12-07-multi-screenshot-reports.md.
--
-- idx is the screenshot's 0-based position in the report. key is the R2 object
-- (<product>/<yyyy-mm-dd>/<entry id>-<idx>.<png|jpg>), NULL once the retention sweep
-- deleted it; the row stays so the entry still says it had a screenshot.
-- The image_* columns on entries stay, unread from here on: D1 migrations can't drop
-- columns without rebuilding the table.

CREATE TABLE entry_images (
  entry_id TEXT NOT NULL,
  idx INTEGER NOT NULL CHECK (idx >= 0),
  key TEXT,
  type TEXT NOT NULL,
  sha256 TEXT,
  PRIMARY KEY (entry_id, idx)
);

CREATE INDEX entry_images_stored ON entry_images (entry_id) WHERE key IS NOT NULL;

-- Every screenshot an entry stored under 0001 becomes its screenshot 0, including one the
-- sweep already deleted (image_key NULL, image_sha256 kept).
INSERT INTO entry_images (entry_id, idx, key, type, sha256)
  SELECT id, 0, image_key, COALESCE(image_type, 'image/png'), image_sha256
  FROM entries
  WHERE image_sha256 IS NOT NULL OR image_key IS NOT NULL;
