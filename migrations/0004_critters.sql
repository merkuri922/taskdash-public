-- Critter rewards: the critters the owner raises, and the XP each completed task gave.
CREATE TABLE IF NOT EXISTS critters (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  species       TEXT    NOT NULL,
  variant       TEXT    NOT NULL DEFAULT 'normal',   -- normal | rare (different colors)
  name          TEXT    NOT NULL DEFAULT '',
  born_at       TEXT    NOT NULL,                    -- the egg arrived (UTC ISO)
  hatched_on    TEXT,                                -- local date it reached level 1
  graduated_on  TEXT                                 -- local date it grew up and left; null = the current one
);
-- One row per reward. Kept when a task is deleted; removed by undo (unless the critter has already left).
CREATE TABLE IF NOT EXISTS xp_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  critter_id     INTEGER NOT NULL,
  completion_id  INTEGER,
  task_title     TEXT    NOT NULL DEFAULT '',
  xp             INTEGER NOT NULL,
  why            TEXT    NOT NULL DEFAULT '',
  at             TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS xp_log_critter ON xp_log(critter_id);
CREATE INDEX IF NOT EXISTS xp_log_completion ON xp_log(completion_id);
