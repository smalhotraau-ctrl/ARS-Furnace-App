-- Check (not a migration): run after every migration that changes row-level security.
-- Lists tables where a role may INSERT but may not SELECT. For those, the app must save with
-- insertWriteOnly (src/lib/offlineQueueSync.ts), never insertIdempotent, or every save is refused
-- and the device retries forever (the Dec 2026 "stage over target" fault). Expected result:
-- only furnace.cycle_stage_time_flags (supervisor) and furnace.heat_output_flags (qa).
-- (The maintenance schema has no policies at all: it is reached only through functions, migration 60.)
WITH p AS (
  SELECT schemaname, tablename, cmd, coalesce(qual, '') || ' ' || coalesce(with_check, '') AS expr
  FROM pg_policies WHERE schemaname IN ('furnace', 'common', 'material')
), roles AS (
  SELECT unnest(ARRAY['supervisor', 'qa', 'plant_head', 'admin_owner', 'rm_gate', 'rm_iqc', 'rm_office', 'fg_dispatch', 'maintenance']) AS role
), r AS (
  SELECT p.schemaname, p.tablename, p.cmd, roles.role
  FROM p JOIN roles ON p.expr ~ ('''' || roles.role || '''')
)
SELECT schemaname || '.' || tablename AS table_name, role AS can_insert_but_not_read
FROM r WHERE cmd IN ('INSERT', 'ALL')
EXCEPT
SELECT schemaname || '.' || tablename, role FROM r WHERE cmd IN ('SELECT', 'ALL')
ORDER BY 1, 2;
