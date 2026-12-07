-- Migration: let QA view (read-only) the cycle log, temperature readings and stage targets.
--
-- Owner decision (Dec 2026): QA can see the Cycle Log on the Heat Charging & Cycle screen.
-- Previously QA had no access (schema.sql: cycle_log_select_no_qa / temp_readings_select_no_qa,
-- 31: cycle_stage_time_standards_select_floor).
--
-- SELECT only. Nothing here touches INSERT/UPDATE: only Supervisor can start/finish stages or
-- record temperatures, and cycle_log stays immutable. cycle_stage_time_flags (exceptions) stay
-- Plant Head / Owner only.
--
-- Apply after: 32_cleanup_test_dispatch_fg_stock.sql

DROP POLICY IF EXISTS cycle_log_select_no_qa ON furnace.cycle_log;
DROP POLICY IF EXISTS cycle_log_select_floor ON furnace.cycle_log;
CREATE POLICY cycle_log_select_floor
  ON furnace.cycle_log FOR SELECT
  TO authenticated
  USING (furnace.has_role(ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS temp_readings_select_no_qa ON furnace.temp_readings;
DROP POLICY IF EXISTS temp_readings_select_floor ON furnace.temp_readings;
CREATE POLICY temp_readings_select_floor
  ON furnace.temp_readings FOR SELECT
  TO authenticated
  USING (furnace.has_role(ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner']));

DROP POLICY IF EXISTS cycle_stage_time_standards_select_floor ON furnace.cycle_stage_time_standards;
CREATE POLICY cycle_stage_time_standards_select_floor
  ON furnace.cycle_stage_time_standards FOR SELECT
  TO authenticated
  USING (furnace.has_role(ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner']));
