-- Migration: casting weights, weighbridge on dispatch, and a Dispatch role (owner decision, Dec 2026).
--
-- 1. Casting weights: during casting, each conveyor batch is weighed on the small scale at the
--    packing area. The Supervisor records gross kg and the empty trolley(s) kg for every batch
--    (trolleys vary, ~150-200 kg each, 1-2 per pallet); net = gross - tare. Batches are "ingot" or
--    "reject" (SLO / reject ingots). The totals pre-fill the heat's output.
--    A wrong batch can be removed (kept on record, marked removed) by the Supervisor while the heat
--    is still open, or by Plant Head / Owner.
-- 2. Dispatch weighbridge: each dispatch records vehicle no. and the big weighbridge gross / tare.
--    The app compares weighbridge net with the small-scale kg of the heats loaded and flags a
--    difference above 0.5% (plant setting) to Plant Head / Owner (acknowledgeable exception).
-- 3. New role "fg_dispatch" (Dispatch): records bundling and dispatch, reads heats and stock.
-- 4. Output entered without casting weights needs a reason (heat_output.casting_skip_reason) that
--    the Owner reviews (exception 'casting_skipped').
-- Nothing is deleted.

-- ---- 3. Dispatch role -------------------------------------------------------------------------
ALTER TABLE common.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE common.users ADD CONSTRAINT users_role_check CHECK (role = ANY (ARRAY[
  'supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office', 'fg_dispatch']));
ALTER TABLE common.users DROP CONSTRAINT IF EXISTS users_assigned_roles_valid;
ALTER TABLE common.users ADD CONSTRAINT users_assigned_roles_valid CHECK (assigned_roles <@ ARRAY[
  'supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office', 'fg_dispatch']::text[]);

CREATE OR REPLACE FUNCTION common.switch_my_role(new_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF new_role NOT IN ('supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office', 'fg_dispatch') THEN
    RAISE EXCEPTION 'Unknown role: %', new_role;
  END IF;
  UPDATE common.users SET role = new_role
   WHERE id = auth.uid() AND active AND (can_switch_role OR new_role = ANY (assigned_roles));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This role is not assigned to your login' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION common.set_user_roles(target uuid, roles text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
  IF clean IS NULL OR cardinality(clean) = 0 THEN RAISE EXCEPTION 'Pick at least one role'; END IF;
  IF NOT clean <@ ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office', 'fg_dispatch']::text[] THEN
    RAISE EXCEPTION 'Unknown role in list';
  END IF;
  SELECT * INTO person FROM common.users WHERE id = target;
  IF person.id IS NULL OR NOT person.active THEN RAISE EXCEPTION 'This login is not active'; END IF;
  IF target = caller.id AND NOT ('admin_owner' = ANY (clean)) THEN
    RAISE EXCEPTION 'You cannot remove Owner from your own login';
  END IF;
  UPDATE common.users
     SET assigned_roles = clean, role = CASE WHEN role = ANY (clean) THEN role ELSE clean[1] END
   WHERE id = target;
  INSERT INTO common.user_change_requests (action, target_id, payload, requested_by, status, decided_by, decided_at)
  VALUES ('roles_change', target,
          jsonb_build_object('username', person.username, 'role', (SELECT role FROM common.users WHERE id = target),
                             'roles', to_jsonb(clean), 'previous_roles', to_jsonb(person.assigned_roles)),
          caller.id, 'approved', caller.id, now());
END;
$$;

-- Dispatch reads heats and finished-goods stock, and records bundles and dispatches.
DROP POLICY IF EXISTS heats_select_dispatch ON furnace.heats;
CREATE POLICY heats_select_dispatch ON furnace.heats FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['fg_dispatch']));
DROP POLICY IF EXISTS fg_stock_select_dispatch ON furnace.fg_stock;
CREATE POLICY fg_stock_select_dispatch ON furnace.fg_stock FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['fg_dispatch']));
DROP POLICY IF EXISTS bundles_select_dispatch ON furnace.bundles;
CREATE POLICY bundles_select_dispatch ON furnace.bundles FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['fg_dispatch']));
DROP POLICY IF EXISTS bundles_insert_dispatch ON furnace.bundles;
CREATE POLICY bundles_insert_dispatch ON furnace.bundles FOR INSERT TO authenticated
  WITH CHECK (furnace.has_role(ARRAY['fg_dispatch']) AND packed_by = auth.uid());
DROP POLICY IF EXISTS dispatches_select_dispatch ON furnace.dispatches;
CREATE POLICY dispatches_select_dispatch ON furnace.dispatches FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['fg_dispatch']));
DROP POLICY IF EXISTS dispatches_insert_dispatch ON furnace.dispatches;
CREATE POLICY dispatches_insert_dispatch ON furnace.dispatches FOR INSERT TO authenticated
  WITH CHECK (furnace.has_role(ARRAY['fg_dispatch']) AND created_by = auth.uid());
DROP POLICY IF EXISTS dispatches_update_dispatch ON furnace.dispatches;
CREATE POLICY dispatches_update_dispatch ON furnace.dispatches FOR UPDATE TO authenticated
  USING (furnace.has_role(ARRAY['fg_dispatch'])) WITH CHECK (furnace.has_role(ARRAY['fg_dispatch']));
DROP POLICY IF EXISTS dispatch_lines_select_dispatch ON furnace.dispatch_lines;
CREATE POLICY dispatch_lines_select_dispatch ON furnace.dispatch_lines FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['fg_dispatch']));
DROP POLICY IF EXISTS dispatch_lines_insert_dispatch ON furnace.dispatch_lines;
CREATE POLICY dispatch_lines_insert_dispatch ON furnace.dispatch_lines FOR INSERT TO authenticated
  WITH CHECK (furnace.has_role(ARRAY['fg_dispatch']));
