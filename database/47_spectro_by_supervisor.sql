-- Migration: Spectro reports are entered by the Supervisor (owner decision, Dec 2026).
--
-- In plain words: there is no QA login in use yet, so the Supervisor records the Process and Final
-- Spectro reports from the heat screen. Until now only QA could save one. This lets the Supervisor
-- save a report (as themselves) and stops QA saving one, until the owner decides how QA joins.
-- The correction tip (what to add when a result is outside the grade range) is a trial and is shown
-- to the Owner only, so only the Owner may store a tip on a report. Everyone who could read reports
-- still can. Nothing is deleted; existing reports are untouched.

DROP POLICY IF EXISTS spectro_reports_insert_qa ON furnace.spectro_reports;
DROP POLICY IF EXISTS spectro_reports_insert_supervisor ON furnace.spectro_reports;
CREATE POLICY spectro_reports_insert_supervisor ON furnace.spectro_reports FOR INSERT TO authenticated
  WITH CHECK (furnace.has_role(ARRAY['supervisor']) AND recorded_by = auth.uid());

DROP POLICY IF EXISTS spectro_reports_update_correction_qa ON furnace.spectro_reports;
DROP POLICY IF EXISTS spectro_reports_update_correction_owner ON furnace.spectro_reports;
CREATE POLICY spectro_reports_update_correction_owner ON furnace.spectro_reports FOR UPDATE TO authenticated
  USING (furnace.has_role(ARRAY['admin_owner']))
  WITH CHECK (furnace.has_role(ARRAY['admin_owner']));
