-- Migration: let the Supervisor's phone save "stage ran over target" records again.
--
-- In plain words: when a stage runs over its target, the Supervisor's phone records it for the
-- Plant Head / Owner dashboard. The database accepted the record but refused to hand it back to
-- the phone (Supervisors could not read these records), so every save failed and the phone kept
-- retrying. This lets a Supervisor read these records, so the save completes. The app still shows
-- them only to the Plant Head and Owner (rule: flags never shown on the floor). Nothing deleted.

DROP POLICY IF EXISTS cycle_stage_time_flags_select_supervisor ON furnace.cycle_stage_time_flags;
CREATE POLICY cycle_stage_time_flags_select_supervisor ON furnace.cycle_stage_time_flags FOR SELECT TO authenticated
  USING (furnace.has_role(ARRAY['supervisor']));
