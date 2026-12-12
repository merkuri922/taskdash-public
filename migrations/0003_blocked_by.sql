-- Task dependencies. New databases get this from schema.sql.
ALTER TABLE tasks ADD COLUMN blocked_by TEXT;
