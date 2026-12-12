-- One time only, for the production database (created before migrations were tracked):
--   wrangler d1 execute taskdash --remote --file=scripts/adopt-migrations.sql
-- It records the migrations that were already run by hand, so `wrangler d1 migrations apply`
-- (the Deploy workflow) only runs newer ones. Safe to run again: it changes nothing the second time.
-- Same for an old local database: use --local instead of --remote.
CREATE TABLE IF NOT EXISTS d1_migrations(
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);
INSERT OR IGNORE INTO d1_migrations (name) VALUES
  ('0001_push.sql'),
  ('0002_windows.sql'),
  ('0003_blocked_by.sql'),
  ('0004_critters.sql'),
  ('0005_leftovers.sql'),
  ('0006_routines.sql'),
  ('0007_show_early.sql');
