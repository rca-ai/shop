-- One-time bootstrap for the store administrator.
-- The password is temporary and must be changed immediately after first login.
-- This migration creates the account only when no admin account exists.
INSERT INTO users (id, email, password_hash, name, role, must_change_password)
SELECT
  'shop-admin-initial-20261227',
  'guidrthai@gmail.com',
  'pbkdf2$310000$XwKIqNwVISMkSsjAzulLyQ$87kR8TMbW8OgUVA1e5idSo_Lqt7F1Mx4Qxc98zAXrQo',
  'Store Administrator',
  'admin',
  1
WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin');
