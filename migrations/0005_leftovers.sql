-- Leftovers in the fridge (public/leftovers-help.html), small shared state for the meal cards,
-- and a source for XP that doesn't come from a task completion (adding / clearing leftovers).
CREATE TABLE IF NOT EXISTS leftovers (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT    NOT NULL,
  made_on          TEXT    NOT NULL,                -- local date it was made (or put in the fridge)
  status           TEXT    NOT NULL DEFAULT 'in',   -- in | gone
  gone_on          TEXT,
  task_id          INTEGER,                         -- its "Throw out ..." task, made once it's 8 days old
  gone_completion  INTEGER,                         -- completion of that task that cleared it (undo goes through it)
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS leftovers_status ON leftovers(status);

CREATE TABLE IF NOT EXISTS kv (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

ALTER TABLE xp_log ADD COLUMN source TEXT;
