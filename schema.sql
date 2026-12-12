-- Dates are local 'YYYY-MM-DD' in the configured TZ; remind_at is local 'YYYY-MM-DDTHH:MM'.
-- created_at / updated_at / done_at are UTC ISO timestamps.
CREATE TABLE IF NOT EXISTS tasks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT    NOT NULL,
  notes         TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'active',   -- inbox | active | done | archived
  tags          TEXT    NOT NULL DEFAULT '[]',       -- JSON array
  importance    INTEGER NOT NULL DEFAULT 0,          -- 2 most important, 1 important, 0 normal, -1 want
  minutes       INTEGER,
  repeat        TEXT    NOT NULL DEFAULT 'none',     -- none | fixed | flex
  every_n       INTEGER,                             -- fixed
  every_unit    TEXT,                                -- fixed: day | week | month | year
  on_days       TEXT,                                -- fixed: weekday set, digits 0-6 (Sun=0), e.g. '01234'
  window_start  TEXT,                                -- fixed: 'HH:MM' local; only doable from here...
  window_end    TEXT,                                -- ...until here (<= start = past midnight), then it lapses
  ideal_days    INTEGER,                             -- flex
  max_days      INTEGER,                             -- flex
  last_done     TEXT,
  show_from     TEXT,
  due_on        TEXT,
  deadline      TEXT,
  remind_at     TEXT,
  reminded      TEXT,                                -- the remind_at value last pushed (internal)
  snooze_until  TEXT,
  blocked_by    TEXT,                                -- JSON array of task ids; hidden while any of them is still open
  routine_id    INTEGER,                             -- shown in this routine's checklist instead of on its own
  routine_pos   INTEGER,                             -- order within the routine
  carry         TEXT,                                -- routine item not done when its window ends: lapse | roll | keep
  check_at      TEXT,                                -- routine item: 'HH:MM' push if still open then
  show_early    INTEGER NOT NULL DEFAULT 0,          -- routine item: also on its own on its due day until the routine opens
  done_in       INTEGER,                             -- routine item: the later routine it was last ticked in (internal)
  accrue        REAL,                                -- fixed: amount owed per occurrence, adds up until paid (e.g. allowance)
  paid_part     REAL,                                -- part already given toward what's owed (reset when completed)
  months        TEXT,                                -- only in these months, e.g. '1,2,3,4,10,11,12' (null = all year)
  created_at    TEXT    NOT NULL,
  updated_at    TEXT    NOT NULL,
  done_at       TEXT
);
CREATE INDEX IF NOT EXISTS tasks_status ON tasks(status);

-- Routines: checklists shown together during a time window (README "Routines").
CREATE TABLE IF NOT EXISTS routines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  emoji         TEXT    NOT NULL DEFAULT '',
  window_start  TEXT    NOT NULL,                    -- 'HH:MM' local, same day as window_end
  window_end    TEXT    NOT NULL,
  rolls_into    INTEGER,                             -- routine that takes over items still open at window_end
  notes         TEXT    NOT NULL DEFAULT '',         -- shown under the checklist (e.g. "Left at the office")
  sort          INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL,
  updated_at    TEXT    NOT NULL
);

-- One row per check-off. prev_state lets the app undo a completion.
CREATE TABLE IF NOT EXISTS completions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id     INTEGER NOT NULL,
  done_on     TEXT    NOT NULL,
  done_at     TEXT    NOT NULL,
  note        TEXT    NOT NULL DEFAULT '',
  prev_state  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS completions_task ON completions(task_id);

-- Devices that get reminder notifications (Web Push). key_fp ties each one to the current access token.
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint    TEXT PRIMARY KEY,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  label       TEXT NOT NULL DEFAULT '',
  key_fp      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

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
  at             TEXT    NOT NULL,
  source         TEXT                                -- XP not from a completion, e.g. 'leftover:3:add'
);
CREATE INDEX IF NOT EXISTS xp_log_critter ON xp_log(critter_id);
CREATE INDEX IF NOT EXISTS xp_log_completion ON xp_log(completion_id);

-- Leftovers in the fridge (public/leftovers-help.html).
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

-- Small shared state, e.g. which day the lunch / dinner card was last dismissed or answered.
CREATE TABLE IF NOT EXISTS kv (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

-- Which migrations/ files this database already has (wrangler `d1 migrations apply` reads this table).
-- A fresh database gets every column above, so all migrations count as applied. When you add
-- migrations/NNNN_*.sql, add its file name here too.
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
  ('0007_show_early.sql'),
  ('0008_done_in.sql'),
  ('0009_accrue.sql'),
  ('0010_ask_partner.sql');
