-- Window tasks and weekday sets. New databases get these from schema.sql.
ALTER TABLE tasks ADD COLUMN on_days TEXT;
ALTER TABLE tasks ADD COLUMN window_start TEXT;
ALTER TABLE tasks ADD COLUMN window_end TEXT;
