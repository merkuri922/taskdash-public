-- Routine items that also show on their own until their routine opens (README "Routines"). Run once.
ALTER TABLE tasks ADD COLUMN show_early INTEGER NOT NULL DEFAULT 0;
