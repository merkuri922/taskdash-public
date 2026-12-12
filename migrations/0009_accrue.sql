-- Amounts that add up until paid, e.g. a $5 weekly allowance (public/lib/accrue.js). Run once.
ALTER TABLE tasks ADD COLUMN accrue REAL;
ALTER TABLE tasks ADD COLUMN paid_part REAL;
