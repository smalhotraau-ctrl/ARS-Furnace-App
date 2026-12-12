-- Migration: weighing never holds the furnace (owner decision, Dec 2026).
--
-- In plain words:
--   * A new heat status, "Awaiting Weighment". When the Supervisor finishes the Cleaning stage,
--     the heat moves to it and the time is stored (cycle_completed_at).
--   * A heat awaiting weighment no longer counts as the furnace's running heat, so the next heat
--     can start on that furnace straight away. The only hard block (one running heat per
--     furnace) still applies to every other status.
--   * Charge-line corrections stay open to the Supervisor until the output is entered.
--   * A small plant settings list with one setting: the weighment window, 4 hours to start.
--     Everyone can read it; only the Owner can change it.
--   * "Weighment overdue" can be acknowledged on the dashboard like the other exceptions.
-- Nothing is deleted. Existing heats are untouched.

ALTER TABLE furnace.heats ADD COLUMN IF NOT EXISTS cycle_completed_at timestamptz;

ALTER TABLE furnace.heats DROP CONSTRAINT IF EXISTS heats_status_check;
ALTER TABLE furnace.heats ADD CONSTRAINT heats_status_check CHECK (status IN (
  'Planned', 'Charging', 'Melting', 'Casting', 'Awaiting Weighment',
  'Output Entered', 'Closed', 'Cancelled'
));

DROP INDEX IF EXISTS furnace.one_active_heat_per_furnace;
CREATE UNIQUE INDEX one_active_heat_per_furnace
  ON furnace.heats (furnace_code)
  WHERE status NOT IN ('Closed', 'Cancelled', 'Awaiting Weighment', 'Output Entered');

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
       AND h.status IN ('Planned', 'Charging', 'Melting', 'Casting', 'Awaiting Weighment')
  );
$$;

CREATE TABLE IF NOT EXISTS furnace.plant_settings (
  id                      int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  weighment_window_hours  numeric NOT NULL DEFAULT 4 CHECK (weighment_window_hours > 0),
  updated_by              uuid REFERENCES common.users (id),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
INSERT INTO furnace.plant_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE furnace.plant_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS plant_settings_select ON furnace.plant_settings;
CREATE POLICY plant_settings_select ON furnace.plant_settings FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner']));
DROP POLICY IF EXISTS plant_settings_update_owner ON furnace.plant_settings;
CREATE POLICY plant_settings_update_owner ON furnace.plant_settings FOR UPDATE TO authenticated
  USING (furnace.has_role(ARRAY['admin_owner']))
  WITH CHECK (furnace.has_role(ARRAY['admin_owner']));
GRANT SELECT, UPDATE ON furnace.plant_settings TO authenticated;

ALTER TABLE furnace.exception_acks DROP CONSTRAINT IF EXISTS exception_acks_kind_check;
ALTER TABLE furnace.exception_acks ADD CONSTRAINT exception_acks_kind_check
  CHECK (kind IN ('spectro_final', 'plan_variance', 'dispatch_shortage', 'weighment_overdue'));
