-- Iterations: named builds of a product (a preview deployment, a TestFlight build, an APK).
-- See "Iterations" in docs/plans/2026-12-19-platform.md. Reports carry the name in
-- context.app.iteration (copied to reports.iteration) and a fixed report names the
-- iteration that fixed it in reports.fixed_in. Times are Unix milliseconds, as in 0003.

CREATE TABLE iterations (
  owner TEXT NOT NULL, product TEXT NOT NULL, name TEXT NOT NULL,
  sha TEXT, branch TEXT, channel TEXT, preview_url TEXT, notes TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner, product, name)
);

CREATE INDEX iterations_newest ON iterations (owner, product, created_at);
