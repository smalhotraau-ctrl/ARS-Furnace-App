-- Migration: one person, several roles (owner decision, Dec 2026). Only the Owner assigns roles.
--
-- common.users.role stays "the role this person is working as right now"; every permission check
-- keeps using it, so nothing else in the database changes.
-- common.users.assigned_roles lists the roles the person may work as. A person with 2+ roles
-- switches between them with common.switch_my_role (only within their list). The Owner's Test
-- mode (can_switch_role) still allows any role.
-- common.set_user_roles lets the Owner change a person's roles; every change is logged in
-- common.user_change_requests (action 'roles_change') for the Users history.
-- Nothing is deleted. Existing logins get assigned_roles = their current role.

ALTER TABLE common.users ADD COLUMN IF NOT EXISTS assigned_roles text[] NOT NULL DEFAULT '{}';

UPDATE common.users SET assigned_roles = ARRAY[role] WHERE cardinality(assigned_roles) = 0;
-- Owner logins keep Owner in their list even if Test mode left them in another role.
UPDATE common.users
   SET assigned_roles = array_append(assigned_roles, 'admin_owner')
 WHERE can_switch_role AND NOT ('admin_owner' = ANY (assigned_roles));

ALTER TABLE common.users DROP CONSTRAINT IF EXISTS users_assigned_roles_valid;
ALTER TABLE common.users ADD CONSTRAINT users_assigned_roles_valid CHECK (
  assigned_roles <@ ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office']::text[]
);

-- Switch the role you are working as: within your assigned roles (or any role in Owner Test mode).
CREATE OR REPLACE FUNCTION common.switch_my_role(new_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF new_role NOT IN ('supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office') THEN
    RAISE EXCEPTION 'Unknown role: %', new_role;
  END IF;

  UPDATE common.users
     SET role = new_role
   WHERE id = auth.uid()
     AND active
     AND (can_switch_role OR new_role = ANY (assigned_roles));

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This role is not assigned to your login' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Owner only: set the roles a person may work as. If the role they are working as now is taken
-- away, they are moved to the first role in the new list.
CREATE OR REPLACE FUNCTION common.set_user_roles(target uuid, roles text[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller common.users%ROWTYPE;
  person common.users%ROWTYPE;
  clean text[];
BEGIN
  SELECT * INTO caller FROM common.users WHERE id = auth.uid();
  IF caller.id IS NULL OR NOT caller.active
     OR NOT (caller.role = 'admin_owner' OR 'admin_owner' = ANY (caller.assigned_roles)) THEN
    RAISE EXCEPTION 'Only the Owner can change roles' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(DISTINCT r ORDER BY r) INTO clean FROM unnest(roles) AS r;
  IF clean IS NULL OR cardinality(clean) = 0 THEN
    RAISE EXCEPTION 'Pick at least one role';
  END IF;
  IF NOT clean <@ ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office']::text[] THEN
    RAISE EXCEPTION 'Unknown role in list';
  END IF;

  SELECT * INTO person FROM common.users WHERE id = target;
  IF person.id IS NULL OR NOT person.active THEN
    RAISE EXCEPTION 'This login is not active';
  END IF;
  IF target = caller.id AND NOT ('admin_owner' = ANY (clean)) THEN
    RAISE EXCEPTION 'You cannot remove Owner from your own login';
  END IF;

  UPDATE common.users
     SET assigned_roles = clean,
         role = CASE WHEN role = ANY (clean) THEN role ELSE clean[1] END
   WHERE id = target;

  INSERT INTO common.user_change_requests (action, target_id, payload, requested_by, status, decided_by, decided_at)
  VALUES ('roles_change', target,
          jsonb_build_object('username', person.username, 'role', (SELECT role FROM common.users WHERE id = target),
                             'roles', to_jsonb(clean), 'previous_roles', to_jsonb(person.assigned_roles)),
          caller.id, 'approved', caller.id, now());
END;
$$;

ALTER TABLE common.user_change_requests DROP CONSTRAINT IF EXISTS user_change_requests_action_check;
ALTER TABLE common.user_change_requests ADD CONSTRAINT user_change_requests_action_check
  CHECK (action IN ('create', 'revoke', 'reset_pin', 'roles_change'));

REVOKE ALL ON FUNCTION common.set_user_roles(uuid, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION common.set_user_roles(uuid, text[]) FROM anon;
GRANT EXECUTE ON FUNCTION common.set_user_roles(uuid, text[]) TO authenticated;

-- New logins (created by the create-user function) start with their own role in the list.
CREATE OR REPLACE FUNCTION common.users_default_assigned_roles()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.assigned_roles IS NULL OR cardinality(NEW.assigned_roles) = 0 THEN
    NEW.assigned_roles := ARRAY[NEW.role];
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS users_default_assigned_roles ON common.users;
CREATE TRIGGER users_default_assigned_roles
  BEFORE INSERT ON common.users
  FOR EACH ROW EXECUTE FUNCTION common.users_default_assigned_roles();
