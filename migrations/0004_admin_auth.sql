-- Add forced password rotation flag for administrator accounts.
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
