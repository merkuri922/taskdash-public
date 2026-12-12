-- Routines: checklists shown together during a time window (README "Routines"). New databases get these from schema.sql.
CREATE TABLE IF NOT EXISTS routines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  emoji         TEXT    NOT NULL DEFAULT '',
  window_start  TEXT    NOT NULL,
  window_end    TEXT    NOT NULL,
  rolls_into    INTEGER,
  notes         TEXT    NOT NULL DEFAULT '',
  sort          INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL,
  updated_at    TEXT    NOT NULL
);
ALTER TABLE tasks ADD COLUMN routine_id INTEGER;
ALTER TABLE tasks ADD COLUMN routine_pos INTEGER;
ALTER TABLE tasks ADD COLUMN carry TEXT;
ALTER TABLE tasks ADD COLUMN check_at TEXT;
ALTER TABLE tasks ADD COLUMN months TEXT;
