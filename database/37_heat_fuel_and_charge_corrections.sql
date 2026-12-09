-- Migration: fuel recorded on the heat + charge-line corrections.
--
-- 1. Fuel used is entered by the Supervisor when the heat finishes (not at start):
--      LSHS — one reading: litres used.
--      PNG  — meter reading at start and at end; SCM used = end − start.
--    The Batch Costing Sheet pre-fills its fuel box from these, so nobody types it twice.
--    (heats.fuel_reading is left in place for old heats; new screens no longer ask for it.)
-- 2. Charge lines can be corrected (material / kg) or removed:
--      Supervisor — only while the heat is still running (before output is entered);
--      Plant Head and Owner — any time.
--    updated_by / updated_at record who last changed a line.
--
-- Supervisors could already update heats (heats_update_ops_roles), so no new heat policy.
-- Apply after: 36_owner_role_switch.sql

ALTER TABLE furnace.heats
  ADD COLUMN IF NOT EXISTS lshs_litres        numeric CHECK (lshs_litres >= 0),
  ADD COLUMN IF NOT EXISTS png_start_reading  numeric CHECK (png_start_reading >= 0),
  ADD COLUMN IF NOT EXISTS png_end_reading    numeric CHECK (png_end_reading >= 0),
  ADD COLUMN IF NOT EXISTS fuel_recorded_by   uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS fuel_recorded_at   timestamptz;

ALTER TABLE furnace.heats DROP CONSTRAINT IF EXISTS heats_png_end_after_start;
ALTER TABLE furnace.heats ADD CONSTRAINT heats_png_end_after_start
  CHECK (png_start_reading IS NULL OR png_end_reading IS NULL OR png_end_reading >= png_start_reading);

ALTER TABLE furnace.charge_lines
  ADD COLUMN IF NOT EXISTS updated_by  uuid REFERENCES common.users (id),
  ADD COLUMN IF NOT EXISTS updated_at  timestamptz;

-- True while the heat is still running on the floor (output not yet entered).
CREATE OR REPLACE FUNCTION furnace.heat_is_running(p_heat_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM furnace.heats h
     WHERE h.id = p_heat_id
       AND h.status IN ('Planned', 'Charging', 'Melting', 'Casting')
  );
$$;
REVOKE ALL ON FUNCTION furnace.heat_is_running(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION furnace.heat_is_running(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION furnace.heat_is_running(uuid) TO authenticated;

DROP POLICY IF EXISTS charge_lines_update_corrections ON furnace.charge_lines;
CREATE POLICY charge_lines_update_corrections
  ON furnace.charge_lines FOR UPDATE
  TO authenticated
  USING (
    furnace.has_role(ARRAY['plant_head', 'admin_owner'])
    OR (furnace.has_role(ARRAY['supervisor']) AND furnace.heat_is_running(heat_id))
  )
  WITH CHECK (
    furnace.has_role(ARRAY['plant_head', 'admin_owner'])
    OR (furnace.has_role(ARRAY['supervisor']) AND furnace.heat_is_running(heat_id))
  );

DROP POLICY IF EXISTS charge_lines_delete_corrections ON furnace.charge_lines;
CREATE POLICY charge_lines_delete_corrections
  ON furnace.charge_lines FOR DELETE
  TO authenticated
  USING (
    furnace.has_role(ARRAY['plant_head', 'admin_owner'])
    OR (furnace.has_role(ARRAY['supervisor']) AND furnace.heat_is_running(heat_id))
  );

GRANT DELETE ON furnace.charge_lines TO authenticated;
