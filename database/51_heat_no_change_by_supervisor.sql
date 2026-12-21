-- Migration: Supervisor (and Plant Head / Owner) change the heat number directly; Plant Head or
-- Owner acknowledges the change. Owner decision, Dec 2026.
--
-- A direct change is logged in heat_no_corrections with status 'applied' (already on the heat,
-- waiting for a check). Plant Head or Owner set it to 'acknowledged' - never their own change.
-- The old Plant Head request -> Owner approval flow ('pending') stays readable and decidable.
-- Nothing is deleted.

ALTER TABLE furnace.heat_no_corrections DROP CONSTRAINT IF EXISTS heat_no_corrections_status_check;
ALTER TABLE furnace.heat_no_corrections ADD CONSTRAINT heat_no_corrections_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'applied', 'acknowledged'));

-- Log a direct change (the heat itself is updated through the existing heats update rule).
DROP POLICY IF EXISTS heat_no_corrections_insert_applied ON furnace.heat_no_corrections;
CREATE POLICY heat_no_corrections_insert_applied ON furnace.heat_no_corrections FOR INSERT TO authenticated
  WITH CHECK (
    furnace.has_role(ARRAY['supervisor', 'plant_head', 'admin_owner'])
    AND status = 'applied'
    AND requested_by = auth.uid()
  );

-- A Supervisor reads back their own changes (needed to save, and to show "waiting for check").
DROP POLICY IF EXISTS heat_no_corrections_select_own ON furnace.heat_no_corrections;
CREATE POLICY heat_no_corrections_select_own ON furnace.heat_no_corrections FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['supervisor']) AND requested_by = auth.uid());

-- Plant Head / Owner acknowledge someone else's change.
DROP POLICY IF EXISTS heat_no_corrections_acknowledge ON furnace.heat_no_corrections;
CREATE POLICY heat_no_corrections_acknowledge ON furnace.heat_no_corrections FOR UPDATE TO authenticated
  USING (
    furnace.has_role(ARRAY['plant_head', 'admin_owner'])
    AND status = 'applied'
    AND requested_by <> auth.uid()
  )
  WITH CHECK (status = 'acknowledged' AND decided_by = auth.uid());
