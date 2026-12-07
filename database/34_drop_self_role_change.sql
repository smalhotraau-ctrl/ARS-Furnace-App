-- Migration: remove the DEV-ONLY "update your own role" permission.
--
-- Security fix (Dec 2026). users_update_own_role_dev_only (migration 09) let ANY logged-in user
-- change their own role, including to admin_owner, via the "DEV ONLY" switcher shown to every
-- user. The switcher is removed from the app in the same release. Role changes now happen only
-- through User Management (Plant Head proposes, Owner approves).
--
-- Unchanged: users can still read their own row; Owner can still revoke (users_revoke_admin_owner).
--
-- Apply after: 33_qa_view_cycle_log.sql

DROP POLICY IF EXISTS users_update_own_role_dev_only ON common.users;
