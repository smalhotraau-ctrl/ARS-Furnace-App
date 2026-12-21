-- Migration: the Owner creates logins directly (owner decision, Dec 2026).
--
-- The app records an Owner's "create login" as a request and approves it in the same step (the
-- create-furnace-user function then makes the login and shows the PIN once), so the Users history
-- keeps one row per login as before. This only adds the right for the Owner to record that
-- request; Plant Head proposals and Owner approvals are unchanged. Nothing is deleted.

DROP POLICY IF EXISTS user_change_requests_insert_owner_create ON common.user_change_requests;
CREATE POLICY user_change_requests_insert_owner_create ON common.user_change_requests FOR INSERT TO authenticated
  WITH CHECK (
    furnace.has_role(ARRAY['admin_owner'])
    AND requested_by = auth.uid()
    AND status = 'pending'
    AND action = 'create'
  );
