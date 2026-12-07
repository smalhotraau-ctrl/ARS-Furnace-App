-- Migration: role switching for testing — Owner's own login only, enforced by the database.
--
-- The old "DEV ONLY" switcher (removed in 34) let ANY logged-in user make themselves Owner.
-- This version:
--   * adds common.users.can_switch_role (default false), set to true ONLY for 'sarthak';
--   * changes role only through common.switch_my_role(), which refuses unless the caller's own
--     row has can_switch_role = true and is active. There is still no policy that lets a user
--     update their own row, so nobody can grant themselves the flag.
-- The flag stays on the row while switched, so the owner can always switch back to Owner.
--
-- Apply after: 35_batch_costing_sheet.sql

ALTER TABLE common.users ADD COLUMN IF NOT EXISTS can_switch_role boolean NOT NULL DEFAULT false;

UPDATE common.users SET can_switch_role = true WHERE username = 'sarthak';

CREATE OR REPLACE FUNCTION common.switch_my_role(new_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF new_role NOT IN ('supervisor', 'qa', 'plant_head', 'admin_owner') THEN
    RAISE EXCEPTION 'Unknown role: %', new_role;
  END IF;

  UPDATE common.users
     SET role = new_role
   WHERE id = auth.uid()
     AND can_switch_role
     AND active;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Role switching is not allowed for this login' USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION common.switch_my_role(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION common.switch_my_role(text) FROM anon;
GRANT EXECUTE ON FUNCTION common.switch_my_role(text) TO authenticated;
