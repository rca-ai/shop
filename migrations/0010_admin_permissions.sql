-- Keep existing administrators fully privileged; new staff accounts receive selected scopes.
ALTER TABLE users ADD COLUMN admin_permissions_json TEXT NOT NULL DEFAULT '["all"]';
