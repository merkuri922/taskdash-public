-- For databases created before push reminders. New databases get this from schema.sql.
ALTER TABLE tasks ADD COLUMN reminded TEXT;
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint    TEXT PRIMARY KEY,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  label       TEXT NOT NULL DEFAULT '',
  key_fp      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