DROP POLICY IF EXISTS dispatch_lines_update_dispatch ON furnace.dispatch_lines;
CREATE POLICY dispatch_lines_update_dispatch ON furnace.dispatch_lines FOR UPDATE TO authenticated
  USING (furnace.has_role(ARRAY['fg_dispatch'])) WITH CHECK (furnace.has_role(ARRAY['fg_dispatch']));
DROP POLICY IF EXISTS dispatch_lines_delete_dispatch ON furnace.dispatch_lines;
CREATE POLICY dispatch_lines_delete_dispatch ON furnace.dispatch_lines FOR DELETE TO authenticated
  USING (furnace.has_role(ARRAY['fg_dispatch']));

-- ---- 2. Dispatch weighbridge ------------------------------------------------------------------
ALTER TABLE furnace.dispatches
  ADD COLUMN IF NOT EXISTS vehicle_no           text,
  ADD COLUMN IF NOT EXISTS weighbridge_gross_kg numeric CHECK (weighbridge_gross_kg > 0),
  ADD COLUMN IF NOT EXISTS weighbridge_tare_kg  numeric CHECK (weighbridge_tare_kg >= 0);
ALTER TABLE furnace.dispatches DROP CONSTRAINT IF EXISTS dispatches_weighbridge_net_positive;
ALTER TABLE furnace.dispatches ADD CONSTRAINT dispatches_weighbridge_net_positive CHECK (
  weighbridge_gross_kg IS NULL OR weighbridge_tare_kg IS NULL OR weighbridge_gross_kg > weighbridge_tare_kg);

ALTER TABLE furnace.plant_settings
  ADD COLUMN IF NOT EXISTS weighbridge_variance_pct numeric NOT NULL DEFAULT 0.5 CHECK (weighbridge_variance_pct > 0);

ALTER TABLE furnace.exception_acks DROP CONSTRAINT IF EXISTS exception_acks_kind_check;
ALTER TABLE furnace.exception_acks ADD CONSTRAINT exception_acks_kind_check CHECK (kind = ANY (ARRAY[
  'spectro_final', 'plan_variance', 'dispatch_shortage', 'weighment_overdue', 'weighbridge_variance', 'casting_skipped']));

-- No casting weights recorded for a heat: the whole weights may still be entered at output, but
-- the Supervisor must give a reason; the Owner reviews and acknowledges it on the dashboard.
ALTER TABLE furnace.heat_output ADD COLUMN IF NOT EXISTS casting_skip_reason text;

-- ---- 1. Casting weights -----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS furnace.casting_weighments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  heat_id         uuid NOT NULL REFERENCES furnace.heats (id),
  kind            text NOT NULL CHECK (kind IN ('ingot', 'reject')),
  gross_kg        numeric NOT NULL CHECK (gross_kg > 0),
  tare_kg         numeric NOT NULL CHECK (tare_kg >= 0),
  net_kg          numeric GENERATED ALWAYS AS (gross_kg - tare_kg) STORED,
  recorded_by     uuid NOT NULL REFERENCES common.users (id),
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  removed_by      uuid REFERENCES common.users (id),
  removed_at      timestamptz,
  idempotency_key uuid NOT NULL UNIQUE,
  CONSTRAINT casting_weighments_net_positive CHECK (gross_kg > tare_kg)
);
CREATE INDEX IF NOT EXISTS casting_weighments_heat_idx ON furnace.casting_weighments (heat_id);
ALTER TABLE furnace.casting_weighments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS casting_weighments_select ON furnace.casting_weighments;
CREATE POLICY casting_weighments_select ON furnace.casting_weighments FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner', 'fg_dispatch']));
DROP POLICY IF EXISTS casting_weighments_insert ON furnace.casting_weighments;
CREATE POLICY casting_weighments_insert ON furnace.casting_weighments FOR INSERT TO authenticated
  WITH CHECK (
    recorded_by = auth.uid() AND removed_at IS NULL AND (
      furnace.has_role(ARRAY['plant_head', 'admin_owner'])
      OR (furnace.has_role(ARRAY['supervisor']) AND furnace.heat_is_running(heat_id))
    ));
-- Only "remove" (mark removed): Supervisor while the heat is open, Plant Head / Owner any time.
DROP POLICY IF EXISTS casting_weighments_remove ON furnace.casting_weighments;
CREATE POLICY casting_weighments_remove ON furnace.casting_weighments FOR UPDATE TO authenticated
  USING (
    removed_at IS NULL AND (
      furnace.has_role(ARRAY['plant_head', 'admin_owner'])
      OR (furnace.has_role(ARRAY['supervisor']) AND furnace.heat_is_running(heat_id))
    ))
  WITH CHECK (removed_at IS NOT NULL AND removed_by = auth.uid());
GRANT SELECT, INSERT, UPDATE ON furnace.casting_weighments TO authenticated;

-- An update may only set the removed fields; the weights themselves never change.
CREATE OR REPLACE FUNCTION furnace.casting_weighment_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.heat_id IS DISTINCT FROM OLD.heat_id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.gross_kg IS DISTINCT FROM OLD.gross_kg OR NEW.tare_kg IS DISTINCT FROM OLD.tare_kg
     OR NEW.recorded_by IS DISTINCT FROM OLD.recorded_by OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at THEN
    RAISE EXCEPTION 'A casting weight cannot be changed; remove it and add the right one';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS casting_weighment_guard ON furnace.casting_weighments;
CREATE TRIGGER casting_weighment_guard BEFORE UPDATE ON furnace.casting_weighments
  FOR EACH ROW EXECUTE FUNCTION furnace.casting_weighment_guard();
