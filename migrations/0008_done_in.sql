-- Routine items ticked after rolling into a later routine stay ticked there (README "Routines"). Run once.
ALTER TABLE tasks ADD COLUMN done_in INTEGER;
